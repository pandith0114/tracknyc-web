import { describe, expect, it } from 'vitest';
import { blend, buildTracks, findCrossings, LANE_BLEND_M, snapShapes } from '../../scripts/build-tracks.mjs';
import { buildTrackIndex, toXY, trackPoint } from '../trains/cars';
import { queueTrains } from '../trains/queue';
import type { NetworkData } from '../engine/network';

const LON = -73.99;
const lat = (k: number) => Math.round((40.7 + k * 0.006) * 1e6) / 1e6;
const north = [0, 1, 2, 3].flatMap((k) => [lat(k), LON]);
const south = [3, 2, 1, 0].flatMap((k) => [lat(k), LON]);

/** A trunk of four stations: 2 runs express past B and C, 3 and 1 call everywhere. */
const data: NetworkData = {
  system: 'subway', zone: 'America/New_York',
  stops: ['A', 'B', 'C', 'D'].map((id, k) => [id, `Stop ${id}`, lat(k), LON, 1, '']),
  routes: [['1', '1', '', '00AA00', 'FFFFFF'], ['2', '2', '', 'EE352E', 'FFFFFF'], ['3', '3', '', 'EE352E', 'FFFFFF']],
  shapes: { '1N': north, '2N': north, '2S': south, '3N': north },
  calendar: [], calendarDates: [],
  patterns: [[['A', 'B', 'C', 'D'], [0, 1, 2, 3], [0, 1, 2, 3]], [['A', 'D'], [0, 3], [0, 3]], [['D', 'A'], [0, 3], [0, 3]]],
  trips: [
    ['a', '1', 'x', '', 0, '1N', 0, 0], ['b', '2', 'x', '', 0, '2N', 1, 0],
    ['c', '2', 'x', '', 1, '2S', 2, 0], ['d', '3', 'x', '', 0, '3N', 0, 0],
  ],
};
const facts = Object.fromEntries(['A', 'B', 'C', 'D'].map((id) => [id, { structure: 'subway', division: 'IRT', complex: id }]));

describe('track building', () => {
  const tracks = buildTracks(data, facts);
  const mid = (shape: string) => tracks.shapes[shape].lane[Math.floor(tracks.shapes[shape].lane.length / 2)];

  it('puts express trains inside and local trains outside', () => {
    expect(mid('2N')).toBe(0.5);
    expect(mid('1N')).toBe(1.5);
  });

  it('draws shared track once, with one stripe per colour', () => {
    const shared = tracks.ribbons.find((r) => r.tracks === 4)!;
    expect(shared.routes).toEqual(['1', '2', '3']);
    expect(shared.colors).toEqual(['00AA00', 'EE352E']);
  });

  it('keeps opposite directions on opposite sides', () => {
    const lines = buildTrackIndex({
      type: 'FeatureCollection',
      features: ['2N', '2S'].map((id) => {
        const s = tracks.shapes[id];
        const coordinates = [];
        for (let i = 0; i < s.path.length; i += 2) coordinates.push([s.path[i + 1], s.path[i]]);
        return { type: 'Feature', geometry: { type: 'LineString', coordinates },
          properties: { system: 'subway', routeId: id, lane: s.lane, z: s.z, level: s.level } };
      }),
    });
    const at = (id: string) => {
      const line = lines.byRoute.get(`subway:${id}`)![0];
      return toXY(...trackPoint(line, line.cum[line.cum.length - 1] / 2, 1, 10).position)[0];
    };
    // Northbound keeps to the east, southbound to the west.
    expect(at('2N') - at('2S')).toBeCloseTo(10, 0);
  });

  it('gives each station complex one entry with all its lines', () => {
    const two = buildTracks(data, { ...facts, C: { ...facts.C, complex: 'B' } });
    expect(two.complexes).toHaveLength(3);
    expect(two.complexes[0].at[0]).toBeGreaterThan(40); // [lat, lon]
    expect(two.complexes.find((c) => c.id === 'B')).toMatchObject({ stations: ['B', 'C'], routes: ['1', '3'] });
  });
});

describe('snapping', () => {
  it('does not zigzag between two centrelines a little apart', () => {
    const line = (dLon: number, step: number) => Array.from({ length: 30 }, (_, i) => [40.7 + i * step, LON + dLon]).flat();
    const { nodes, paths } = snapShapes([line(0, 0.001), line(0.0005, 0.001), line(0.00025, 0.00093)]);
    const ys = paths[2].map((n) => nodes[n].p[1]);
    expect(ys.every((y, i) => i === 0 || y > ys[i - 1])).toBe(true);
  });
});

describe('lane blending', () => {
  it('spreads a lane change out instead of jumping', () => {
    const cum = Array.from({ length: 40 }, (_, i) => i * 10);
    const out = blend(cum.map((c) => (c < 200 ? 0.5 : 1.5)), cum, LANE_BLEND_M);
    expect(Math.max(...out.slice(1).map((v, i) => v - out[i]))).toBeLessThan(0.2);
    expect(out[0]).toBeCloseTo(0.5);
    expect(out[39]).toBeCloseTo(1.5);
  });
});

describe('crossings', () => {
  const ribbon = (route: string, level: number, path: number[]) =>
    ({ routes: [route], routeColors: ['000000'], colors: ['000000'], tracks: 2, level, path, why: route });
  it('names the higher line as the one on top', () => {
    const [crossing] = findCrossings([
      ribbon('low', -3, [-74, 40.7, 0, -73.98, 40.7, 0]),
      ribbon('high', 1, [-73.99, 40.69, 7.5, -73.99, 40.71, 7.5]),
    ]);
    expect(crossing).toMatchObject({ over: ['high'], under: ['low'] });
  });
});

describe('queueTrains', () => {
  const run = (trains: { id: string; position: [number, number]; bearing: number }[]) => {
    queueTrains(trains, () => 100, 4, (t, metres) => {
      const h = (t.bearing * Math.PI) / 180;
      t.position = [t.position[0], t.position[1] - (Math.cos(h) * metres) / 110_540];
    });
    return trains.map((t) => toXY(...t.position)[1]);
  };

  it('stands three trains at one spot nose to tail', () => {
    const ys = run(['a', 'b', 'c'].map((id) => ({ id, position: [-73.99, 40.73], bearing: 0 }))).sort((a, b) => b - a);
    expect(ys[0] - ys[1]).toBeCloseTo(100, 0);
    expect(ys[1] - ys[2]).toBeCloseTo(100, 0);
  });

  it('leaves opposite directions where they are', () => {
    const ys = run([{ id: 'a', position: [-73.99, 40.73], bearing: 0 }, { id: 'b', position: [-73.99, 40.73], bearing: 180 }]);
    expect(ys[0]).toBe(ys[1]);
  });
});
