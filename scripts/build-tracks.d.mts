import type { NetworkData } from '../src/engine/network';
import type { Ribbon, SystemTracks, Crossing } from '../src/track/types';

export declare const LANE_BLEND_M: number;
export declare function snapShapes(shapes: number[][]): { nodes: { p: [number, number] }[]; paths: number[][] };
export declare function blend(values: number[], cum: number[], window: number): number[];
export declare function findCrossings(ribbons: Ribbon[]): Crossing[];
export declare function buildTracks(
  data: NetworkData,
  stations: Record<string, { structure: string; division: string; complex: string }>,
  overrides?: unknown,
): SystemTracks;
