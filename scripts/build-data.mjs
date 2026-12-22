// Downloads the MTA static timetables and packs what the browser needs into public/data/.
// Browsers cannot fetch these zips themselves (no CORS headers), so this runs at build time.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { buildTracks } from './build-tracks.mjs';

// Station complexes and structure types (elevated, subway, …), which GTFS does not carry.
const STATIONS = 'https://data.ny.gov/resource/39hk-dx4f.json?$limit=2000';

const SYSTEMS = {
  subway: 'https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip',
  lirr: 'https://rrgtfsfeeds.s3.amazonaws.com/gtfslirr.zip',
};

function csv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows;
  const names = header.map((h) => h.replace(/^\uFEFF/, '').trim());
  return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(names.map((n, i) => [n, (r[i] ?? '').trim()])));
}

const seconds = (hms) => hms.split(':').reduce((total, part) => total * 60 + Number(part), 0);
const round = (v) => Math.round(Number(v) * 1e5) / 1e5;
const color = (c, fallback) => (/^#?[0-9a-f]{6}$/i.test(c ?? '') ? c.replace('#', '').toUpperCase() : fallback);

function pack(system, files) {
  const read = (name, required = false) => {
    if (files[name]) return csv(strFromU8(files[name]));
    if (required) throw new Error(`${system}: ${name} missing`);
    return [];
  };

  const stopTimes = new Map();
  for (const r of read('stop_times.txt', true)) {
    const arrival = r.arrival_time || r.departure_time;
    if (!arrival) continue;
    let list = stopTimes.get(r.trip_id);
    if (!list) stopTimes.set(r.trip_id, (list = []));
    list.push([Number(r.stop_sequence), r.stop_id, seconds(arrival), seconds(r.departure_time || arrival)]);
  }

  const patterns = [];
  const patternIds = new Map();
  const trips = [];
  for (const t of read('trips.txt', true)) {
    const list = stopTimes.get(t.trip_id)?.sort((a, b) => a[0] - b[0]);
    if (!list || list.length < 2) continue;
    const start = list[0][2];
    const pattern = [list.map((s) => s[1]), list.map((s) => s[2] - start), list.map((s) => s[3] - start)];
    const key = JSON.stringify(pattern);
    if (!patternIds.has(key)) patternIds.set(key, patterns.push(pattern) - 1);
    trips.push([t.trip_id, t.route_id, t.service_id, t.trip_headsign ?? '', Number(t.direction_id || 0),
      t.shape_id ?? '', patternIds.get(key), start]);
  }

  const points = new Map();
  for (const p of read('shapes.txt')) {
    let list = points.get(p.shape_id);
    if (!list) points.set(p.shape_id, (list = []));
    list.push([Number(p.shape_pt_sequence), round(p.shape_pt_lat), round(p.shape_pt_lon)]);
  }
  const used = new Set(trips.map((t) => t[5]));
  const shapes = {};
  for (const [id, list] of points) {
    if (used.has(id) && list.length > 1) shapes[id] = list.sort((a, b) => a[0] - b[0]).flatMap((p) => [p[1], p[2]]);
  }

  const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  return {
    system,
    zone: read('agency.txt')[0]?.agency_timezone || 'America/New_York',
    stops: read('stops.txt', true).map((s) => [s.stop_id, s.stop_name, round(s.stop_lat), round(s.stop_lon),
      Number(s.location_type || 0), s.parent_station ?? '']),
    routes: read('routes.txt', true).map((r) => [r.route_id, r.route_short_name ?? '', r.route_long_name ?? '',
      color(r.route_color, '808183'), color(r.route_text_color, 'FFFFFF')]),
    shapes,
    calendar: read('calendar.txt').map((c) => [c.service_id, days.map((d) => c[d]).join(''), c.start_date, c.end_date]),
    calendarDates: read('calendar_dates.txt').map((c) => [c.service_id, c.date, Number(c.exception_type)]),
    patterns,
    trips,
  };
}

async function stationFacts() {
  const res = await fetch(STATIONS);
  if (!res.ok) throw new Error(`${STATIONS}: HTTP ${res.status}`);
  const rows = await res.json();
  if (rows.length < 400) throw new Error(`station list: only ${rows.length} rows`);
  return Object.fromEntries(rows.map((r) => [r.gtfs_stop_id,
    { structure: r.structure.toLowerCase(), division: r.division, complex: r.complex_id }]));
}

mkdirSync(new URL('../public/data/', import.meta.url), { recursive: true });
const write = (name, value) => {
  const json = JSON.stringify(value);
  writeFileSync(new URL(`../public/data/${name}.json`, import.meta.url), json);
  return `${(json.length / 1e6).toFixed(1)} MB`;
};
const facts = { subway: await stationFacts() };
const overrides = { subway: JSON.parse(readFileSync(new URL('./overrides.json', import.meta.url), 'utf8')) };
for (const [system, url] of Object.entries(SYSTEMS)) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const data = pack(system, unzipSync(new Uint8Array(await res.arrayBuffer())));
  if (data.trips.length === 0 || data.stops.length === 0) throw new Error(`${system}: empty timetable`);
  console.log(`${system}: ${data.trips.length} trips, ${data.patterns.length} patterns, ${write(system, data)}`);
  const tracks = buildTracks(data, facts[system] ?? {}, overrides[system]);
  console.log(`${system}: ${tracks.ribbons.length} track ribbons, ${tracks.complexes.length} stations, `
    + `${tracks.crossings.length} crossings, ${write(`${system}-tracks`, tracks)}`);
}
