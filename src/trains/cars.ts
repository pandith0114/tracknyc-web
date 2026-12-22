import type { FeatureCollection } from 'geojson';

/**
 * Turns "one position per train" into a chain of cars that follows the track. The head car sits
 * at the train's (animated) position; the others are placed behind it by walking back along the
 * route's polyline, so a train bends around curves instead of staying a rigid stick.
 */

export interface CarPose {
  position: [number, number];
  /** Compass bearing in degrees, clockwise from north (the way the car points). */
  bearing: number;
  /** 0 for the lead car. */
  index: number;
  /** Height above the ground, metres. */
  z?: number;
  /** Drawing level, see TrackShape. */
  level?: number;
}

/** Car dimensions in metres, so a train is about as long as a platform. */
export const CAR_LENGTH_M = 17;
export const CAR_GAP_M = 1;
export const CARS_PER_TRAIN = 8;

const CARS_BY_ROUTE: Record<string, number> = {
  '1': 10, '2': 10, '3': 10, '4': 10, '5': 10, '6': 10, '6X': 10, '7': 11, '7X': 11,
  G: 5, GS: 4, FS: 2, H: 4, SI: 4,
};

/** Train length in cars, by route. */
export const carsFor = (routeId: string | undefined) => CARS_BY_ROUTE[routeId ?? ''] ?? CARS_PER_TRAIN;

const LAT0 = 40.73;
const M_PER_DEG_LAT = 110_540;
const M_PER_DEG_LON = 111_320 * Math.cos((LAT0 * Math.PI) / 180);

export const toXY = (lon: number, lat: number): [number, number] => [lon * M_PER_DEG_LON, lat * M_PER_DEG_LAT];
export const toLonLat = (x: number, y: number): [number, number] => [x / M_PER_DEG_LON, y / M_PER_DEG_LAT];

/** Compass bearing of the vector (dx east, dy north). */
export function compassBearing(dx: number, dy: number): number {
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

export interface Polyline {
  xy: [number, number][];
  /** cum[i] = metres from the start to vertex i. */
  cum: number[];
  /** Per vertex: lane to the right of travel, height, drawing level. */
  lane?: number[];
  z?: number[];
  level?: number[];
}

export interface TrackIndex {
  byRoute: Map<string, Polyline[]>;
}

export function buildTrackIndex(lines: FeatureCollection): TrackIndex {
  const byRoute = new Map<string, Polyline[]>();
  for (const f of lines.features) {
    if (f.geometry.type !== 'LineString') continue;
    const props = f.properties as (Pick<Polyline, 'lane' | 'z' | 'level'> & { system?: string; routeId?: string }) | null;
    const key = `${props?.system ?? ''}:${props?.routeId ?? ''}`;
    const xy = f.geometry.coordinates.map(([lon, lat]) => toXY(lon, lat));
    const cum = [0];
    for (let i = 1; i < xy.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    }
    const list = byRoute.get(key) ?? [];
    list.push({ xy, cum, lane: props?.lane, z: props?.z, level: props?.level });
    byRoute.set(key, list);
  }
  return { byRoute };
}

interface Snap {
  line: Polyline;
  /** Metres along the line. */
  s: number;
  distance: number;
  segBearing: number;
}

function snap(lines: Polyline[], x: number, y: number): Snap | null {
  let best: Snap | null = null;
  for (const line of lines) {
    for (let i = 1; i < line.xy.length; i++) {
      const [ax, ay] = line.xy[i - 1];
      const [bx, by] = line.xy[i];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      if (len2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
      const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
      if (!best || d < best.distance) {
        best = { line, s: line.cum[i - 1] + t * Math.sqrt(len2), distance: d, segBearing: compassBearing(dx, dy) };
      }
    }
  }
  return best;
}

/** Point and heading at distance `s` along the line, clamped to its ends. */
export function pointAt(line: Polyline, s: number): { x: number; y: number; bearing: number; i: number; t: number } {
  const total = line.cum[line.cum.length - 1];
  const c = Math.max(0, Math.min(total, s));
  // Binary search: this runs for every car on screen, every frame.
  let lo = 1;
  let hi = line.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (line.cum[mid] < c) lo = mid + 1;
    else hi = mid;
  }
  const [ax, ay] = line.xy[lo - 1];
  const [bx, by] = line.xy[lo];
  const segLen = line.cum[lo] - line.cum[lo - 1] || 1;
  const t = Math.max(0, Math.min(1, (c - line.cum[lo - 1]) / segLen));
  return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, bearing: compassBearing(bx - ax, by - ay), i: lo, t };
}

export interface TrackPoint {
  position: [number, number];
  bearing: number;
  z: number;
  level: number;
}

/**
 * Where a train at distance `s`, travelling in direction `dir`, is drawn: beside the centreline in
 * its lane, to the right of travel, at the track's height. `spacing` is metres between lanes.
 */
export function trackPoint(line: Polyline, s: number, dir: 1 | -1, spacing: number): TrackPoint {
  const p = pointAt(line, s);
  // Past either end the track carries straight on, so trains at a terminal can stand nose to tail.
  const over = s - Math.max(0, Math.min(line.cum[line.cum.length - 1], s));
  if (over !== 0) {
    const along = (p.bearing * Math.PI) / 180;
    p.x += Math.sin(along) * over;
    p.y += Math.cos(along) * over;
  }
  const bearing = dir === 1 ? p.bearing : (p.bearing + 180) % 360;
  const mix = (v: number[] | undefined, fallback: number) =>
    v ? v[p.i - 1] + (v[p.i] - v[p.i - 1]) * p.t : fallback;
  const shift = mix(line.lane, 0) * spacing;
  const heading = (bearing * Math.PI) / 180;
  return {
    position: toLonLat(p.x + Math.cos(heading) * shift, p.y - Math.sin(heading) * shift),
    bearing,
    z: mix(line.z, 0),
    level: line.level?.[p.t < 0.5 ? p.i - 1 : p.i] ?? 0,
  };
}

/** Nearest point on one line: metres along it, and how far off the line (x, y) is. */
export function projectOnto(line: Polyline, x: number, y: number): { s: number; distance: number } {
  const hit = snap([line], x, y);
  return hit ? { s: hit.s, distance: hit.distance } : { s: 0, distance: Infinity };
}

/** Cars placed back along `line` from a head at `s` travelling in direction `dir`. */
export function carsAlong(
  line: Polyline,
  s: number,
  dir: 1 | -1,
  head: [number, number],
  carCount = CARS_PER_TRAIN,
  spacing = 0,
  lengthScale = 1,
): CarPose[] {
  const pitch = (CAR_LENGTH_M + CAR_GAP_M) * lengthScale;
  const poses: CarPose[] = [];
  for (let i = 0; i < carCount; i++) {
    // Centre of car i, i car-lengths behind the head.
    const p = trackPoint(line, s - dir * i * pitch, dir, spacing);
    poses.push({ position: i === 0 ? head : p.position, bearing: p.bearing, index: i, z: p.z, level: p.level });
  }
  return poses;
}

const SNAP_TOLERANCE_M = 400;

/**
 * Poses for every car of one train. Falls back to a single car at `position` when the route has
 * no geometry or the train is too far from it (e.g. a bad estimate), so it is never dropped.
 */
export function placeCars(
  index: TrackIndex | null,
  routeKey: string,
  position: [number, number],
  bearing: number,
  carCount = CARS_PER_TRAIN,
): CarPose[] {
  const single: CarPose[] = [{ position, bearing, index: 0 }];
  const lines = index?.byRoute.get(routeKey);
  if (!lines) return single;
  const [x, y] = toXY(position[0], position[1]);
  const hit = snap(lines, x, y);
  if (!hit || hit.distance > SNAP_TOLERANCE_M) return single;

  // The train travels along the polyline when its heading roughly matches the segment's.
  const delta = Math.abs(((bearing - hit.segBearing + 540) % 360) - 180);
  const dir = delta <= 90 ? 1 : -1;
  return carsAlong(hit.line, hit.s, dir, position, carCount);
}
