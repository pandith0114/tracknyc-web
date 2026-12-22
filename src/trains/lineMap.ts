import type { FeatureCollection } from 'geojson';
import type { TrainState } from '../shared/types';
import { projectOnto, toXY, type Polyline } from './cars';

export interface LineStop {
  id: string;
  name: string;
  /** Other lines of the same system calling here, as route ids. */
  transfers: string[];
}

/** The main run of a line, or one branch of it (`from` is the stop where it leaves the rest). */
export interface LineSection {
  from: string | null;
  stops: LineStop[];
}

/** A station further than this from a track shape is not served by it. */
const ON_SHAPE_M = 150;

/**
 * Puts a line's stations in travel order, northern end first. The shape serving the most stations
 * is the main run; stations it misses are picked up as branches from the shapes that do serve them.
 */
export function buildLineMap(
  shapes: Polyline[],
  stations: FeatureCollection,
  system: string,
  routeId: string,
): LineSection[] {
  const served = stations.features.flatMap((f) => {
    const p = f.properties as { id: string; name: string; system: string; routes?: string[] };
    if (p.system !== system || !p.routes?.includes(routeId) || f.geometry.type !== 'Point') return [];
    const [lon, lat] = f.geometry.coordinates;
    return [{ id: p.id, name: p.name, transfers: p.routes.filter((r) => r !== routeId), lat, xy: toXY(lon, lat) }];
  });
  const runs = shapes.map((shape) => ({
    length: shape.cum[shape.cum.length - 1],
    stops: served
      .map((stop) => ({ stop, ...projectOnto(shape, stop.xy[0], stop.xy[1]) }))
      .filter((x) => x.distance <= ON_SHAPE_M)
      .sort((a, b) => a.s - b.s),
  }));

  const placed = new Set<string>();
  const sections: LineSection[] = [];
  const add = (from: string | null, stops: typeof served) => {
    stops.forEach((s) => placed.add(s.id));
    sections.push({ from, stops: stops.map(({ id, name, transfers }) => ({ id, name, transfers })) });
  };
  while (placed.size < served.length) {
    let best: (typeof runs)[number] | null = null;
    let bestNew = 0;
    for (const run of runs) {
      const fresh = run.stops.filter((x) => !placed.has(x.stop.id)).length;
      // On a tie the shorter shape has fewer detours.
      if (fresh > bestNew || (fresh === bestNew && fresh > 0 && best && run.length < best.length)) {
        best = run;
        bestNew = fresh;
      }
    }
    if (!best) break;
    let ordered = best.stops.map((x) => x.stop);
    if (sections.length === 0) {
      if (ordered[0].lat < ordered[ordered.length - 1].lat) ordered = ordered.reverse();
      add(null, ordered);
      continue;
    }
    // Each stretch of new stops is a branch of its own, read outwards from where it joins.
    const branches: { from: string | null; stops: typeof ordered }[] = [];
    for (let i = 0; i < ordered.length; i++) {
      if (placed.has(ordered[i].id)) continue;
      let end = i;
      while (end + 1 < ordered.length && !placed.has(ordered[end + 1].id)) end++;
      const stops = ordered.slice(i, end + 1);
      if (i > 0) branches.push({ from: ordered[i - 1].name, stops });
      else branches.push({ from: ordered[end + 1]?.name ?? null, stops: stops.reverse() });
      i = end;
    }
    branches.forEach((br) => add(br.from, br.stops));
  }
  // Listed for the line but near none of its shapes: still worth naming.
  const rest = served.filter((s) => !placed.has(s.id));
  if (rest.length > 0) add(null, rest);
  return sections;
}

/** "subway:L08N" (platform) → "subway:L08" when that is how the station is listed. */
export function stationOf(ids: ReadonlySet<string>, stopId: string | undefined): string | undefined {
  if (!stopId) return undefined;
  if (ids.has(stopId)) return stopId;
  const parent = stopId.replace(/[NS]$/, '');
  return ids.has(parent) ? parent : undefined;
}

export interface StopTrain {
  train: TrainState;
  /** Which way it is moving through the list; null when that cannot be told. */
  heading: 'up' | 'down' | null;
}

/** Groups a line's trains under the stop each is at or heading for. */
export function trainsByStop(sections: LineSection[], trains: Iterable<TrainState>): Map<string, StopTrain[]> {
  const order = new Map<string, number>();
  sections.forEach((sec) => sec.stops.forEach((s) => order.set(s.id, order.size)));
  const ids = new Set(order.keys());
  const out = new Map<string, StopTrain[]>();
  for (const train of trains) {
    const next = stationOf(ids, train.nextStopId);
    if (!next) continue;
    const prev = stationOf(ids, train.prevStopId);
    const heading = prev && prev !== next ? (order.get(next)! > order.get(prev)! ? 'down' : 'up') : null;
    out.set(next, [...(out.get(next) ?? []), { train, heading }]);
  }
  return out;
}
