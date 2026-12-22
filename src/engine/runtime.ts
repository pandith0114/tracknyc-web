/**
 * The backend, running in the page: loads the packaged timetables, polls the MTA feeds and
 * recomputes train positions every few seconds.
 */
import type { FeedHealth, TrainState } from '../shared/types';
import type { SystemTracks } from '../track/types';
import { decodeFeed, type Feed } from './decode';
import { Network, type NetworkData } from './network';
import { computeTrains, matcherFor } from './position';
import { TrainTracker } from './tracker';
import type { LoadedFeed, SystemInfo } from './views';

const MTA = 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/';
const SYSTEMS = [
  { id: 'subway', displayName: 'Subway', attribution: 'Data: MTA (not an official MTA product)', nyct: true },
  { id: 'lirr', displayName: 'LIRR', attribution: 'Data: MTA Long Island Rail Road (not an official MTA product)', nyct: false },
];
const subway = (id: string, path: string) => ({ id, system: 'subway', url: MTA + path, pollMs: 15_000 });
const FEEDS = [
  subway('subway-1234567', 'nyct%2Fgtfs'),
  ...['ace', 'bdfm', 'g', 'jz', 'l', 'nqrw', 'si'].map((g) => subway(`subway-${g}`, `nyct%2Fgtfs-${g}`)),
  { id: 'lirr', system: 'lirr', url: `${MTA}lirr%2Fgtfs-lirr`, pollMs: 30_000 },
];
export const STALE_AFTER_SEC = 60;
const TICK_MS = 5000;

export interface Snapshot { generatedAt: number; trains: Map<string, TrainState>; health: FeedHealth[] }

interface FeedState { feed?: Feed; lastSuccess?: number; failures: number; error?: string }

const state = new Map<string, FeedState>(FEEDS.map((f) => [f.id, { failures: 0 }]));
const tracker = new TrainTracker();
const listeners = new Set<(s: Snapshot) => void>();
let systems: SystemInfo[] = [];
let snapshot: Snapshot = { generatedAt: 0, trains: new Map(), health: [] };
let started: Promise<void> | undefined;

async function loadSystem(config: (typeof SYSTEMS)[number]): Promise<SystemInfo> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${config.id}.json`);
  if (!res.ok) throw new Error(`${config.id} timetable: HTTP ${res.status}`);
  const net = new Network((await res.json()) as NetworkData);
  const trackRes = await fetch(`${import.meta.env.BASE_URL}data/${config.id}-tracks.json`);
  if (!trackRes.ok) throw new Error(`${config.id} tracks: HTTP ${trackRes.status}`);
  const tracks = (await trackRes.json()) as SystemTracks;
  return { net, tracks, match: matcherFor(net, config.nyct), displayName: config.displayName, attribution: config.attribution };
}

function health(now: number): FeedHealth[] {
  return FEEDS.map((f) => {
    const s = state.get(f.id)!;
    const ageSeconds = s.feed ? Math.max(0, Math.round((now - s.feed.timestamp) / 1000)) : undefined;
    const status = ageSeconds === undefined ? (s.failures ? 'DOWN' : 'DEGRADED')
      : ageSeconds > STALE_AFTER_SEC ? 'STALE' : s.failures ? 'DEGRADED' : 'UP';
    return {
      feedId: f.id, system: f.system, status, ageSeconds, consecutiveFailures: s.failures, lastError: s.error,
      lastSuccessAt: s.lastSuccess ? new Date(s.lastSuccess).toISOString() : undefined,
      dataTimestamp: s.feed ? new Date(s.feed.timestamp).toISOString() : undefined, replay: false,
    };
  });
}

export function loadedFeeds(): LoadedFeed[] {
  return FEEDS.flatMap((f) => {
    const feed = state.get(f.id)!.feed;
    return feed ? [{ feedId: f.id, system: f.system, feed }] : [];
  });
}

function tick() {
  const now = Date.now();
  const report = health(now);
  const trains = new Map<string, TrainState>();
  for (const { feedId, system, feed } of loadedFeeds()) {
    const info = systems.find((s) => s.net.system === system);
    if (!info) continue;
    const stale = report.find((h) => h.feedId === feedId)!.status === 'STALE';
    const computed = computeTrains(info.net, info.match, feedId, feed, now);
    for (const t of tracker.update(feedId, computed, now, stale)) trains.set(t.id, t);
  }
  snapshot = { generatedAt: now, trains, health: report };
  for (const listener of listeners) listener(snapshot);
}

async function poll(f: (typeof FEEDS)[number]) {
  const s = state.get(f.id)!;
  try {
    const res = await fetch(f.url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    s.feed = decodeFeed(new Uint8Array(await res.arrayBuffer()));
    s.lastSuccess = Date.now();
    s.failures = 0;
    s.error = undefined;
  } catch (e) {
    s.failures++;
    s.error = (e as Error).message;
  }
}

async function start() {
  const results = await Promise.allSettled(SYSTEMS.map(loadSystem));
  systems = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  if (systems.length === 0) throw new Error('could not load any timetable');
  await Promise.all(FEEDS.map(async (f) => {
    await poll(f);
    const again = () => setTimeout(() => void poll(f).then(again), f.pollMs);
    again();
  }));
  tick();
  setInterval(tick, TICK_MS);
}

/** Starts on first use and resolves once timetables and a first round of feeds are in. */
export function ready(): Promise<SystemInfo[]> {
  started ??= start().catch((e: unknown) => {
    started = undefined;
    throw e;
  });
  return started.then(() => systems);
}

export const current = () => snapshot;

export function subscribe(listener: (s: Snapshot) => void): () => void {
  listeners.add(listener);
  if (snapshot.generatedAt) listener(snapshot);
  ready().catch((e: unknown) => console.error(e));
  return () => listeners.delete(listener);
}
