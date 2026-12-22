/** Shape of public/data/<system>-tracks.json, written by scripts/build-tracks.mjs. */
export interface TrackShape {
  route: string;
  /** [lat, lon, lat, lon, …] in the direction of travel. */
  path: number[];
  /** Per vertex: lane, in lane spacings to the right of travel. */
  lane: number[];
  /** Per vertex: display height in metres. */
  z: number[];
  /** Per vertex: drawing level; higher levels cross over lower ones. */
  level: number[];
}

export interface Ribbon {
  routes: string[];
  /** Colour of each of `routes`. */
  routeColors: string[];
  /** The distinct colours to stripe the bed with, at most four. */
  colors: string[];
  tracks: number;
  level: number;
  /** [lon, lat, height, …] */
  path: number[];
  why: string;
}

export interface Complex {
  id: string;
  name: string;
  /** [lat, lon] */
  at: [number, number];
  routes: string[];
  stations: string[];
  /** The member station with the most lines. */
  main: string;
}

export interface Platform {
  id: string;
  complex: string;
  /** [lon, lat] */
  at: [number, number];
  bearing: number;
  z: number;
  level: number;
  tracks: number;
}

export interface Crossing {
  at: [number, number];
  over: string[];
  under: string[];
  overWhy: string;
  underWhy: string;
}

export interface SystemTracks {
  shapes: Record<string, TrackShape>;
  ribbons: Ribbon[];
  crossings: Crossing[];
  platforms: Platform[];
  complexes: Complex[];
}
