import { PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import type { Layer, PickingInfo } from '@deck.gl/core';
import { hexToRgb } from '../shared/format';
import { metresPerPixel } from './spacing';
import type { Crossing, Platform, Ribbon, SystemTracks } from './types';

type Rgba = [number, number, number, number];
type Path = [number, number, number][];
type SystemData = SystemTracks & { system: string };

/** Flat layers are drawn in the order given, over whatever came before: that is what cuts the lower track. */
export const PAINT_ORDER = { depthCompare: 'always', depthWriteEnabled: false } as const;

export interface TrackStyle {
  /** Light basemap, tilted: tracks are raised. */
  view3d: boolean;
  focus: ReadonlySet<string>;
  spacing: number;
  zoom: number;
}

interface Drawn { ribbon: Ribbon; system: string; path: Path }
interface Stripe { path: Path; color: string; muted: boolean; tracks: number }

/** The path moved `metres` to one side. */
export function offsetPath(path: Path, metres: number): Path {
  if (!metres) return path;
  const mLon = 111_320 * Math.cos((40.73 * Math.PI) / 180);
  return path.map(([lon, lat, z], i) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const dx = (b[0] - a[0]) * mLon;
    const dy = (b[1] - a[1]) * 110_540;
    const len = Math.hypot(dx, dy) || 1;
    return [lon + ((dy / len) * metres) / mLon, lat - ((dx / len) * metres) / 110_540, z];
  });
}

/** Ribbons grouped by drawing level, lowest first. Geometry is built once per view. */
export function byLevel(systems: SystemData[], view3d: boolean): [number, Drawn[]][] {
  const levels = new Map<number, Drawn[]>();
  for (const { system, ribbons } of systems) {
    for (const ribbon of ribbons) {
      const path: Path = [];
      for (let i = 0; i < ribbon.path.length; i += 3) {
        path.push([ribbon.path[i], ribbon.path[i + 1], view3d ? ribbon.path[i + 2] : 0]);
      }
      if (!levels.has(ribbon.level)) levels.set(ribbon.level, []);
      levels.get(ribbon.level)!.push({ ribbon, system, path });
    }
  }
  return [...levels].sort((a, b) => a[0] - b[0]);
}

/** Width of the coloured part of a ribbon: a slim line down the bed, but never too thin to see. */
const colorWidth = (tracks: number, spacing: number, zoom: number) => {
  const px = metresPerPixel(zoom);
  return Math.max(Math.min(tracks * spacing * 0.3, 10 * px), 2 * px);
};

/** Colours split side by side, one stripe per line colour. */
export function stripes(drawn: Drawn[], focus: ReadonlySet<string>, spacing: number, zoom: number): Stripe[] {
  return drawn.flatMap(({ ribbon, system, path }) => {
    const inFocus = ribbon.routeColors.filter((_, i) => focus.has(`${system}:${ribbon.routes[i]}`));
    const muted = focus.size > 0 && inFocus.length === 0;
    // With lines in focus, only their colours show, even on shared track.
    const colors = muted ? [ribbon.colors[0]] : focus.size ? [...new Set(inFocus)] : ribbon.colors;
    const each = colorWidth(ribbon.tracks, spacing, zoom) / colors.length;
    return colors.map((color, i) => ({
      color, muted, tracks: ribbon.tracks / colors.length,
      path: offsetPath(path, (i - (colors.length - 1) / 2) * each),
    }));
  }).sort((a, b) => Number(b.muted) - Number(a.muted));
}

const cache = new WeakMap<Drawn[], { key: string; stripes: Stripe[] }>();

/** The track bed and its stripes for one level. */
export function ribbonLayers(level: number, drawn: Drawn[], style: TrackStyle): Layer[] {
  const { view3d, focus, spacing, zoom } = style;
  const key = `${spacing}|${[...focus].join()}`;
  let held = cache.get(drawn);
  if (!held || held.key !== key) {
    held = { key, stripes: stripes(drawn, focus, spacing, zoom) };
    cache.set(drawn, held);
  }
  const px = metresPerPixel(zoom);
  const bed = (d: Drawn) => d.ribbon.tracks * spacing;
  // Tunnels have no light edge; a background-coloured one still breaks whatever is under them. They
  // are see-through, so a line running just above another one does not hide it.
  const solid = level < 0 ? 170 : 255;
  const casing: Rgba = level < 0
    ? (view3d ? [233, 235, 238, solid] : [10, 10, 10, solid])
    : (view3d ? [125, 131, 140, 255] : [112, 124, 138, 255]);
  const common = {
    widthUnits: 'meters' as const,
    jointRounded: true,
    parameters: PAINT_ORDER,
    updateTriggers: { getWidth: [spacing, zoom], getColor: [focus.size] },
  };
  const layers: Layer[] = [];
  // Zoomed out the bed would only be a blur, so the stripes stand alone.
  if (zoom >= 12) {
    layers.push(
      new PathLayer<Drawn>({
        ...common, id: `casing-${level}`, data: drawn, getPath: (d) => d.path,
        getWidth: (d) => bed(d) + 3 * px, getColor: casing,
      }),
      new PathLayer<Drawn>({
        ...common, id: `bed-${level}`, data: drawn, getPath: (d) => d.path,
        getWidth: bed, getColor: view3d ? [59, 64, 72, solid] : [27, 33, 41, solid],
      }),
    );
  }
  layers.push(new PathLayer<Stripe>({
    ...common,
    id: `stripes-${level}`,
    data: held.stripes,
    capRounded: true,
    getPath: (d) => d.path,
    getWidth: (d) => colorWidth(d.tracks, spacing, zoom),
    getColor: (d) => (d.muted ? (view3d ? [207, 211, 216, 255] : [44, 52, 62, 255]) : [...hexToRgb(`#${d.color}`), 255] as Rgba),
  }));
  return layers;
}

const PLATFORM_M = 150;
/** Closer than this, stations are drawn as platforms; further out, as dots. */
const PLATFORM_ZOOM = 14;

type Station = Platform & { system: string; served: boolean };
const stationCache = new WeakMap<SystemData[], Map<string, Station[]>>();

/** Held between frames: a new array would make deck rebuild its geometry every time. */
function stationsAt(level: number, systems: SystemData[], focus: ReadonlySet<string>): Station[] {
  let held = stationCache.get(systems);
  if (!held) stationCache.set(systems, (held = new Map()));
  const key = `${level}|${[...focus].join()}`;
  let data = held.get(key);
  if (!data) {
    data = systems.flatMap(({ system, platforms, complexes }) => {
      const served = new Set(complexes.filter((c) => c.routes.some((r) => focus.has(`${system}:${r}`))).map((c) => c.id));
      return platforms.filter((p) => p.level === level)
        .map((p) => ({ ...p, system, served: focus.size === 0 || served.has(p.complex) }));
    });
    held.set(key, data);
  }
  return data;
}

/** A slab along the track per station, or a dot when zoomed out. Click for departures. */
export function platformLayer(
  level: number, systems: SystemData[], style: TrackStyle, onStation: (id: string) => void,
): Layer {
  const { view3d, spacing, zoom, focus } = style;
  type Item = Station;
  const data = stationsAt(level, systems, focus);
  const onClick = (info: PickingInfo<Item>) => {
    if (info.object) onStation(`${info.object.system}:${info.object.id}`);
    return true;
  };
  const fill = (p: Item): Rgba => [255, 255, 255, p.served ? 255 : 40];
  const edge = (p: Item): Rgba => [0, 0, 0, p.served ? 255 : 40];
  if (zoom < PLATFORM_ZOOM) {
    return new ScatterplotLayer<Item>({
      id: `station-dots-${level}`, data, pickable: true, parameters: PAINT_ORDER, onClick,
      getPosition: (p) => [p.at[0], p.at[1], view3d ? p.z : 0],
      radiusUnits: 'pixels', getRadius: Math.max(1.5, Math.min(4, zoom - 9.5)),
      stroked: true, lineWidthUnits: 'pixels', getLineWidth: 1, getFillColor: fill, getLineColor: edge,
      updateTriggers: { getFillColor: [focus.size], getLineColor: [focus.size] },
    });
  }
  return new PathLayer<Item>({
    id: `platforms-${level}`, data, pickable: true, parameters: PAINT_ORDER, onClick,
    getPath: (p) => {
      const b = (p.bearing * Math.PI) / 180;
      const dLon = (Math.sin(b) * PLATFORM_M) / 2 / (111_320 * Math.cos((p.at[1] * Math.PI) / 180));
      const dLat = (Math.cos(b) * PLATFORM_M) / 2 / 110_540;
      const z = view3d ? p.z : 0;
      return [[p.at[0] - dLon, p.at[1] - dLat, z], [p.at[0] + dLon, p.at[1] + dLat, z]];
    },
    widthUnits: 'meters',
    // A centre platform: between the inner lanes, so trains stand beside it rather than on it.
    getWidth: Math.max(3.8, Math.min(9, spacing * 0.45)),
    widthMinPixels: 4,
    getColor: (p) => [...(view3d ? [120, 128, 140] : [205, 212, 222]), p.served ? 235 : 40] as Rgba,
    updateTriggers: { getPath: [view3d], getWidth: [spacing], getColor: [view3d, focus.size] },
  });
}

const crossingCache = new WeakMap<SystemData[], Crossing[]>();

/** `?debug=crossings`: every crossing, labelled with which line is on top. */
export function crossingLayers(systems: SystemData[]): Layer[] {
  let data = crossingCache.get(systems);
  if (!data) crossingCache.set(systems, (data = systems.flatMap((s) => s.crossings)));
  return [
    new ScatterplotLayer<Crossing>({
      id: 'crossing-dots', data, pickable: true, parameters: PAINT_ORDER, getPosition: (c) => c.at,
      radiusUnits: 'pixels', getRadius: 6, getFillColor: [255, 0, 200, 255],
    }),
    new TextLayer<Crossing>({
      id: 'crossing-labels', data, parameters: PAINT_ORDER, getPosition: (c) => c.at, getPixelOffset: [0, -14],
      getText: (c) => `${c.over.join(' ')} over ${c.under.join(' ')}`, getSize: 11, getColor: [255, 255, 255, 255],
      background: true, getBackgroundColor: [120, 0, 95, 230],
    }),
  ];
}

export function crossingTooltip(info: PickingInfo): string | null {
  const c = info.object as Partial<Crossing> | undefined;
  if (!c?.over || !c.under) return null;
  return `Over: ${c.over.join(' ')} (${c.overWhy})\nUnder: ${c.under.join(' ')} (${c.underWhy})`;
}
