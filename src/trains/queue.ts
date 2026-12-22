import { toXY } from './cars';
import { bearingDelta } from './interpolate';

/**
 * Trains in one lane cannot pass through each other, but their estimated positions can coincide
 * (two due at the same platform). This backs the one behind off so they stand nose to tail. It
 * only changes where they are drawn.
 */
export interface Queued {
  id: string;
  position: [number, number];
  bearing: number;
}

/**
 * @param trains   mutated by `back`, which moves a train `metres` back along its track
 * @param length   metres each train takes up
 * @param spacing  metres between lanes: trains further apart sideways are in different lanes
 */
export function queueTrains<T extends Queued>(
  trains: T[],
  length: (t: T) => number,
  spacing: number,
  back: (t: T, metres: number) => void,
): void {
  const moved = new Map<T, number>();
  // A queue of n needs n - 1 passes to settle; more than a few at one spot does not happen.
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    const sorted = [...trains].sort((a, b) => a.position[1] - b.position[1] || a.id.localeCompare(b.id));
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      const [ax, ay] = toXY(...a.position);
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j];
        if (Math.abs(bearingDelta(a.bearing, b.bearing)) > 45) continue;
        const [bx, by] = toXY(...b.position);
        const heading = (a.bearing * Math.PI) / 180;
        const along = (bx - ax) * Math.sin(heading) + (by - ay) * Math.cos(heading);
        const across = (bx - ax) * Math.cos(heading) - (by - ay) * Math.sin(heading);
        if (Math.abs(across) > spacing * 0.6) continue;
        // The leader is the one further along; on a dead tie, the lower id.
        const bLeads = Math.abs(along) < 1 ? b.id.localeCompare(a.id) < 0 : along > 0;
        const [leader, follower] = bLeads ? [b, a] : [a, b];
        const overlap = length(leader) - Math.abs(along);
        if (overlap <= 1 || (moved.get(follower) ?? 0) > 1000) continue;
        back(follower, overlap);
        moved.set(follower, (moved.get(follower) ?? 0) + overlap);
        changed = true;
      }
    }
    if (!changed) return;
  }
}
