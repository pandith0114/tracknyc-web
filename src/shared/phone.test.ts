import { describe, expect, it } from 'vitest';
import { layoutFor, panelPadding } from './phone';

describe('phone layout', () => {
  it('recognises phones either way up', () => {
    expect(layoutFor(390, 844, true)).toBe('portrait');
    expect(layoutFor(844, 390, true)).toBe('landscape');
    expect(layoutFor(568, 320, true)).toBe('landscape');
  });
  it('leaves desktops alone, even in a short window', () => {
    expect(layoutFor(1280, 800, false)).toBe('desktop');
    expect(layoutFor(1280, 450, false)).toBe('desktop');
    expect(panelPadding('desktop', 800)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
  });
  it('keeps some map visible beside the panel', () => {
    const p = panelPadding('portrait', 568);
    expect(p.top + p.bottom).toBeLessThan(568);
    expect(panelPadding('landscape', 320).right).toBeLessThan(568);
  });
});
