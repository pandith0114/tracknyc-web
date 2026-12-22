import type { FeatureCollection } from 'geojson';

/** Lines the user is focusing on, as "system:routeId". Empty means every line is shown equally. */
export type Focus = ReadonlySet<string>;

export function isFocused(focus: Focus, key: string): boolean {
  return focus.size === 0 || focus.has(key);
}

/** Adds or removes one line, keeping the others. */
export function toggleRoute(focus: Focus, key: string): Focus {
  const next = new Set(focus);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** Focuses all of a system's lines, or drops them when they are all focused already. */
export function toggleSystem(focus: Focus, keys: string[]): Focus {
  const next = new Set(focus);
  const all = keys.every((k) => focus.has(k));
  for (const k of keys) {
    if (all) next.delete(k);
    else next.add(k);
  }
  return next;
}

/** [[west, south], [east, north]] around the focused lines, or null when there is nothing to frame. */
export function focusBounds(lines: FeatureCollection, focus: Focus): [[number, number], [number, number]] | null {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const f of lines.features) {
    if (f.geometry.type !== 'LineString' || !focus.has(`${f.properties?.system}:${f.properties?.routeId}`)) continue;
    for (const [lon, lat] of f.geometry.coordinates) {
      w = Math.min(w, lon);
      e = Math.max(e, lon);
      s = Math.min(s, lat);
      n = Math.max(n, lat);
    }
  }
  return w <= e ? [[w, s], [e, n]] : null;
}
