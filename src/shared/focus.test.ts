import { describe, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { focusBounds, isFocused, toggleRoute, toggleSystem } from './focus';

const line = (routeId: string, coordinates: number[][]) => ({
  type: 'Feature' as const, properties: { system: 'subway', routeId }, geometry: { type: 'LineString' as const, coordinates },
});
const lines: FeatureCollection = {
  type: 'FeatureCollection',
  features: [line('L', [[-74, 40.7], [-73.9, 40.6]]), line('7', [[-74, 40.75], [-73.8, 40.76]])],
};

describe('focus', () => {
  it('treats every line as focused when none is chosen', () => {
    expect(isFocused(new Set(), 'subway:L')).toBe(true);
    expect(isFocused(new Set(['subway:7']), 'subway:L')).toBe(false);
  });
  it('toggles lines and whole systems', () => {
    expect([...toggleRoute(new Set(['a']), 'b')]).toEqual(['a', 'b']);
    expect([...toggleRoute(new Set(['a', 'b']), 'a')]).toEqual(['b']);
    expect([...toggleSystem(new Set(['a']), ['a', 'b'])]).toEqual(['a', 'b']);
    expect([...toggleSystem(new Set(['a', 'b', 'c']), ['a', 'b'])]).toEqual(['c']);
  });
  it('frames only the focused lines', () => {
    expect(focusBounds(lines, new Set(['subway:L']))).toEqual([[-74, 40.6], [-73.9, 40.7]]);
    expect(focusBounds(lines, new Set())).toBeNull();
  });
});
