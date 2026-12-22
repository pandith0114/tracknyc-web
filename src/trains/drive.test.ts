import { describe, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import type { TrainState } from '../shared/types';
import { buildTrackIndex } from './cars';
import { findStop, MAX_SPEED, pose, step, update, type Driver, type StopIndex } from './drive';

// A straight eastbound line along lat 40.73, with stops A, B, C about 844 m apart.
const lon = [-74.0, -73.99, -73.98];
const tracks = buildTrackIndex({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: { system: 'subway', routeId: 'X' },
    geometry: { type: 'LineString', coordinates: [[-74.0, 40.73], [-73.97, 40.73]] } }],
} as FeatureCollection);
const stops: StopIndex = new Map(['A', 'B', 'C'].map((n, i) => [`subway:${n}`, [lon[i], 40.73]]));

const train = (over: Partial<TrainState>): TrainState => ({
  id: 't', system: 'subway', feedId: 'f', routeId: 'X', tripId: 't', lat: 40.73, lon: -74.0, bearing: 90,
  speedMps: 0, status: 'IN_TRANSIT', positionSource: 'INTERPOLATED', prevStopId: 'subway:AN',
  nextStopId: 'subway:BN', nextArrival: new Date(60_000).toISOString(), progress: 0, freshness: 'LIVE', ...over,
});

/** Runs at 10 fps, returning the positions seen. */
function run(d: Driver, from: number, to: number) {
  const seen: number[] = [];
  for (let t = from; t <= to; t += 100) {
    step(d, t);
    seen.push(d.s);
  }
  return seen;
}

describe('drive', () => {
  it('matches platform ids to stations', () => {
    expect(findStop(stops, 'subway:BN')).toEqual([-73.99, 40.73]);
  });

  it('moves smoothly forward and stands at the next stop', () => {
    const d = update(undefined, train({}), tracks, stops, 0)!;
    const seen = run(d, 0, 120_000);
    const steps = seen.slice(1).map((s, i) => s - seen[i]);
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...steps)).toBeLessThanOrEqual(MAX_SPEED / 10 + 1e-9);
    expect(pose(d).position[0]).toBeCloseTo(-73.99, 4);
    expect(d.v).toBe(0);
  });

  it('does not jump backwards when the feed puts it behind', () => {
    let d = update(undefined, train({}), tracks, stops, 0)!;
    run(d, 0, 30_000);
    const before = d.s;
    d = update(d, train({ nextArrival: new Date(90_000).toISOString() }), tracks, stops, 30_000)!;
    expect(d.s).toBe(before);
  });

  it('still calls at a stop the feed has already moved past', () => {
    let d = update(undefined, train({}), tracks, stops, 0)!;
    run(d, 0, 20_000);
    d = update(d, train({ prevStopId: 'subway:BN', nextStopId: 'subway:CN', lon: -73.989,
      nextArrival: new Date(120_000).toISOString() }), tracks, stops, 20_000)!;
    expect(d.stops).toHaveLength(2);
    const stopB = d.stops[0];
    const seen = run(d, 20_000, 200_000);
    // It stands at B for several seconds (10 samples per second) before carrying on.
    expect(seen.filter((s) => Math.abs(s - stopB) < 1).length).toBeGreaterThan(50);
    expect(d.stops).toHaveLength(1);
    expect(pose(d).position[0]).toBeCloseTo(-73.98, 4);
  });
});
