import { describe, expect, it } from 'vitest';
import { inRegion, MASK_LAYER_ID, REGION_BOUNDS, restrictStyle } from './region';

describe('region', () => {
  it.each([
    ['Times Sq', -73.987, 40.755],
    ['Wakefield-241 St', -73.85, 40.903],
    ['Tottenville', -74.252, 40.513],
    ['Coney Island', -73.981, 40.577],
    ['Far Rockaway', -73.755, 40.604],
    ['Port Washington', -73.687, 40.829],
    ['Port Jefferson', -73.054, 40.934],
    ['Greenport', -72.363, 41.1],
    ['Montauk', -71.954, 41.047],
  ])('contains %s', (_name, lon, lat) => {
    expect(inRegion(lon as number, lat as number)).toBe(true);
  });

  it.each([
    ['Newark', -74.172, 40.736],
    ['Jersey City', -74.06, 40.72],
    ['Yonkers', -73.88, 40.95],
    ['Stamford', -73.54, 41.053],
  ])('excludes %s', (_name, lon, lat) => {
    expect(inRegion(lon as number, lat as number)).toBe(false);
  });

  it('bounds tile sources and puts the mask on top', () => {
    const out = restrictStyle(
      { version: 8, sources: { omt: { type: 'vector', url: 'x' } }, layers: [{ id: 'bg', type: 'background' }] },
      '#000',
    );
    expect(out.sources.omt).toMatchObject({ bounds: REGION_BOUNDS });
    expect(out.layers.at(-1)?.id).toBe(MASK_LAYER_ID);
  });
});
