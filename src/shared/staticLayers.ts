import type { Map as MlMap, GeoJSONSource } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import type { Focus } from './focus';
import { MASK_LAYER_ID } from './region';
import { loadStyle, DEFAULT_STYLE_URL, LIGHT_STYLE_URL } from './mapStyle';

const STATION_LABELS = 'station-labels';

/** Station names, shown for lines in focus. Uses the basemap's own font; without one, no labels. */
function addStationLabels(map: MlMap) {
  const symbol = map.getStyle()?.layers?.find((l) => l.type === 'symbol' && Array.isArray(l.layout?.['text-font']));
  if (map.getLayer(STATION_LABELS) || !symbol || symbol.type !== 'symbol') return;
  map.addLayer({
    id: STATION_LABELS,
    type: 'symbol',
    source: 'stations',
    layout: {
      visibility: 'none',
      'text-font': symbol.layout!['text-font'],
      'text-field': ['get', 'name'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 10, 11, 15, 14],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
      'text-radial-offset': 0.9,
      'text-justify': 'auto',
      'text-max-width': 9,
      'text-padding': 1,
    },
    paint: { 'text-halo-width': 1.6 },
  });
}

/** Style expressions cannot search array properties reliably, so spell routes out as "|subway:L|subway:G|". */
function withRouteKeys(stations: FeatureCollection): FeatureCollection {
  return {
    ...stations,
    features: stations.features.map((f) => {
      const p = f.properties ?? {};
      const keys = ((p.routes as string[] | undefined) ?? []).map((r) => `${p.system}:${r}`);
      return { ...f, properties: { ...p, routeKeys: `|${keys.join('|')}|` } };
    }),
  };
}

/** Adds (or refreshes) the line and station layers drawn by MapLibre under the trains. */
export function setStaticLayers(map: MlMap, lines: FeatureCollection, stations: FeatureCollection) {
  const lineSrc = map.getSource('lines') as GeoJSONSource | undefined;
  if (lineSrc) {
    lineSrc.setData(lines);
  } else {
    map.addSource('lines', { type: 'geojson', data: lines });
    map.addLayer({
      id: 'lines-casing',
      type: 'line',
      source: 'lines',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#000000', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 3, 15, 9], 'line-opacity': 0.6 },
    });
    map.addLayer({
      id: 'lines',
      type: 'line',
      source: 'lines',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.5, 15, 5],
        'line-opacity': 0.85,
      },
    });
  }
  const stationSrc = map.getSource('stations') as GeoJSONSource | undefined;
  if (stationSrc) {
    stationSrc.setData(withRouteKeys(stations));
  } else {
    map.addSource('stations', { type: 'geojson', data: withRouteKeys(stations) });
    map.addLayer({
      id: 'stations',
      type: 'circle',
      source: 'stations',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 1.5, 13, 3.5, 16, 6],
        'circle-color': '#ffffff',
        'circle-stroke-color': '#000000',
        'circle-stroke-width': 1,
      },
    });
  }
}

const BUILDINGS_3D = 'buildings-3d';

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

/**
 * Styles the lines and stations. In 3D the tracks are wide graphite ribbons, so the trains carry
 * the line colour; in 2D they are coloured strokes. With a focus, the chosen lines take their
 * colour in both views and are drawn on top, while the rest fade. Call after setStaticLayers().
 */
export function setTrackLook(map: MlMap, on3d: boolean, focus: Focus) {
  if (!map.getLayer('lines')) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Expr = any;
  const lineOn: Expr = ['in', ['concat', ['get', 'system'], ':', ['get', 'routeId']], ['literal', [...focus]]];
  const byFocus = (on: Expr, off: Expr): Expr => (focus.size ? ['case', lineOn, on, off] : on);
  const width = (lo: number, hi: number): Expr =>
    ['interpolate', ['linear'], ['zoom'], 9, byFocus(lo, 1), 15, byFocus(hi, 3)];
  // Opaque and close to the background, not translucent: a route has dozens of overlapping shapes,
  // which would add up to solid colour.
  const muted = on3d ? '#cfd3d8' : '#1f262e';
  const look = on3d
    ? { casing: '#7d838c', casingWidth: width(3.5, 16), casingOpacity: 0.9, line: '#3b4048', width: width(2, 12), opacity: 1 }
    : { casing: '#000000', casingWidth: width(3, 9), casingOpacity: 0.6, line: ['get', 'color'], width: width(1.5, 5), opacity: 0.85 };
  map.setPaintProperty('lines-casing', 'line-color', look.casing);
  map.setPaintProperty('lines-casing', 'line-width', look.casingWidth);
  map.setPaintProperty('lines-casing', 'line-opacity', byFocus(look.casingOpacity, 0));
  map.setPaintProperty('lines', 'line-color', focus.size ? byFocus(['get', 'color'], muted) : look.line);
  map.setPaintProperty('lines', 'line-width', look.width);
  map.setPaintProperty('lines', 'line-opacity', focus.size ? 1 : look.opacity);
  map.setLayoutProperty('lines', 'line-sort-key', byFocus(1, 0));

  if (!map.getLayer('stations')) return;
  addStationLabels(map);
  const served: Expr = ['any', ...[...focus].map((key) => ['in', `|${key}|`, ['get', 'routeKeys']])];
  const stationOpacity: Expr = focus.size ? ['case', served, 1, 0.12] : 1;
  map.setPaintProperty('stations', 'circle-opacity', stationOpacity);
  map.setPaintProperty('stations', 'circle-stroke-opacity', stationOpacity);
  if (map.getLayer(STATION_LABELS)) {
    map.setLayoutProperty(STATION_LABELS, 'visibility', focus.size ? 'visible' : 'none');
    map.setFilter(STATION_LABELS, focus.size ? served : null);
    map.setPaintProperty(STATION_LABELS, 'text-color', on3d ? '#1b2129' : '#ffffff');
    map.setPaintProperty(STATION_LABELS, 'text-halo-color', on3d ? '#ffffff' : '#0a0a0a');
  }
}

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
    map.getLayer(MASK_LAYER_ID) ? MASK_LAYER_ID : map.getLayer('lines-casing') ? 'lines-casing' : undefined,
  );
}
