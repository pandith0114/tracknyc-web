export type LatLon = [lat: number, lon: number];

const EARTH_RADIUS_M = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function distance(a: LatLon, b: LatLon): number {
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2
    + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a: LatLon, b: LatLon): number {
  const lat1 = rad(a[0]);
  const lat2 = rad(b[0]);
  const dLon = rad(b[1] - a[1]);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export class Polyline {
  readonly points: LatLon[];
  private readonly cum: number[];

  constructor(points: LatLon[]) {
    this.points = points;
    this.cum = [0];
    for (let i = 1; i < points.length; i++) this.cum.push(this.cum[i - 1] + distance(points[i - 1], points[i]));
  }

  get length(): number {
    return this.cum[this.cum.length - 1];
  }

  private edge(target: number): number {
    let lo = 0;
    let hi = this.cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (this.cum[mid] <= target) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  interpolate(fraction: number): LatLon {
    if (this.points.length === 1 || this.length === 0) return this.points[0];
    const target = clamp(fraction, 0, 1) * this.length;
    const i = this.edge(target);
    const len = this.cum[i + 1] - this.cum[i];
    const t = len === 0 ? 0 : (target - this.cum[i]) / len;
    const a = this.points[i];
    const b = this.points[i + 1];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  bearingAt(fraction: number): number {
    if (this.points.length < 2 || this.length === 0) return 0;
    let i = this.edge(clamp(fraction, 0, 1) * this.length);
    while (i < this.points.length - 2 && this.cum[i + 1] === this.cum[i]) i++;
    return bearing(this.points[i], this.points[i + 1]);
  }

  /** Fraction of the line closest to p. */
  locate(p: LatLon): number {
    if (this.points.length === 1 || this.length === 0) return 0;
    const cos = Math.cos(rad(p[0]));
    let best = Infinity;
    let along = 0;
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i];
      const b = this.points[i + 1];
      const dx = (b[1] - a[1]) * cos;
      const dy = b[0] - a[0];
      const px = (p[1] - a[1]) * cos;
      const py = p[0] - a[0];
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : clamp((px * dx + py * dy) / len2, 0, 1);
      const d2 = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d2 < best) {
        best = d2;
        along = this.cum[i] + t * (this.cum[i + 1] - this.cum[i]);
      }
    }
    return along / this.length;
  }

  substring(from: number, to: number): Polyline {
    const d0 = from * this.length;
    const d1 = to * this.length;
    const inner = this.points.filter((_, i) => this.cum[i] > d0 && this.cum[i] < d1);
    return new Polyline([this.interpolate(from), ...inner, this.interpolate(to)]);
  }
}
