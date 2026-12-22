import type { AccuracyHorizon, AccuracyResponse } from './types';

/** Fewer scored predictions than this is noise, so nothing is claimed. */
export const MIN_SAMPLES = 20;

/**
 * A horizon is shown once it has enough samples AND the server has been watching for twice that
 * long: sooner than that, only trains that arrived far ahead of prediction can have been scored.
 */
export function trustworthy(h: AccuracyHorizon, since: string, nowMs: number): boolean {
  return h.samples >= MIN_SAMPLES && nowMs - Date.parse(since) >= h.minutes * 120_000;
}

/** "45 s", "1 min 20 s". */
export function seconds(s: number): string {
  if (s < 60) return `${s} s`;
  const rest = s % 60;
  return rest ? `${Math.floor(s / 60)} min ${rest} s` : `${s / 60} min`;
}

/** Trustworthy horizons for one route, falling back to the whole system when the route has none. */
export function horizonsFor(
  data: AccuracyResponse | null,
  system: string,
  routeId: string | undefined,
  nowMs = Date.now(),
): { horizons: AccuracyHorizon[]; scope: 'line' | 'system' } {
  const pick = (route: string | null) =>
    data?.rows.find((r) => r.system === system && (r.routeId ?? null) === route)?.horizons.filter((h) => trustworthy(h, data.since, nowMs)) ?? [];
  const line = routeId ? pick(routeId) : [];
  return line.length ? { horizons: line, scope: 'line' } : { horizons: pick(null), scope: 'system' };
}

/** The horizon closest to how far ahead the train's next arrival is. */
export function horizonNear(horizons: AccuracyHorizon[], leadSeconds: number): AccuracyHorizon | undefined {
  return [...horizons].sort((a, b) => Math.abs(a.minutes * 60 - leadSeconds) - Math.abs(b.minutes * 60 - leadSeconds))[0];
}
