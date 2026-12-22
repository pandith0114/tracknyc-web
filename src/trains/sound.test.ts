import { describe, expect, it } from 'vitest';
import { clipMix, loopSamples, mixFor } from './sound';

describe('mixFor', () => {
  it('gets louder and higher with speed', () => {
    const slow = mixFor(4, 0);
    const fast = mixFor(20, 0);
    expect(fast.rumble).toBeGreaterThan(slow.rumble);
    expect(fast.roar).toBeGreaterThan(slow.roar);
    expect(fast.whineHz).toBeGreaterThan(slow.whineHz);
  });
  it('is nearly silent when standing', () => {
    const m = mixFor(0, 0);
    expect(m.whine).toBe(0);
    expect(m.squeal).toBe(0);
    expect(m.rumble).toBeLessThan(0.05);
  });
  it('squeals only when braking at low speed', () => {
    expect(mixFor(4, -1.2).squeal).toBeGreaterThan(0);
    expect(mixFor(4, 1).squeal).toBe(0);
    expect(mixFor(18, -1.2).squeal).toBe(0);
  });
});

describe('recorded ride', () => {
  it('joins the end of the loop to its start', () => {
    // A ramp makes any jump obvious: the sample after the last one must carry straight on.
    const data = Float32Array.from({ length: 1000 }, (_, i) => i);
    const loop = loopSamples(data, 100);
    expect(loop).toHaveLength(900);
    expect(loop[899]).toBe(899);
    expect(loop[0]).toBe(900);
    expect(loop[500]).toBe(500);
  });
  it('is silent at a stop and louder with speed', () => {
    expect(clipMix(0).gain).toBe(0);
    expect(clipMix(5).gain).toBeGreaterThan(0.3);
    expect(clipMix(20).gain).toBeGreaterThan(clipMix(5).gain);
  });
});
