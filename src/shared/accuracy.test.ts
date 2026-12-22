import { describe, expect, it } from 'vitest';
import { horizonNear, horizonsFor, seconds } from './accuracy';
import type { AccuracyResponse } from './types';

const h = (minutes: number, samples: number) => ({ minutes, samples, medianAbsSec: 30, p90AbsSec: 90, biasSec: 0 });
const data: AccuracyResponse = {
  since: '2026-01-01T00:00:00Z',
  rows: [
    { system: 'subway', horizons: [h(1, 500), h(5, 500)] },
    { system: 'subway', routeId: 'L', horizons: [h(1, 50)] },
    { system: 'subway', routeId: 'G', horizons: [h(1, 3)] },
  ],
};

describe('accuracy', () => {
  it('formats durations', () => {
    expect(seconds(45)).toBe('45 s');
    expect(seconds(80)).toBe('1 min 20 s');
    expect(seconds(120)).toBe('2 min');
  });
  it('uses the line, or the system when the line has too few samples', () => {
    expect(horizonsFor(data, 'subway', 'L')).toMatchObject({ scope: 'line' });
    expect(horizonsFor(data, 'subway', 'G')).toMatchObject({ scope: 'system' });
    expect(horizonsFor(data, 'lirr', '1').horizons).toEqual([]);
  });
  it('holds a horizon back until the server has watched for twice as long', () => {
    const at = (minutes: number) => Date.parse(data.since) + minutes * 60_000;
    expect(horizonsFor(data, 'subway', undefined, at(5)).horizons.map((x) => x.minutes)).toEqual([1]);
    expect(horizonsFor(data, 'subway', undefined, at(11)).horizons.map((x) => x.minutes)).toEqual([1, 5]);
  });
  it('picks the nearest horizon', () => {
    expect(horizonNear(data.rows[0].horizons, 200)?.minutes).toBe(5);
    expect(horizonNear(data.rows[0].horizons, 20)?.minutes).toBe(1);
  });
});
