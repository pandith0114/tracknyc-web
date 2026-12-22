import { useEffect, useState } from 'react';
import { subscribe } from '../engine/runtime';
import type { FeedHealth, TrainState } from './types';

export interface StreamState {
  /** Current trains by id. The map object identity changes on every update. */
  trains: Map<string, TrainState>;
  /** Time the newest positions were computed, as epoch millis. */
  generatedAtMs: number;
  connected: boolean;
  health: FeedHealth[] | null;
  seq: number;
}

const INITIAL: StreamState = { trains: new Map(), generatedAtMs: 0, connected: false, health: null, seq: -1 };

/** Positions recomputed in the page every few seconds. */
export function useTrainStream(enabled = true): StreamState {
  const [state, setState] = useState<StreamState>(INITIAL);
  useEffect(() => {
    if (!enabled) return;
    return subscribe(({ trains, generatedAt, health }) => {
      const connected = health.some((h) => h.status === 'UP' || h.status === 'DEGRADED');
      setState((prev) => ({ trains, generatedAtMs: generatedAt, connected, health, seq: prev.seq + 1 }));
    });
  }, [enabled]);
  return state;
}
