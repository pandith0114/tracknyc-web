/** What the map needs to know about phones. The media queries match the ones in styles.css. */

const PORTRAIT_MAX_WIDTH = 720;
const LANDSCAPE_MAX_HEIGHT = 500;
/** Extra pixels around a fingertip that still count as hitting a train or station. */
export const TOUCH_SLOP_PX = 14;

export type Layout = 'desktop' | 'portrait' | 'landscape';

export interface Padding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export function layoutFor(width: number, height: number, touch: boolean): Layout {
  if (touch && height <= LANDSCAPE_MAX_HEIGHT && width > height) return 'landscape';
  return width <= PORTRAIT_MAX_WIDTH ? 'portrait' : 'desktop';
}

/** The part of the map an open panel covers, so the camera can centre on what is left. */
export function panelPadding(layout: Layout, height: number): Padding {
  if (layout === 'portrait') return { top: 80, bottom: Math.round(height * 0.55), left: 0, right: 0 };
  if (layout === 'landscape') return { top: 50, bottom: 0, left: 0, right: 330 };
  return { top: 0, bottom: 0, left: 0, right: 0 };
}

export function isTouch(): boolean {
  return window.matchMedia('(pointer: coarse)').matches;
}
