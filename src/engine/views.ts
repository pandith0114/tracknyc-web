import type { Feature, FeatureCollection } from 'geojson';
import type { DepartureBoard, NearbyStation, RouteView, SystemView, TrainDetail, TrainState } from '../shared/types';
import type { Feed, TripUpdate } from './decode';
import { distance, type Polyline } from './geo';
import type { Network } from './network';
import type { SystemTracks } from '../track/types';
import { delaySeconds, type Matcher } from './position';
import { localDate } from './time';

export interface SystemInfo { net: Network; match: Matcher; displayName: string; attribution: string; tracks?: SystemTracks }
export interface LoadedFeed { feedId: string; system: string; feed: Feed }

const BOARD_WINDOW_MS = 60 * 60_000;
const BOARD_LIMIT = 24;
const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });
const split = (publicId: string) => {
  const i = publicId.indexOf(':');
  return [publicId.slice(0, i), publicId.slice(i + 1)];
};

export function systemViews(systems: SystemInfo[]): SystemView[] {
  return systems.map(({ net, displayName, attribution }) => {
    const bounds: [number, number, number, number] = [180, 90, -180, -90];
    for (const { location: [lat, lon] } of net.stops.values()) {
      bounds[0] = Math.min(bounds[0], lon);
      bounds[1] = Math.min(bounds[1], lat);
      bounds[2] = Math.max(bounds[2], lon);
      bounds[3] = Math.max(bounds[3], lat);
    }
    const routes: RouteView[] = [...net.routes.values()]
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
      .map((r) => ({
        system: net.system, id: r.id, publicId: `${net.system}:${r.id}`, shortName: r.name,
        longName: r.longName, color: `#${r.color}`, textColor: `#${r.textColor}`,
      }));
    return { id: net.system, displayName, attribution, replay: false, bounds, routes };
  });
}

export function lines(systems: SystemInfo[]): FeatureCollection {
  return collection(systems.flatMap(({ net, tracks }) => {
    if (tracks) return Object.entries(tracks.shapes).map(([shapeId, shape]): Feature => {
      const r = net.routes.get(shape.route);
      const coordinates: [number, number][] = [];
      for (let i = 0; i < shape.path.length; i += 2) coordinates.push([shape.path[i + 1], shape.path[i]]);
      return {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates },
        properties: {
          system: net.system, routeId: shape.route, route: r?.name ?? shape.route, color: `#${r?.color ?? '808183'}`,
          shapeId, lane: shape.lane, z: shape.z, level: shape.level,
        },
      };
    });
    const routeByShape = new Map<string, string>();
    for (const t of net.trips.values()) if (t.shapeId && !routeByShape.has(t.shapeId)) routeByShape.set(t.shapeId, t.routeId);
    const feature = (routeId: string, shapeId: string, line: Polyline): Feature => {
      const r = net.routes.get(routeId);
      return {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line.points.map(([lat, lon]) => [lon, lat]) },
        properties: { system: net.system, routeId, route: r?.name ?? routeId, color: `#${r?.color ?? '808183'}`, shapeId },
      };
    };
    return [...routeByShape].flatMap(([shapeId, routeId]) => {
      const line = net.shapes.get(shapeId);
      return line ? [feature(routeId, shapeId, line)] : [];
    });
  }));
}

export function stations(systems: SystemInfo[]): FeatureCollection {
  return collection(systems.flatMap(({ net }) => {
    const served = net.stationRoutes();
    return net.stations().filter((s) => served.has(s.id)).map((s): Feature => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.location[1], s.location[0]] },
      properties: { id: `${net.system}:${s.id}`, system: net.system, name: s.name, routes: [...served.get(s.id)!].sort() },
    }));
  }));
}

export function departureBoard(systems: SystemInfo[], feeds: LoadedFeed[], publicId: string, now: number): DepartureBoard | undefined {
  const [system, stopId] = split(publicId);
  const info = systems.find((s) => s.net.system === system);
  const station = info?.net.stationOf(stopId);
  if (!info || !station) return undefined;
  const { net, match } = info;
  // One board for the whole complex: every member station's platforms.
  const complex = info.tracks?.complexes.find((c) => c.stations.includes(station.id));
  const platforms = new Set((complex?.stations ?? [station.id]).flatMap((id) => [id, ...net.platformsOf(id)]));
  const routesHere = new Set<string>();
  const departures: DepartureBoard['departures'] = [];
  for (const { feed, system: feedSystem } of feeds) {
    if (feedSystem !== system) continue;
    for (const tu of feed.tripUpdates) {
      if (tu.canceled) continue;
      for (const stu of tu.stopTimeUpdates) {
        const when = stu.arrival ?? stu.departure;
        if (!platforms.has(stu.stopId) || stu.skipped || when === undefined
          || when < now - 30_000 || when > now + BOARD_WINDOW_MS) continue;
        const date = tu.startDate ?? localDate(now, net.zone);
        const trip = match(tu, date);
        const routeId = tu.routeId ?? trip?.routeId;
        const route = routeId ? net.routes.get(routeId) : undefined;
        if (routeId) routesHere.add(routeId);
        departures.push({
          trainId: `${system}:${tu.tripId}`,
          tripId: tu.tripId,
          routeId,
          route: route?.name ?? routeId ?? '',
          color: `#${route?.color ?? '808183'}`,
          headsign: trip?.headsign.trim() ? trip.headsign : lastStopName(net, tu),
          direction: tu.nyct ? tu.nyct.direction
            : stu.stopId.length === station.id.length + 1 ? stu.stopId.slice(station.id.length)
            : trip && String(trip.direction),
          arrival: new Date(when).toISOString(),
          minutesAway: Math.max(0, Math.trunc((when - now) / 60_000)),
          delaySec: delaySeconds(net, trip, stu, date),
          track: stu.track,
          status: when - now <= 30_000 ? 'arriving' : 'scheduled',
        });
      }
    }
  }
  departures.sort((a, b) => a.arrival.localeCompare(b.arrival));
  return {
    stationId: `${system}:${station.id}`, name: complex?.name ?? station.name, system, routes: [...routesHere].sort(),
    generatedAt: new Date(now).toISOString(), departures: departures.slice(0, BOARD_LIMIT),
  };
}

function lastStopName(net: Network, tu: TripUpdate): string | undefined {
  const last = tu.stopTimeUpdates.at(-1);
  return last && net.stationOf(last.stopId)?.name;
}

export function trainDetail(systems: SystemInfo[], feeds: LoadedFeed[], train: TrainState, now: number): TrainDetail | undefined {
  const net = systems.find((s) => s.net.system === train.system)?.net;
  if (!net) return undefined;
  const route = train.routeId ? net.routes.get(train.routeId) : undefined;
  const tu = feeds.find((f) => f.feedId === train.feedId)?.feed.tripUpdates.find((u) => u.tripId === train.tripId);
  const upcomingStops = (tu?.stopTimeUpdates ?? []).flatMap((stu) => {
    const when = stu.arrival ?? stu.departure;
    if (when === undefined || when < now - 60_000) return [];
    return [{
      stopId: `${net.system}:${stu.stopId}`, name: net.stationOf(stu.stopId)?.name ?? stu.stopId,
      arrival: new Date(when).toISOString(), delaySec: stu.arrivalDelaySec, track: stu.track, skipped: stu.skipped,
    }];
  });
  return {
    train, route: route?.name ?? train.routeId ?? '', color: `#${route?.color ?? '808183'}`,
    textColor: `#${route?.textColor ?? 'FFFFFF'}`, upcomingStops,
  };
}

export function nearbyStations(systems: SystemInfo[], lat: number, lon: number, radiusM = 1500, limit = 8): (NearbyStation & { distanceM: number })[] {
  return systems
    .flatMap(({ net }) => {
      const served = net.stationRoutes();
      return net.stations().filter((s) => served.has(s.id)).map((s) => ({
        stationId: `${net.system}:${s.id}`, name: s.name, system: net.system, lat: s.location[0], lon: s.location[1],
        distanceM: Math.round(distance([lat, lon], s.location)), routes: [...served.get(s.id)!].sort(),
      }));
    })
    .filter((s) => s.distanceM <= radiusM)
    .sort((a, b) => a.distanceM - b.distanceM)
    .slice(0, limit);
}
