import type { Map as MlMap } from 'maplibre-gl';
import { MASK_LAYER_ID } from './region';
import { loadStyle, DEFAULT_STYLE_URL, LIGHT_STYLE_URL } from './mapStyle';

/**
 * Swaps the basemap between dark (2D) and light (3D). setStyle() drops our own sources and
 * layers, so callers must re-run setStaticLayers() afterwards. Resolves false, leaving the
 * current style alone, when the new style cannot be fetched (offline, blocked).
 */
export async function setBasemap(map: MlMap, light: boolean): Promise<boolean> {
  const { style, fallback } = await loadStyle(light ? LIGHT_STYLE_URL : DEFAULT_STYLE_URL);
  if (fallback) return false;
  await new Promise<void>((resolve) => {
    // `style.load` fires once the NEW style is in place (`styledata` can fire for the old one).
    map.once('style.load', () => resolve());
    map.setStyle(style, { diff: false });
  });
  return true;
}

const BUILDINGS_3D = 'buildings-3d';

/** Pitches the camera and extrudes the basemap's buildings (3D), or flattens everything (2D). */
export function setView3D(map: MlMap, on: boolean, animate = true) {
  if (animate) map.easeTo({ pitch: on ? 55 : 0, bearing: on ? 29 : 0, duration: 900 });
  if (!on) {
    if (map.getLayer(BUILDINGS_3D)) map.removeLayer(BUILDINGS_3D);
    return;
  }
  if (map.getLayer(BUILDINGS_3D)) return;
  // Reuse whatever vector source the style already draws buildings from; the offline fallback
  // style has none, so the 3D view then simply has no buildings.
  const flat = map.getStyle()?.layers?.find((l) => 'source-layer' in l && l['source-layer'] === 'building');
  if (!flat || !('source' in flat) || typeof flat.source !== 'string') return;
  map.addLayer(
    {
      id: BUILDINGS_3D,
      type: 'fill-extrusion',
      source: flat.source,
      'source-layer': 'building',
      minzoom: 13,
      paint: {
        'fill-extrusion-color': '#c4c6ca',
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 12],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.95,
      },
    },
    // Below the region mask, so buildings outside the region are painted over.
    map.getLayer(MASK_LAYER_ID) ? MASK_LAYER_ID : undefined,
  );
}
