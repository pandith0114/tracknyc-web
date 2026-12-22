import maplibregl, { type Map as MlMap } from 'maplibre-gl';
import type { RouteView } from '../shared/types';
import type { Complex, SystemTracks } from './types';

/** Fewest lines a station needs to be named at a zoom. */
function minRoutes(zoom: number): number {
  if (zoom < 11.5) return Infinity;
  if (zoom < 12.5) return 4;
  if (zoom < 13.5) return 2;
  return 1;
}

/**
 * One label per station complex, with a bullet for every line: HTML, so it stays flat on screen.
 * Where labels would overlap, the station with more lines wins. Returns a function that removes them.
 */
export function addStationLabels(
  map: MlMap,
  systems: (SystemTracks & { system: string })[],
  routes: Map<string, RouteView>,
  focus: ReadonlySet<string>,
  onStation: (id: string) => void,
): () => void {
  const items = systems.flatMap(({ system, complexes }) => complexes.map((c) => ({ system, c })))
    .filter(({ system, c }) => focus.size === 0 || c.routes.some((r) => focus.has(`${system}:${r}`)))
    .sort((a, b) => b.c.routes.length - a.c.routes.length || a.c.name.localeCompare(b.c.name));
  const shown = new Map<Complex, { marker: maplibregl.Marker; el: HTMLElement }>();

  const create = (system: string, c: Complex) => {
    const el = document.createElement('button');
    el.className = 'station-label';
    el.title = 'Show departures';
    el.onclick = (e) => {
      e.stopPropagation();
      onStation(`${system}:${c.main}`);
    };
    const name = document.createElement('span');
    name.textContent = c.name;
    const bullets = document.createElement('span');
    bullets.className = 'station-bullets';
    for (const id of c.routes) {
      const route = routes.get(`${system}:${id}`);
      // Railroad branches have long names; a plain dot of their colour reads better.
      const bullet = document.createElement('i');
      bullet.textContent = route && route.shortName.length <= 2 ? route.shortName : '';
      bullet.style.background = route?.color ?? '#808183';
      bullet.style.color = route?.textColor ?? '#fff';
      bullet.title = route?.shortName ?? id;
      bullets.append(bullet);
    }
    el.append(name, bullets);
    const marker = new maplibregl.Marker({ element: el, anchor: 'top', offset: [0, 8] })
      .setLngLat([c.at[1], c.at[0]]).addTo(map);
    return { marker, el };
  };

  const layout = () => {
    // A focused line is named all along it, however far out.
    const least = focus.size ? 1 : minRoutes(map.getZoom());
    const { clientWidth, clientHeight } = map.getContainer();
    const taken: [number, number, number, number][] = [];
    const keep = new Set<Complex>();
    for (const { system, c } of items) {
      if (c.routes.length < least) continue;
      const p = map.project([c.at[1], c.at[0]]);
      if (p.x < 0 || p.y < 0 || p.x > clientWidth || p.y > clientHeight) continue;
      // Estimated size: measuring hundreds of elements on every move would be slow.
      const w = Math.max(c.name.length * 6.5, c.routes.length * 15) + 6;
      const box: [number, number, number, number] = [p.x - w / 2, p.y + 8, p.x + w / 2, p.y + 40];
      if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue;
      taken.push(box);
      keep.add(c);
      if (!shown.has(c)) shown.set(c, create(system, c));
    }
    for (const [c, label] of shown) {
      if (keep.has(c)) continue;
      label.marker.remove();
      shown.delete(c);
    }
  };
  layout();
  map.on('moveend', layout);
  return () => {
    map.off('moveend', layout);
    shown.forEach((l) => l.marker.remove());
    shown.clear();
  };
}
