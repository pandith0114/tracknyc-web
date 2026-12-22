import type { StyleSpecification } from 'maplibre-gl';

/**
 * The only area the map draws: the five boroughs (incl. Staten Island) plus Nassau and Suffolk,
 * i.e. everywhere the subway, SIR and LIRR run. A hand-drawn outline, deliberately generous on the
 * water side so no station or track sits under the mask.
 */
export const REGION_OUTLINE: [number, number][] = [
  // Staten Island's west shore, then north up the middle of the Hudson.
  [-74.268, 40.492], [-74.262, 40.548], [-74.205, 40.6], [-74.195, 40.648], [-74.1, 40.65],
  [-74.055, 40.66], [-74.045, 40.69], [-74.022, 40.715], [-74.015, 40.76], [-73.985, 40.8],
  [-73.955, 40.85], [-73.935, 40.885], [-73.922, 40.918],
  // The Bronx's northern edge, then east through Long Island Sound to Orient and Montauk.
  [-73.86, 40.915], [-73.825, 40.908], [-73.775, 40.888], [-73.74, 40.875], [-73.65, 40.93],
  [-73.5, 40.97], [-73.3, 40.99], [-73.0, 41.01], [-72.7, 41.04], [-72.4, 41.13], [-72.2, 41.2],
  [-71.82, 41.1],
  // Back west along the Atlantic shore.
  [-71.84, 41.01], [-72.4, 40.78], [-72.9, 40.69], [-73.3, 40.6], [-73.6, 40.555],
  [-73.75, 40.555], [-73.95, 40.53], [-74.05, 40.545], [-74.13, 40.49], [-74.22, 40.468],
  [-74.268, 40.492],
];

const lons = REGION_OUTLINE.map((p) => p[0]);
const lats = REGION_OUTLINE.map((p) => p[1]);

/** [west, south, east, north] around the outline; no tiles are requested outside it. */
export const REGION_BOUNDS: [number, number, number, number] = [
  Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats),
];

/**
 * On phones the bottom sheet covers over half the map, so the camera has to sit well south of
 * whatever it shows above the sheet. With less room than this, lines end up hidden behind it.
 */
const SOUTH_SLACK = 0.6;

/** Camera limits: slack around the region so its edges can still be centred. */
export const CAMERA_BOUNDS: [[number, number], [number, number]] = [
  [REGION_BOUNDS[0] - 0.1, REGION_BOUNDS[1] - SOUTH_SLACK],
  [REGION_BOUNDS[2] + 0.1, REGION_BOUNDS[3] + 0.1],
];
export const MIN_ZOOM = 8.5;

export const MASK_LAYER_ID = 'region-mask';

/** Ray-casting point-in-polygon test against the outline. */
export function inRegion(lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = REGION_OUTLINE.length - 1; i < REGION_OUTLINE.length; j = i++) {
    const [ax, ay] = REGION_OUTLINE[i];
    const [bx, by] = REGION_OUTLINE[j];
    if (ay > lat !== by > lat && lon < ((bx - ax) * (lat - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/**
 * A copy of the basemap style that only loads tiles inside the region's bounding box and paints
 * over everything outside the outline (labels included).
 */
export function restrictStyle(style: StyleSpecification, maskColor: string): StyleSpecification {
  const sources = Object.fromEntries(
    Object.entries(style.sources).map(([id, src]) => [
      id,
      src.type === 'vector' || src.type === 'raster' || src.type === 'raster-dem' ? { ...src, bounds: REGION_BOUNDS } : src,
    ]),
  ) as StyleSpecification['sources'];
  const world: [number, number][] = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
  return {
    ...style,
    sources: {
      ...sources,
      [MASK_LAYER_ID]: {
        type: 'geojson',
        // Second ring = the hole the city shows through.
        data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [world, REGION_OUTLINE] } },
      },
    },
    layers: [
      ...style.layers,
      {
        id: MASK_LAYER_ID,
        type: 'fill',
        source: MASK_LAYER_ID,
        // Just under 1 keeps the fill in the translucent pass, so it covers 3D buildings too.
        paint: { 'fill-color': maskColor, 'fill-opacity': 0.999, 'fill-antialias': true },
      },
    ],
  };
}
