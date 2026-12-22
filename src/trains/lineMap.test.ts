import { describe, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import type { TrainState } from '../shared/types';
import { buildTrackIndex } from './cars';
import { buildLineMap, trainsByStop } from './lineMap';

// Main run north to south A-B-C-D-G, and a branch leaving at B to E and F in the east.
const at: Record<string, [number, number]> = {
  A: [-74, 40.8], B: [-74, 40.78], C: [-74, 40.76], D: [-74, 40.74], G: [-74, 40.72], E: [-73.98, 40.78], F: [-73.96, 40.78],
};
const shape = (stops: string) => ({
  type: 'Feature' as const, properties: { system: 'subway', routeId: 'X' },
  geometry: { type: 'LineString' as const, coordinates: [...stops].map((s) => at[s]) },
});
const shapes = buildTrackIndex({ type: 'FeatureCollection', features: [shape('GDCBA'), shape('FEBA')] } as FeatureCollection)
  .byRoute.get('subway:X')!;
const stations: FeatureCollection = {
  type: 'FeatureCollection',
  features: Object.entries(at).map(([id, coordinates]) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates },
    properties: { id: `subway:${id}`, name: id, system: 'subway', routes: id === 'B' ? ['X', 'Y'] : ['X'] },
  })),
};

describe('line map', () => {
  const sections = buildLineMap(shapes, stations, 'subway', 'X');

  it('orders stops north first and hangs branches off their junction', () => {
    expect(sections.map((s) => [s.from, s.stops.map((x) => x.name).join('')])).toEqual([[null, 'ABCDG'], ['B', 'EF']]);
    expect(sections[0].stops[1].transfers).toEqual(['Y']);
  });

  it('puts each train at its next stop with its direction', () => {
    const t = (id: string, prev: string, next: string) =>
      ({ id, prevStopId: `subway:${prev}`, nextStopId: `subway:${next}` }) as TrainState;
    const by = trainsByStop(sections, [t('1', 'AS', 'BS'), t('2', 'DN', 'CN')]);
    expect(by.get('subway:B')?.[0].heading).toBe('down');
    expect(by.get('subway:C')?.[0].heading).toBe('up');
  });
});
