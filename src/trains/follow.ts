/** Follow ("ride along") camera maths, kept pure so it can be unit-tested. */

export const FOLLOW_ZOOM = 18.6; // roughly 80 m from the train at this pitch
export const FOLLOW_PITCH = 68;
export const FOLLOW_ENTER_MS = 1400;
export const FOLLOW_EXIT_MS = 1300;
export const FOLLOW_SIDE_OFFSET_DEG = 34;
/** Chase rate: the camera closes 1 - exp(-RATE * dt) of the gap each frame. */
export const FOLLOW_RATE = 6;

/** Fraction of the remaining distance to cover this frame, independent of frame rate. */
export function chaseFactor(dtSeconds: number, rate = FOLLOW_RATE): number {
  return 1 - Math.exp(-rate * Math.max(0, dtSeconds));
}

export function chase(current: [number, number], target: [number, number], dtSeconds: number): [number, number] {
  const k = chaseFactor(dtSeconds);
  return [current[0] + (target[0] - current[0]) * k, current[1] + (target[1] - current[1]) * k];
}
