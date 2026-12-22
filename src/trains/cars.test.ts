import { describe, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { buildTrackIndex, CAR_GAP_M, trackPoint, toXY, CAR_LENGTH_M, compassBearing, placeCars } from './cars';

// An L-shaped line: east along lat 40.73 for ~1 km, then north.
const lines: FeatureCollection = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: { system: 'subway', routeId: 'X' },
    geometry: { type: 'LineString', coordinates: [[-74.0, 40.73], [-73.9883, 40.73], [-73.9883, 40.74]] },
  }],
};

describe('compassBearing', () => {
  it('is clockwise from north', () => {
    expect(compassBearing(0, 1)).toBeCloseTo(0);
    expect(compassBearing(1, 0)).toBeCloseTo(90);
    expect(compassBearing(0, -1)).toBeCloseTo(180);
  });
});

describe('placeCars', () => {
  const index = buildTrackIndex(lines);

  it('puts cars behind the head, heading east', () => {
    const cars = placeCars(index, 'subway:X', [-73.995, 40.73], 90, 3);
    expect(cars).toHaveLength(3);
    expect(cars[0].position).toEqual([-73.995, 40.73]);
    expect(cars[1].position[0]).toBeLessThan(cars[0].position[0]);
    expect(cars[1].bearing).toBeCloseTo(90, 0);
    const mPerLon = 111_320 * Math.cos((40.73 * Math.PI) / 180);
    const gap = (cars[0].position[0] - cars[1].position[0]) * mPerLon;
    expect(gap).toBeCloseTo(CAR_LENGTH_M + CAR_GAP_M, 0);
  });

  it('puts cars ahead in the polyline order when heading backwards', () => {
    const cars = placeCars(index, 'subway:X', [-73.995, 40.73], 270, 2);
    expect(cars[1].position[0]).toBeGreaterThan(cars[0].position[0]);
    expect(cars[1].bearing).toBeCloseTo(270, 0);
  });

  it('bends around the corner', () => {
    // Head just past the corner, heading north: the rear cars are still on the eastbound leg.
    const cars = placeCars(index, 'subway:X', [-73.9883, 40.7305], 0, 5);
    expect(cars[0].bearing).toBeCloseTo(0, 0);
    expect(cars[4].bearing).toBeCloseTo(90, 0);
  });

  it('falls back to one car without geometry or when far from the track', () => {
    expect(placeCars(index, 'subway:NOPE', [-74, 40.73], 0)).toHaveLength(1);
    expect(placeCars(index, 'subway:X', [-73.9, 40.8], 0)).toHaveLength(1);
    expect(placeCars(null, 'subway:X', [-74, 40.73], 0)).toHaveLength(1);
  });
});

describe('trackPoint', () => {
  it('carries straight on past the end of the line, so cars at a terminal do not pile up', () => {
    const line = buildTrackIndex(lines).byRoute.get('subway:X')![0];
    const [x] = toXY(...trackPoint(line, -100, 1, 0).position);
    expect(x - line.xy[0][0]).toBeCloseTo(-100, 0);
  });
});
