import { distance, Polyline, type LatLon } from './geo';

/** Shape of public/data/<system>.json, written by scripts/build-data.mjs. */
export interface NetworkData {
  system: string;
  zone: string;
  stops: [id: string, name: string, lat: number, lon: number, locationType: number, parent: string][];
  routes: [id: string, shortName: string, longName: string, color: string, textColor: string][];
  shapes: Record<string, number[]>;
  calendar: [serviceId: string, days: string, start: string, end: string][];
  calendarDates: [serviceId: string, date: string, type: number][];
  /** Stop sequences with times relative to the trip's start, shared between trips. */
  patterns: [stopIds: string[], arrivals: number[], departures: number[]][];
  trips: [id: string, routeId: string, serviceId: string, headsign: string, direction: number, shapeId: string,
    pattern: number, start: number][];
}

export interface Stop { id: string; name: string; location: LatLon; type: number; parent: string }
export interface Route { id: string; name: string; longName: string; color: string; textColor: string }
export interface Segment { geometry: Polyline; runSec: number }
export interface Trip {
  id: string;
  routeId: string;
  serviceId: string;
  headsign: string;
  direction: number;
  shapeId: string;
  stopIds: string[];
  arrival(i: number): number;
  departure(i: number): number;
}

const MAX_SNAP_M = 250;

export class Network {
  readonly system: string;
  readonly zone: string;
  readonly stops = new Map<string, Stop>();
  readonly routes = new Map<string, Route>();
  readonly trips = new Map<string, Trip>();
  readonly shapes = new Map<string, Polyline>();
  readonly segments = new Map<string, Segment>();
  private readonly predecessors = new Map<string, string>();
  private readonly platforms = new Map<string, string[]>();
  private readonly weekly = new Map<string, { days: string; start: string; end: string }>();
  private readonly exceptions = new Map<string, number>();
  private routesByStation?: Map<string, Set<string>>;

  constructor(d: NetworkData) {
    this.system = d.system;
    this.zone = d.zone;
    for (const [id, name, lat, lon, type, parent] of d.stops) {
      this.stops.set(id, { id, name, location: [lat, lon], type, parent });
      if (type !== 1) {
        const station = parent || id;
        this.platforms.set(station, [...(this.platforms.get(station) ?? []), id]);
      }
    }
    for (const [id, short, long, color, textColor] of d.routes) {
      this.routes.set(id, { id, name: short.trim() || long, longName: long, color, textColor });
    }
    for (const [id, flat] of Object.entries(d.shapes)) {
      const points: LatLon[] = [];
      for (let i = 0; i < flat.length; i += 2) points.push([flat[i], flat[i + 1]]);
      this.shapes.set(id, new Polyline(points));
    }
    for (const [sid, days, start, end] of d.calendar) this.weekly.set(sid, { days, start, end });
    for (const [sid, date, type] of d.calendarDates) this.exceptions.set(`${sid}|${date}`, type);

    const located = new Map<string, number>();
    for (const [id, routeId, serviceId, headsign, direction, shapeId, p, start] of d.trips) {
      const [stopIds, arr, dep] = d.patterns[p];
      const trip: Trip = {
        id, routeId, serviceId, headsign, direction, shapeId, stopIds,
        arrival: (i) => start + arr[i],
        departure: (i) => start + dep[i],
      };
      this.trips.set(id, trip);
      for (let i = 1; i < stopIds.length; i++) {
        const pred = `${routeId}|${stopIds[i]}`;
        if (!this.predecessors.has(pred)) this.predecessors.set(pred, stopIds[i - 1]);
        this.addSegment(trip, i, located);
      }
    }
  }

  private addSegment(trip: Trip, i: number, located: Map<string, number>) {
    const from = this.stops.get(trip.stopIds[i - 1]);
    const to = this.stops.get(trip.stopIds[i]);
    if (!from || !to) return;
    const key = `${from.id}>${to.id}`;
    if (this.segments.has(key)) return;
    const shape = this.shapes.get(trip.shapeId);
    let geometry: Polyline | undefined;
    if (shape) {
      const at = (s: Stop) => {
        const k = `${trip.shapeId}|${s.id}`;
        let f = located.get(k);
        if (f === undefined) located.set(k, (f = shape.locate(s.location)));
        return f;
      };
      const a = at(from);
      const b = at(to);
      if (b > a && distance(shape.interpolate(a), from.location) <= MAX_SNAP_M
        && distance(shape.interpolate(b), to.location) <= MAX_SNAP_M) {
        geometry = shape.substring(a, b);
      }
    }
    this.segments.set(key, {
      geometry: geometry ?? new Polyline([from.location, to.location]),
      runSec: Math.max(1, trip.arrival(i) - trip.departure(i - 1)),
    });
  }

  stationOf(stopId: string): Stop | undefined {
    const s = this.stops.get(stopId);
    return s && (this.stops.get(s.parent || s.id) ?? s);
  }

  stations(): Stop[] {
    return [...this.stops.values()].filter((s) => s.type === 1 || (!s.parent && s.type === 0));
  }

  platformsOf(stationId: string): string[] {
    return this.platforms.get(stationId) ?? [stationId];
  }

  predecessor(routeId: string, stopId: string): string | undefined {
    return this.predecessors.get(`${routeId}|${stopId}`);
  }

  /** Route ids calling at each station. */
  stationRoutes(): Map<string, Set<string>> {
    if (!this.routesByStation) {
      this.routesByStation = new Map();
      for (const t of this.trips.values()) {
        for (const stopId of t.stopIds) {
          const station = this.stationOf(stopId)?.id ?? stopId;
          let set = this.routesByStation.get(station);
          if (!set) this.routesByStation.set(station, (set = new Set()));
          set.add(t.routeId);
        }
      }
    }
    return this.routesByStation;
  }

  /** date is yyyymmdd. */
  isServiceActive(serviceId: string, date: string): boolean {
    if (this.weekly.size === 0 && this.exceptions.size === 0) return true;
    const exception = this.exceptions.get(`${serviceId}|${date}`);
    if (exception !== undefined) return exception === 1;
    const c = this.weekly.get(serviceId);
    if (!c || date < c.start || date > c.end) return false;
    const day = new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T12:00:00Z`).getUTCDay();
    return c.days[(day + 6) % 7] === '1'; // Monday first
  }
}
