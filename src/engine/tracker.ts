import type { TrainState } from '../shared/types';

const FADE_AFTER_MS = 90_000;
const REMOVE_AFTER_MS = 300_000;
const MISSING_GRACE_MS = 60_000;

/** Fades old trains, holds briefly-vanished ones and never moves an estimate backwards. */
export class TrainTracker {
  private readonly byFeed = new Map<string, Map<string, { state: TrainState; seen: number }>>();

  update(feedId: string, computed: TrainState[], now: number, feedStale: boolean): TrainState[] {
    let remembered = this.byFeed.get(feedId);
    if (!remembered) this.byFeed.set(feedId, (remembered = new Map()));
    const age = (t: TrainState) => (t.dataTimestamp ? now - Date.parse(t.dataTimestamp) : 0);
    const out: TrainState[] = [];
    const seen = new Set<string>();
    for (const fresh of computed) {
      seen.add(fresh.id);
      const previous = remembered.get(fresh.id)?.state;
      let train = fresh;
      if (previous && previous.nextStopId === fresh.nextStopId && previous.prevStopId === fresh.prevStopId
        && fresh.positionSource === 'INTERPOLATED' && fresh.progress < previous.progress) {
        const { lat, lon, bearing, speedMps, status, positionSource, progress } = previous;
        train = { ...fresh, lat, lon, bearing, speedMps, status, positionSource, progress };
      }
      if (age(train) > REMOVE_AFTER_MS) {
        remembered.delete(train.id);
        continue;
      }
      const drawn: TrainState = { ...train, freshness: feedStale || age(train) > FADE_AFTER_MS ? 'STALE' : 'LIVE' };
      remembered.set(drawn.id, { state: drawn, seen: now });
      out.push(drawn);
    }
    for (const [id, r] of remembered) {
      if (seen.has(id)) continue;
      if (now - r.seen > MISSING_GRACE_MS || age(r.state) > REMOVE_AFTER_MS) remembered.delete(id);
      else out.push({ ...r.state, freshness: 'MISSING' });
    }
    return out;
  }
}
