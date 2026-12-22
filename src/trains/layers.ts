import { IconLayer, PathLayer, PolygonLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { ScenegraphLayer } from '@deck.gl/mesh-layers';
import { GLTFLoader } from '@loaders.gl/gltf';
import type { PickingInfo } from '@deck.gl/core';
import type { RouteView, TrainState } from '../shared/types';
import { CAR_LENGTH_M, type CarPose } from './cars';
import { PAINT_ORDER } from '../track/layers';
import { delayClass, hexToRgb } from '../shared/format';

export type ColorMode = 'line' | 'delay';
export type ViewMode = '2d' | '3d';

export const CAR_MID_URL = `${import.meta.env.BASE_URL}models/car-mid.glb`;
export const CAR_HEAD_URL = `${import.meta.env.BASE_URL}models/car-head.glb`;
export const CAR_TAIL_URL = `${import.meta.env.BASE_URL}models/car-tail.glb`;
export const CAR_LIVERY_URL = `${import.meta.env.BASE_URL}models/car-livery.glb`;

/**
 * deck.gl orientation [pitch, yaw, roll] for a model whose length runs along +X with Y up (see
 * scripts/make-train-glb.mjs). Roll 90 stands the model upright; yaw rotates counter-clockwise
 * from east, whereas a bearing is clockwise from north, hence 90 - bearing.
 */
export function trainOrientation(bearing: number): [number, number, number] {
  return [0, 90 - bearing, 90];
}

/** A train ready to draw: its (possibly animated) position plus the state it came from. */
export interface DrawnTrain {
  state: TrainState;
  position: [number, number];
  bearing: number;
  opacity: number; // 0..1, used for stale fade-out
  /** Height of the track under it, metres (3D). */
  z?: number;
}

const DELAY_RGB: Record<string, [number, number, number]> = {
  'on-time': [46, 204, 113],
  late: [245, 166, 35],
  'very-late': [231, 76, 60],
  unknown: [149, 165, 166],
};

const ARROW_SVG =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><path d="M32 2 L46 26 L18 26 Z" fill="#fff"/></svg>',
  );

export function routeKey(system: string, routeId?: string) {
  return `${system}:${routeId ?? ''}`;
}

/** Freshness → opacity: stale trains fade, vanished trains fade further before removal. */
export function freshnessOpacity(t: TrainState): number {
  if (t.freshness === 'MISSING') return 0.3;
  if (t.freshness === 'STALE') return 0.45;
  return 1;
}

export function trainLayers(
  trains: DrawnTrain[],
  routes: Map<string, RouteView>,
  colorMode: ColorMode,
  selectedId: string | null,
  onClick: (t: TrainState | null) => void,
  /** Diameter of a train's dot in pixels; shrinks zoomed out so lanes stay apart. */
  dot = 16,
) {
  const fill = (d: DrawnTrain): [number, number, number, number] => {
    const a = Math.round(255 * d.opacity);
    if (colorMode === 'delay') return [...DELAY_RGB[delayClass(d.state.delaySec)], a];
    const r = routes.get(routeKey(d.state.system, d.state.routeId));
    return [...hexToRgb(r?.color ?? '#808183'), a];
  };
  const outline = (d: DrawnTrain): [number, number, number, number] => {
    const a = Math.round(255 * d.opacity);
    if (d.state.id === selectedId) return [255, 255, 255, a];
    if (colorMode === 'line') {
      const cls = delayClass(d.state.delaySec);
      if (cls === 'late' || cls === 'very-late') return [...DELAY_RGB[cls], a];
    }
    return [15, 20, 26, a];
  };
  const pick = (info: PickingInfo<DrawnTrain>) => {
    onClick(info.object ? info.object.state : null);
    return true;
  };
  return [
    new IconLayer<DrawnTrain>({
      parameters: PAINT_ORDER,
      id: 'train-arrows',
      data: trains,
      getPosition: (d) => d.position,
      getIcon: () => ({ url: ARROW_SVG, width: 64, height: 64, anchorY: 32, mask: true }),
      getSize: dot * 2.1,
      sizeUnits: 'pixels',
      getAngle: (d) => -d.bearing,
      getColor: fill,
      updateTriggers: { getColor: [colorMode] },
    }),
    new ScatterplotLayer<DrawnTrain>({
      parameters: PAINT_ORDER,
      id: 'trains',
      data: trains,
      pickable: true,
      getPosition: (d) => d.position,
      getRadius: (d) => (d.state.id === selectedId ? dot / 2 + 2 : dot / 2),
      radiusUnits: 'pixels',
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: (d) => (d.state.id === selectedId ? 3 : dot < 10 ? 1 : 2),
      getFillColor: fill,
      getLineColor: outline,
      onClick: pick,
      updateTriggers: { getFillColor: [colorMode], getLineColor: [colorMode, selectedId], getRadius: [selectedId, dot], getLineWidth: [selectedId, dot] },
    }),
    new TextLayer<DrawnTrain>({
      parameters: PAINT_ORDER,
      id: 'train-labels',
      // Too small to read below this.
      data: dot >= 12 ? trains : [],
      getPosition: (d) => d.position,
      getText: (d) => (routes.get(routeKey(d.state.system, d.state.routeId))?.shortName ?? d.state.routeId ?? '').slice(0, 2),
      getSize: 11,
      sizeUnits: 'pixels',
      fontWeight: 700,
      getColor: (d) => {
        const r = routes.get(routeKey(d.state.system, d.state.routeId));
        return [...hexToRgb(colorMode === 'line' ? r?.textColor ?? '#ffffff' : '#000000'), Math.round(255 * d.opacity)];
      },
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
      characterSet: 'auto',
      updateTriggers: { getColor: [colorMode] },
    }),
  ];
}

/** One car of a drawn train. */
export interface DrawnCar {
  train: DrawnTrain;
  pose: CarPose;
}

/** How much cars are stretched so they stay readable when lanes are drawn wider than life. */
export interface CarScale { length: number; width: number }

/** [from, to, alpha]: a beam fades by being drawn in successively dimmer pieces. */
const BEAM_STEPS = [[0, 18, 150], [18, 40, 90], [40, 70, 40]] as const;

const STEEL: [number, number, number] = [214, 219, 226];

/**
 * 3D view: every train is a chain of glTF cars (cab car, middle cars, tail car, plus a
 * line-coloured stripe), headlamp beams, and a tag and flat ring on the selected train. `cars` already holds the per-car poses from placeCars().
 */
export function trainLayers3D(
  cars: DrawnCar[],
  routes: Map<string, RouteView>,
  colorMode: ColorMode,
  selectedId: string | null,
  onClick: (t: TrainState | null) => void,
  onModelError: () => void,
  scale: CarScale = { length: 1, width: 1 },
  /** Keeps layer ids apart when cars are drawn one track level at a time. */
  suffix = '',
) {
  const rgbOf = (d: DrawnTrain): [number, number, number] => {
    if (colorMode === 'delay') return DELAY_RGB[delayClass(d.state.delaySec)];
    return hexToRgb(routes.get(routeKey(d.state.system, d.state.routeId))?.color ?? '#808183');
  };
  const pick = (info: PickingInfo<DrawnCar>) => {
    onClick(info.object ? info.object.train.state : null);
    return true;
  };
  const common = {
    data: cars,
    pickable: true,
    getPosition: (c: DrawnCar): [number, number, number] => [c.pose.position[0], c.pose.position[1], c.pose.z ?? 0],
    getOrientation: (c: DrawnCar) => trainOrientation(c.pose.bearing),
    sizeScale: CAR_LENGTH_M,
    // Model axes: length along X, up Y, width Z.
    getScale: [scale.length, scale.width, scale.width] as [number, number, number],
    sizeMinPixels: 0.5,
    _lighting: 'pbr' as const,
    loaders: [GLTFLoader],
    onClick: pick,
    onError: onModelError,
  };
  const heads = cars.filter((c) => c.pose.index === 0);
  const sel = heads.find((c) => c.train.state.id === selectedId);
  // Per-train neon underglow: a wide soft stroke through the cars in the line colour.
  const chains = new Map<string, DrawnCar[]>();
  for (const c of cars) {
    const arr = chains.get(c.train.state.id);
    if (arr) arr.push(c);
    else chains.set(c.train.state.id, [c]);
  }
  const chainList = [...chains.values()].filter((a) => a.length > 1);
  const tails = new Map<string, DrawnCar>();
  for (const c of cars) {
    const t = tails.get(c.train.state.id);
    if (!t || c.pose.index > t.pose.index) tails.set(c.train.state.id, c);
  }
  /** Trapezoid on the ground in front of one headlamp, between `from` and `to` metres ahead. */
  const beam = (c: DrawnCar, side: 1 | -1, from: number, to: number): [number, number, number][] => {
    const b = (c.pose.bearing * Math.PI) / 180;
    const mPerLon = 111_320 * Math.cos((c.pose.position[1] * Math.PI) / 180);
    const at = (along: number, across: number): [number, number, number] => [
      c.pose.position[0] + (Math.sin(b) * along + Math.cos(b) * across) / mPerLon,
      c.pose.position[1] + (Math.cos(b) * along - Math.sin(b) * across) / 110_540,
      c.pose.z ?? 0,
    ];
    const nose = CAR_LENGTH_M * 0.5 * scale.length;
    const centre = side * CAR_LENGTH_M * 0.05;
    const half = (d: number) => 0.5 + d * 0.06;
    return [at(nose + from, centre - half(from)), at(nose + to, centre - half(to)),
      at(nose + to, centre + half(to)), at(nose + from, centre + half(from))];
  };
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 420);
  const label = (c: DrawnCar) => {
    const t = c.train.state;
    const r = routes.get(routeKey(t.system, t.routeId))?.shortName ?? t.routeId ?? '';
    return t.id === selectedId
      ? `${r}  to ${t.headsign ?? '—'}${t.nextStopName ? `\nNext ${t.nextStopName}` : ''}`
      : r.slice(0, 2);
  };
  return [
    // A faint line-coloured glow under each train, then its headlamp beams.
    new PathLayer<DrawnCar[]>({
      parameters: PAINT_ORDER,
      id: `train-underglow${suffix}`,
      data: chainList,
      getPath: (a) => [...a].sort((x, y) => x.pose.index - y.pose.index)
        .map((c): [number, number, number] => [c.pose.position[0], c.pose.position[1], c.pose.z ?? 0]),
      getColor: (a) => [...rgbOf(a[0].train), Math.round(45 * a[0].train.opacity)],
      widthUnits: 'meters',
      getWidth: 4 * scale.width,
      capRounded: true,
      jointRounded: true,
    }),
    // Two narrow headlamp beams fading out along the track; the lamps themselves are on the model.
    ...BEAM_STEPS.map(
      ([from, to, alpha], i) =>
        new PolygonLayer<{ car: DrawnCar; side: 1 | -1 }>({
          parameters: PAINT_ORDER,
      id: `train-beam-${i}${suffix}`,
          data: heads.flatMap((car) => [{ car, side: -1 as const }, { car, side: 1 as const }]),
          getPolygon: (d) => beam(d.car, d.side, from, to),
          getFillColor: (d) => [255, 244, 205, Math.round(alpha * d.car.train.opacity)],
          stroked: false,
        }),
    ),
    new ScatterplotLayer<DrawnCar>({
      parameters: PAINT_ORDER,
      id: `train-selection-ring${suffix}`,
      data: sel ? [sel] : [],
      getPosition: (c) => [c.pose.position[0], c.pose.position[1], c.pose.z ?? 0],
      getRadius: CAR_LENGTH_M * (1.3 + 0.25 * pulse),
      radiusUnits: 'meters',
      filled: false,
      stroked: true,
      getLineColor: [255, 255, 255, Math.round(140 + 100 * pulse)],
      lineWidthUnits: 'pixels',
      getLineWidth: 2,
      updateTriggers: { getRadius: [pulse], getLineColor: [pulse] },
    }),
    // Cars are only a few pixels wide at city zoom; this transparent disc makes a train easy to click.
    new ScatterplotLayer<DrawnCar>({
      parameters: PAINT_ORDER,
      id: `train-pick-target${suffix}`,
      data: heads,
      pickable: true,
      getPosition: (c) => [c.pose.position[0], c.pose.position[1], c.pose.z ?? 0],
      getRadius: CAR_LENGTH_M,
      radiusUnits: 'meters',
      radiusMinPixels: 14,
      getFillColor: [0, 0, 0, 1],
      onClick: pick,
    }),
    ...(
      [
        ['mid', CAR_MID_URL, cars.filter((c) => c.pose.index > 0 && c !== tails.get(c.train.state.id))],
        ['head', CAR_HEAD_URL, heads],
        ['tail', CAR_TAIL_URL, cars.filter((c) => c.pose.index > 0 && c === tails.get(c.train.state.id))],
      ] as const
    ).map(
      ([name, url, data]) =>
        new ScenegraphLayer<DrawnCar>({
          ...common,
          id: `train-cars-${name}${suffix}`,
          data,
          scenegraph: url,
          getColor: (c) => [...STEEL, Math.round(255 * c.train.opacity)],
        }),
    ),
    new ScenegraphLayer<DrawnCar>({
      ...common,
      id: `train-cars-livery${suffix}`,
      scenegraph: CAR_LIVERY_URL,
      getColor: (c) => [...rgbOf(c.train), Math.round(255 * c.train.opacity)],
      updateTriggers: { getColor: [colorMode] },
    }),
    new TextLayer<DrawnCar>({
      id: `train-labels-3d${suffix}`,
      data: heads,
      getPosition: (c) => [c.pose.position[0], c.pose.position[1], (c.pose.z ?? 0) + 14],
      getText: label,
      getSize: (c) => (c.train.state.id === selectedId ? 13 : 11),
      sizeUnits: 'pixels',
      fontWeight: 700,
      background: true,
      backgroundPadding: [5, 2],
      getBackgroundColor: (c) =>
        c.train.state.id === selectedId
          ? [20, 24, 32, 235]
          : [...rgbOf(c.train), Math.round(235 * c.train.opacity)] as [number, number, number, number],
      getColor: (c) =>
        c.train.state.id === selectedId
          ? [255, 255, 255, 255]
          : [...hexToRgb(routes.get(routeKey(c.train.state.system, c.train.state.routeId))?.textColor ?? '#ffffff'), Math.round(255 * c.train.opacity)] as [number, number, number, number],
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
      characterSet: 'auto',
      billboard: true,
      updateTriggers: { getBackgroundColor: [colorMode, selectedId], getColor: [colorMode, selectedId], getSize: [selectedId], getText: [selectedId] },
    }),
  ];
}

/** The stretch of track where the selected train plausibly is, given measured prediction error. */
export function uncertaintyLayer(path: [number, number, number][] | null) {
  return new PathLayer<[number, number, number][]>({
    parameters: PAINT_ORDER,
    id: 'position-uncertainty',
    data: path ? [path] : [],
    getPath: (p) => p,
    getColor: [255, 190, 40, 110],
    widthUnits: 'meters',
    getWidth: 12,
    widthMinPixels: 6,
    capRounded: true,
    jointRounded: true,
  });
}

/** Trains on lines out of focus: small faint dots for context, not clickable. */
export function dimmedTrainsLayer(trains: DrawnTrain[], routes: Map<string, RouteView>) {
  return new ScatterplotLayer<DrawnTrain>({
    id: 'trains-dimmed',
    parameters: PAINT_ORDER,
    data: trains,
    getPosition: (d) => d.position,
    getRadius: 3,
    radiusUnits: 'pixels',
    getFillColor: (d) => [...hexToRgb(routes.get(routeKey(d.state.system, d.state.routeId))?.color ?? '#808183'), 70],
  });
}
