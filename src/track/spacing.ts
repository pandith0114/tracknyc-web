/** How far apart lanes are drawn, and how big trains are, at each zoom. */

/** Real centre-to-centre distance of subway tracks. */
export const TRACK_SPACING_M = 3.8;
export const TRACK_SPACING_M_3D = 5.5;

/** Diameter of a train's dot in the 2D view, in pixels. */
export function dotPx(zoom: number): number {
  return Math.round(Math.max(5, Math.min(13, 5 + (zoom - 11) * 2.5)));
}

/** Metres per screen pixel at New York's latitude (MapLibre zoom levels). */
export function metresPerPixel(zoom: number): number {
  return (78_271.5 * Math.cos((40.73 * Math.PI) / 180)) / 2 ** zoom;
}

/**
 * True to scale close in; further out, wide enough on screen that trains going opposite ways never
 * cover each other. Stepped in quarter zooms so geometry is not rebuilt every frame.
 */
export function laneSpacing(zoom: number, view3d: boolean): number {
  const z = Math.round(zoom * 4) / 4;
  // 3D cars are drawn a little fatter than life, or they vanish among the buildings.
  return view3d
    ? Math.max(TRACK_SPACING_M_3D, Math.min(11, dotPx(z)) * metresPerPixel(z))
    : Math.max(TRACK_SPACING_M, (dotPx(z) + 1) * metresPerPixel(z));
}

/** Width of the car model at its true length. */
const CAR_WIDTH_M = 2.8;

/** How much 3D cars are stretched to stay readable while still fitting their lane. */
export function carScale(spacing: number): { length: number; width: number } {
  return { length: Math.min(2, spacing / TRACK_SPACING_M_3D), width: Math.min(3.5, (spacing * 0.85) / CAR_WIDTH_M) };
}
