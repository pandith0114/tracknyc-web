import { describe, expect, it } from 'vitest';
import { chase, chaseFactor } from './follow';

describe('follow camera', () => {
  it('chaseFactor is frame-rate independent', () => {
    // Two 8 ms steps close the same fraction as one 16 ms step.
    const two = 1 - (1 - chaseFactor(0.008)) ** 2;
    expect(two).toBeCloseTo(chaseFactor(0.016), 10);
  });
  it('moves toward the target without overshooting', () => {
    const [x, y] = chase([0, 0], [10, -4], 0.016);
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(10);
    expect(y).toBeLessThan(0);
    expect(y).toBeGreaterThan(-4);
  });
  it('does not move with zero elapsed time', () => {
    expect(chase([1, 2], [5, 5], 0)).toEqual([1, 2]);
  });
});
