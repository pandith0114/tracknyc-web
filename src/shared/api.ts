import type { FeatureCollection } from 'geojson';
import { current, loadedFeeds, ready, STALE_AFTER_SEC } from '../engine/runtime';
import * as views from '../engine/views';
import type {
  AccuracyResponse, DepartureBoard, FeedsHealthResponse, NearbyStation, SystemView, TrainDetail, TrainsResponse,
} from './types';
import type { SystemTracks } from '../track/types';

/** The same calls the server version made over HTTP, answered in the page. */
function found<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`no such ${what}`);
  return value;
}

export const api = {
  tracks: async (): Promise<(SystemTracks & { system: string })[]> =>
    (await ready()).flatMap(({ net, tracks }) => (tracks ? [{ system: net.system, ...tracks }] : [])),
  // Prediction accuracy needs a history collected by a server, so there is none here.
  accuracy: async (_signal?: AbortSignal): Promise<AccuracyResponse> => ({ since: new Date().toISOString(), rows: [] }),
  systems: async (_signal?: AbortSignal): Promise<SystemView[]> => views.systemViews(await ready()),
  lines: async (_signal?: AbortSignal): Promise<FeatureCollection> => views.lines(await ready()),
  stations: async (_signal?: AbortSignal): Promise<FeatureCollection> => views.stations(await ready()),
  trains: async (_signal?: AbortSignal): Promise<TrainsResponse> => {
    await ready();
    const { generatedAt, trains } = current();
    return { generatedAt: new Date(generatedAt).toISOString(), count: trains.size, trains: [...trains.values()] };
  },
  feedHealth: async (_signal?: AbortSignal): Promise<FeedsHealthResponse> => {
    await ready();
    return { generatedAt: new Date().toISOString(), mode: 'live', staleAfterSeconds: STALE_AFTER_SEC, feeds: current().health };
  },
  station: async (id: string, _signal?: AbortSignal): Promise<DepartureBoard> =>
    found(views.departureBoard(await ready(), loadedFeeds(), id, Date.now()), 'station'),
  train: async (id: string, _signal?: AbortSignal): Promise<TrainDetail> => {
    const systems = await ready();
    const train = found(current().trains.get(id), 'train');
    return found(views.trainDetail(systems, loadedFeeds(), train, Date.now()), 'train');
  },
  nearbyStations: async (lat: number, lon: number, _signal?: AbortSignal): Promise<NearbyStation[]> =>
    views.nearbyStations(await ready(), lat, lon),
};
