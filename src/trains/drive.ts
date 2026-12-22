import type { TrainState } from '../shared/types';
import { pointAt, projectOnto, toXY, trackPoint, type Polyline, type TrackIndex, type TrackPoint } from './cars';

/**
 * Drives each train along its route in the browser. The feed only says which stop is next and
 * when the train is due there, and it updates every 15 s or so; moving straight to each new
 * position looks jumpy. Instead the train runs along the track at whatever speed gets it to the
 * next stop on time, pulls away and brakes gently, and stands only at stops. A feed correction
 * changes its speed rather than teleporting it.
 */

export const MAX_SPEED = 28; // m/s
const MIN_SPEED = 3;
const ACCEL = 1.1; // m/s²
const BRAKE = 1.2; // m/s²
/** Stand at a stop the feed has already moved past. */
export const DWELL_MS = 8000;
/** Further than this from where the feed puts it, the train is wrong, not late: jump. */
export const SNAP_M = 1500;
/** A stop or train further than this from a line is not on it. */
const ON_LINE_M = 400;

export interface Driver {
  state: TrainState;
  line: Polyline;
  s: number;
  dir: 1 | -1;
  v: number;
  /** Metres along the line of the stops still to reach, in order; the last is the feed's target. */
  stops: number[];
  dwellUntil: number;
  lastTs: number;
}

export type StopIndex = Map<string, [number, number]>;

/** Subway feeds name platforms ("subway:D01N"); the station list has the parent ("subway:D01"). */
export function findStop(stops: StopIndex, id: string | undefined): [number, number] | undefined {
  if (!id) return undefined;
  return stops.get(id) ?? stops.get(id.replace(/[NS]$/, ''));
}

interface Plan {
  line: Polyline;
  /** Where the feed says the train is. */
  s: number;
  dir: 1 | -1;
  target: number;
}

/** Picks the route shape that passes the train and its stops best, and locates them on it. */
export function plan(t: TrainState, tracks: TrackIndex, stops: StopIndex, preferred?: Polyline): Plan | null {
  const lines = tracks.byRoute.get(`${t.system}:${t.routeId ?? ''}`);
  if (!lines) return null;
  const here = toXY(t.lon, t.lat);
  const next = findStop(stops, t.nextStopId);
  const prev = findStop(stops, t.prevStopId);
  const points = [here, next && toXY(...next), prev && toXY(...prev)];

  const score = (line: Polyline) => {
    let worst = 0;
    let sum = 0;
    for (const p of points) {
      if (!p) continue;
      const d = projectOnto(line, p[0], p[1]).distance;
      worst = Math.max(worst, d);
      sum += d;
    }
    // Each direction has its own shape and lane, so a shape running the wrong way ranks behind.
    let forward = true;
    if (points[1] && points[2]) forward = projectOnto(line, ...points[1]).s >= projectOnto(line, ...points[2]).s;
    else {
      const bearing = pointAt(line, projectOnto(line, here[0], here[1]).s).bearing;
      forward = Math.abs(((t.bearing - bearing + 540) % 360) - 180) <= 90;
    }
    return { worst, sum, rank: (worst <= ON_LINE_M ? 0 : 2) + (forward ? 0 : 1) };
  };
  let line: Polyline | null = null;
  // Stay on the current shape while it still fits, so trains do not hop between parallel shapes.
  if (preferred && score(preferred).rank === 0) line = preferred;
  else {
    let best = { rank: Infinity, sum: Infinity };
    for (const l of lines) {
      const next = score(l);
      if (next.rank < best.rank || (next.rank === best.rank && next.sum < best.sum)) {
        best = next;
        line = l;
      }
    }
  }
  if (!line) return null;

  const at = projectOnto(line, here[0], here[1]);
  if (at.distance > ON_LINE_M) return null;
  const sNext = points[1] ? projectOnto(line, ...points[1]).s : at.s;
  const sPrev = points[2] ? projectOnto(line, ...points[2]).s : undefined;
  let dir: 1 | -1;
  if (sPrev !== undefined && sPrev !== sNext) dir = sNext > sPrev ? 1 : -1;
  else {
    const bearing = pointAt(line, at.s).bearing;
    dir = Math.abs(((t.bearing - bearing + 540) % 360) - 180) <= 90 ? 1 : -1;
  }
  // Standing trains go where the feed has them; moving trains head for the next stop.
  const target = t.status === 'IN_TRANSIT' && points[1] ? sNext : at.s;
  return { line, s: at.s, dir, target };
}

/** Applies a new server state to a driver, creating or resetting it as needed. */
export function update(
  previous: Driver | undefined,
  t: TrainState,
  tracks: TrackIndex,
  stops: StopIndex,
  nowMs: number,
): Driver | null {
  const p = plan(t, tracks, stops, previous?.line);
  if (!p) return null;
  const fresh: Driver = {
    state: t, line: p.line, s: p.s, dir: p.dir, v: 0, stops: [p.target], dwellUntil: 0, lastTs: nowMs,
  };
  if (!previous || previous.line !== p.line || previous.dir !== p.dir || Math.abs(previous.s - p.s) > SNAP_M) {
    return fresh;
  }
  const { dir } = previous;
  let pending = previous.stops;
  if (previous.state.nextStopId === t.nextStopId && previous.state.status === t.status) {
    pending = [...pending.slice(0, -1), p.target];
  } else {
    // The feed moved on. Keep any stop still ahead of us, so it is called at, not skipped.
    pending = [...pending.filter((x) => dir * (x - previous.s) > 1 && dir * (p.target - x) > 1), p.target];
  }
  return { ...previous, state: t, stops: pending };
}

/** Advances a driver to `nowMs` (mutates it). */
export function step(d: Driver, nowMs: number): void {
  const dt = Math.min(1, Math.max(0, (nowMs - d.lastTs) / 1000));
  d.lastTs = nowMs;
  if (nowMs < d.dwellUntil) return;

  let remaining = d.dir * (d.stops[0] - d.s);
  // Never reverse: a target slightly behind us just means "wait here".
  if (remaining <= 0.5) {
    d.v = 0;
    if (d.stops.length > 1) {
      d.stops = d.stops.slice(1);
      d.dwellUntil = nowMs + DWELL_MS;
    }
    return;
  }
  const total = d.dir * (d.stops[d.stops.length - 1] - d.s);
  const eta = d.state.nextArrival ? (Date.parse(d.state.nextArrival) - nowMs) / 1000 : NaN;
  const calls = (d.stops.length - 1) * (DWELL_MS / 1000);
  // Overdue or behind the feed: run briskly to catch up.
  const wanted = Number.isFinite(eta) && eta - calls > 5 ? total / (eta - calls) : MAX_SPEED * 0.7;
  const cruise = Math.min(MAX_SPEED, Math.max(MIN_SPEED, wanted));
  const braking = Math.sqrt(2 * BRAKE * remaining);
  d.v = Math.min(cruise > d.v ? Math.min(cruise, d.v + ACCEL * dt) : Math.max(cruise, d.v - BRAKE * dt), braking);
  const move = Math.min(remaining, d.v * dt);
  d.s += d.dir * move;
}

export function pose(d: Driver, spacing = 0): TrackPoint {
  return trackPoint(d.line, d.s, d.dir, spacing);
}

/** The track within `metres` either side of the train, for drawing its uncertainty. */
export function stretch(d: Driver, metres: number, spacing = 0): [number, number, number][] {
  const total = d.line.cum[d.line.cum.length - 1];
  const from = Math.max(0, d.s - metres);
  const to = Math.min(total, d.s + metres);
  const inner = d.line.cum.filter((c) => c > from && c < to);
  return [from, ...inner, to].map((s) => {
    const p = trackPoint(d.line, s, d.dir, spacing);
    return [...p.position, p.z];
  });
}
