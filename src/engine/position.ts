import type { TrainState } from '../shared/types';
import type { Feed, StopTimeUpdate, TripUpdate, Vehicle } from './decode';
import { clamp, distance, Polyline, type LatLon } from './geo';
import type { Network, Trip } from './network';
import { localDate, serviceTime } from './time';

export type Matcher = (tu: TripUpdate, serviceDate: string) => Trip | undefined;

const NYCT_ID = /(\d{6})_([A-Za-z0-9]+)\.{1,2}([NS])([A-Za-z0-9]*)$/;
const TOLERANCE_HUNDREDTHS = 200;
const FALLBACK_SPEED_MPS = 10;

/** NYCT realtime trip ids only carry origin time, route and path, so match on those. */
export function matcherFor(net: Network, nyct: boolean): Matcher {
  const byRouteDirection = new Map<string, { origin: number; path: string; trip: Trip }[]>();
  if (nyct) {
    for (const trip of net.trips.values()) {
      const m = NYCT_ID.exec(trip.id);
      if (!m) continue;
      const key = `${m[2]}|${m[3]}`;
      let list = byRouteDirection.get(key);
      if (!list) byRouteDirection.set(key, (list = []));
      list.push({ origin: Number(m[1]), path: m[4], trip });
    }
  }
  return (tu, serviceDate) => {
    const direct = net.trips.get(tu.tripId);
    if (direct || !nyct) return direct;
    const m = NYCT_ID.exec(tu.tripId);
    if (!m) return undefined;
    let best: Trip | undefined;
    let bestScore = Infinity;
    for (const c of byRouteDirection.get(`${m[2]}|${m[3]}`) ?? []) {
      const dt = Math.abs(c.origin - Number(m[1]));
      if (dt > TOLERANCE_HUNDREDTHS || !net.isServiceActive(c.trip.serviceId, serviceDate)) continue;
      const score = dt * 2 + (m[4] === '' || m[4] === c.path ? 0 : 1);
      if (score < bestScore) {
        bestScore = score;
        best = c.trip;
      }
    }
    return best;
  };
}

const arrivalOf = (s: StopTimeUpdate) => (s.arrival ?? s.departure)!;
const departureOf = (s: StopTimeUpdate) => (s.departure ?? s.arrival)!;
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
const iso = (ms: number) => new Date(ms).toISOString();

export function delaySeconds(net: Network, trip: Trip | undefined, stu: StopTimeUpdate, date: string): number | undefined {
  if (stu.arrivalDelaySec !== undefined) return stu.arrivalDelaySec;
  const i = trip?.stopIds.indexOf(stu.stopId) ?? -1;
  if (!trip || i < 0) return undefined;
  const scheduled = serviceTime(date, net.zone, stu.arrival !== undefined ? trip.arrival(i) : trip.departure(i));
  return Math.trunc((arrivalOf(stu) - scheduled) / 1000);
}

function runTime(net: Network, trip: Trip | undefined, from: string, to: string): number {
  const i = trip?.stopIds.indexOf(to) ?? -1;
  if (trip && i > 0 && trip.stopIds[i - 1] === from) return Math.max(1, trip.arrival(i) - trip.departure(i - 1));
  const segment = net.segments.get(`${from}>${to}`);
  if (segment) return segment.runSec;
  const a = net.stops.get(from);
  const b = net.stops.get(to);
  return Math.max(30, Math.floor((a && b ? distance(a.location, b.location) : 1000) / FALLBACK_SPEED_MPS));
}

function estimate(net: Network, match: Matcher, feedId: string, header: number, tu: TripUpdate,
                  vehicle: Vehicle | undefined, now: number): TrainState | undefined {
  if (tu.canceled || (tu.nyct && !tu.nyct.assigned)) return undefined;
  const stus = tu.stopTimeUpdates.filter(
    (s) => !s.skipped && (s.arrival ?? s.departure) !== undefined && net.stops.has(s.stopId));
  const idx = stus.findIndex((s) => departureOf(s) > now);
  if (idx < 0) return undefined; // no predictions left: the trip is over

  const date = tu.startDate ?? localDate(now, net.zone);
  const trip = match(tu, date);
  const routeId = tu.routeId ?? trip?.routeId;
  const next = stus[idx];
  const nextArrival = arrivalOf(next);
  const nextStop = net.stops.get(next.stopId)!;
  const nextStation = net.stationOf(next.stopId) ?? nextStop;

  let prevId: string | undefined;
  let prevDeparture: number | undefined;
  if (idx > 0) {
    prevId = stus[idx - 1].stopId;
    prevDeparture = departureOf(stus[idx - 1]);
  } else {
    const i = trip?.stopIds.indexOf(next.stopId) ?? -1;
    if (i > 0) prevId = trip!.stopIds[i - 1];
    else if (i < 0 && routeId) prevId = net.predecessor(routeId, next.stopId);
  }
  const segment = prevId ? net.segments.get(`${prevId}>${next.stopId}`) : undefined;
  if (prevId && prevDeparture === undefined) {
    prevDeparture = nextArrival - runTime(net, trip, prevId, next.stopId) * 1000;
  }

  let status: TrainState['status'] = 'IN_TRANSIT';
  let source: TrainState['positionSource'] = 'INTERPOLATED';
  let pos: LatLon;
  let bearing = 0;
  let speed = 0;
  let progress = 0;
  const dwelling = nextArrival <= now
    || (!!vehicle?.stopped && vehicle.stopId === next.stopId && idx === 0 && !prevId);
  if (vehicle?.position) {
    status = dwelling ? 'AT_STATION' : 'IN_TRANSIT';
    source = 'GPS';
    pos = vehicle.position;
    bearing = vehicle.bearing ?? 0;
  } else if (dwelling) {
    status = 'AT_STATION';
    pos = nextStation.location;
    progress = 1;
    bearing = segment?.geometry.bearingAt(1) ?? 0;
  } else if (!prevId || prevDeparture === undefined || prevDeparture > now) {
    status = prevId ? 'AT_STATION' : 'WAITING_AT_ORIGIN';
    pos = (prevId ? net.stationOf(prevId) ?? nextStation : nextStation).location;
    bearing = segment?.geometry.bearingAt(0) ?? 0;
  } else {
    const geometry = segment?.geometry
      ?? new Polyline([(net.stops.get(prevId) ?? nextStop).location, nextStop.location]);
    const total = Math.max(1, (nextArrival - prevDeparture) / 1000);
    progress = clamp((now - prevDeparture) / 1000 / total, 0, 1);
    pos = geometry.interpolate(progress);
    bearing = geometry.bearingAt(progress);
    speed = geometry.length / total;
  }

  const id = (s: string) => `${net.system}:${s}`;
  return {
    id: id(tu.tripId),
    system: net.system,
    feedId,
    routeId,
    tripId: tu.tripId,
    trainId: tu.nyct?.trainId,
    direction: tu.nyct?.direction ?? (trip ? String(trip.direction) : undefined),
    headsign: trip?.headsign.trim() ? trip.headsign : net.stationOf(stus[stus.length - 1].stopId)?.name,
    lat: round(pos[0], 6),
    lon: round(pos[1], 6),
    bearing: round(bearing, 1),
    speedMps: round(speed, 1),
    delaySec: delaySeconds(net, trip, next, date),
    status,
    positionSource: source,
    prevStopId: prevId ? id(prevId) : undefined,
    nextStopId: id(next.stopId),
    nextStopName: nextStation.name,
    nextArrival: iso(nextArrival),
    progress: round(progress, 3),
    dataTimestamp: iso(tu.timestamp ?? header),
    freshness: 'LIVE',
  };
}

export function computeTrains(net: Network, match: Matcher, feedId: string, feed: Feed, now: number): TrainState[] {
  const unique = new Map<string, TripUpdate>();
  for (const tu of feed.tripUpdates) {
    if (!tu.tripId) continue;
    const existing = unique.get(tu.tripId);
    if (!existing || (tu.timestamp ?? feed.timestamp) > (existing.timestamp ?? feed.timestamp)) unique.set(tu.tripId, tu);
  }
  const vehicles = new Map<string, Vehicle>();
  for (const v of feed.vehicles) if (!vehicles.has(v.tripId)) vehicles.set(v.tripId, v);
  const out: TrainState[] = [];
  for (const tu of unique.values()) {
    const state = estimate(net, match, feedId, feed.timestamp, tu, vehicles.get(tu.tripId), now);
    if (state) out.push(state);
  }
  return out;
}
