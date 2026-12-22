// Turns the timetable's route shapes (centrelines, one per route and direction) into track data:
// shapes that share track are snapped onto one centreline, each gets a lane (right-hand running,
// express inside, local outside) and a height per vertex, and the shared track is cut into
// ribbons for drawing. Pure functions; build-data.mjs writes the result next to the timetable.

const M_PER_DEG_LAT = 110_540;
const M_PER_DEG_LON = 111_320 * Math.cos((40.73 * Math.PI) / 180);
const toXY = (lat, lon) => [lon * M_PER_DEG_LON, lat * M_PER_DEG_LAT];
const toLon = (x) => Math.round((x / M_PER_DEG_LON) * 1e6) / 1e6;
const toLat = (y) => Math.round((y / M_PER_DEG_LAT) * 1e6) / 1e6;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export const SAMPLE_M = 10;
/** Shapes closer than this and nearly parallel are the same piece of track. */
const SHARE_M = 20;
const PARALLEL_COS = 0.94;
/** A stop this close to a sample is at it. */
const AT_STOP_M = 150;
/** Lane changes and height ramps are spread over these distances. */
export const LANE_BLEND_M = 80;
export const RAMP_M = 200;
export const LOCAL_LANE = 1.5;
export const EXPRESS_LANE = 0.5;

/** Display heights (metres) of each structure type. */
export const LIFT = { subway: 0, 'open cut': 0, 'at grade': 0, embankment: 3, elevated: 7.5, viaduct: 7.5 };
/** Drawing order. Tunnels are ordered by the age of the line: later ones were dug underneath. */
const TUNNEL_LEVEL = { IRT: -1, BMT: -2, IND: -3 };
const SURFACE_LEVEL = 0;
const ELEVATED_LEVEL = 1;
const BRIDGE_LEVEL = 2;

/** Points every `step` metres along a [lat, lon, lat, lon, …] shape, ends included. */
export function resample(flat, step = SAMPLE_M) {
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push(toXY(flat[i], flat[i + 1]));
  const out = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    for (let d = step - carry; d <= len; d += step) out.push([ax + ((bx - ax) * d) / len, ay + ((by - ay) * d) / len]);
    carry = (carry + len) % step;
  }
  if (dist(out[out.length - 1], pts[pts.length - 1]) > 1) out.push(pts[pts.length - 1]);
  return out;
}

const heading = (pts, i) => {
  const a = pts[Math.max(0, i - 2)];
  const b = pts[Math.min(pts.length - 1, i + 2)];
  const len = dist(a, b) || 1;
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
};

/**
 * Snaps every shape onto shared nodes: the first shape along a piece of track lays the nodes and
 * later ones reuse them. Returns the node list and, per shape, the node ids it passes.
 */
export function snapShapes(shapes, groups = []) {
  const nodes = [];
  const grid = new Map();
  const cell = (x, y) => `${Math.floor(x / SHARE_M)},${Math.floor(y / SHARE_M)}`;
  // `prefer`: the node just used. Staying on its stretch of track, going on the same way, wins over
  // a slightly nearer neighbour; hopping between two stretches would zigzag.
  const nearest = (p, h, prefer, way, group) => {
    let best;
    let bestD = SHARE_M;
    const cx = Math.floor(p[0] / SHARE_M);
    const cy = Math.floor(p[1] / SHARE_M);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const n of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          const same = prefer && n.chain === prefer.chain && Math.abs(n.index - prefer.index) <= 4;
          if (n.group !== group) continue;
          const d = dist(p, n.p) - (same ? SHARE_M / 2 : 0);
          if (d < bestD && dist(p, n.p) < SHARE_M && Math.abs(h[0] * n.h[0] + h[1] * n.h[1]) > PARALLEL_COS) {
            bestD = d;
            best = n;
          }
        }
      }
    }
    // Never step back along the stretch being followed: stay where we are instead.
    if (best && prefer && best.chain === prefer.chain && Math.abs(best.index - prefer.index) <= 4
      && (best.index - prefer.index) * way < 0) return prefer;
    return best;
  };

  let chain = 0;
  const chains = [];
  const paths = shapes.map((flat, shape) => {
    const group = groups[shape];
    const pts = resample(flat);
    const fresh = [];
    const path = [];
    let own = null;
    let way = 0;
    pts.forEach((p, i) => {
      const h = heading(pts, i);
      let n = nearest(p, h, path.length ? nodes[path[path.length - 1]] : null, way, group);
      if (n) own = null;
      else {
        if (own === null) {
          own = chain++;
          chains[own] = [];
        }
        n = { id: nodes.length, p, h, group, chain: own, index: chains[own].length };
        nodes.push(n);
        chains[own].push(n.id);
        fresh.push(n);
      }
      const last = path.length ? nodes[path[path.length - 1]] : null;
      if (last === n) return;
      if (last && last.chain !== n.chain) way = 0;
      // Fill in nodes skipped on the same stretch, so shared track is made of the same edges.
      if (last && last.chain === n.chain && Math.abs(n.index - last.index) <= 4) {
        const dir = Math.sign(n.index - last.index);
        way = dir;
        for (let k = last.index + dir; k !== n.index; k += dir) path.push(chains[n.chain][k]);
      }
      if (path.length > 1 && path[path.length - 2] === n.id) path.pop();
      else path.push(n.id);
    });
    // A centreline of one or two points is noise from sampling, not a piece of track.
    const noise = new Set(fresh.filter((n) => chains[n.chain].length < 3).map((n) => n.id));
    for (let i = path.length - 2; i > 0; i--) if (noise.has(path[i])) path.splice(i, 1);
    for (let i = fresh.length - 1; i >= 0; i--) if (noise.has(fresh[i].id) && !path.includes(fresh[i].id)) fresh.splice(i, 1);
    // What zigzags remain are sideways steps between stretches: drop any point where the path doubles back.
    for (let i = 1; i + 1 < path.length;) {
      const [a, b, c] = [nodes[path[i - 1]].p, nodes[path[i]].p, nodes[path[i + 1]].p];
      const cos = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (dist(a, b) * dist(b, c) || 1);
      if (cos < 0.5) {
        path.splice(i, 1);
        i = Math.max(1, i - 1);
      } else i++;
    }
    // Dropping points leaves shortcuts; put back the track's own nodes so shared edges stay identical.
    const whole = path.slice(0, 1);
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [nodes[path[i - 1]], nodes[path[i]]];
      const gap = b.index - a.index;
      if (a.chain === b.chain && Math.abs(gap) <= 6) {
        for (let k = 1; k < Math.abs(gap); k++) whole.push(chains[a.chain][a.index + k * Math.sign(gap)]);
      }
      whole.push(b.id);
    }
    // Added after the shape is done, so a shape never snaps onto itself (loops, terminals).
    for (const n of fresh) {
      const k = cell(n.p[0], n.p[1]);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(n);
    }
    return whole;
  });
  return { nodes, paths, chains };
}

/** Index of the path node nearest to `p`, or -1 when the path does not come near. */
function locate(nodes, path, p) {
  let best = -1;
  let bestD = AT_STOP_M;
  for (let i = 0; i < path.length; i++) {
    const d = dist(nodes[path[i]].p, p);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Moving average over `window` metres of a value per vertex; `cum` is the distance to each. */
export function blend(values, cum, window) {
  const sum = [0];
  const weight = (i) => ((cum[Math.min(cum.length - 1, i + 1)] - cum[Math.max(0, i - 1)]) / 2) || 1e-6;
  const total = [0];
  for (let i = 0; i < values.length; i++) {
    sum.push(sum[i] + values[i] * weight(i));
    total.push(total[i] + weight(i));
  }
  let lo = 0;
  let hi = 0;
  return values.map((v, i) => {
    while (cum[i] - cum[lo] > window / 2) lo++;
    while (hi + 1 < values.length && cum[hi + 1] - cum[i] <= window / 2) hi++;
    const w = total[hi + 1] - total[lo];
    return w > 0 ? (sum[hi + 1] - sum[lo]) / w : v;
  });
}

/** Douglas–Peucker: the indices to keep so no dropped point is more than `tol` from the line. */
function simplify(points, tol) {
  const keep = new Set([0, points.length - 1]);
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = tol;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const [ax, ay, ...ar] = points[a];
      const [bx, by, ...br] = points[b];
      const [px, py, ...pr] = points[i];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      let d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
      // Extra values (lane, height) must survive too.
      pr.forEach((v, k) => { d = Math.max(d, Math.abs(v - (ar[k] + (br[k] - ar[k]) * t)) * 10); });
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at >= 0) {
      keep.add(at);
      stack.push([a, at], [at, b]);
    }
  }
  return [...keep].sort((x, y) => x - y);
}

/** How far along a bridge (0..1) a point is, or null if it is not on it. */
function onBridge(bridge, p) {
  const a = toXY(...bridge.from);
  const b = toXY(...bridge.to);
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  if (t < 0 || t > 1) return null;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) <= bridge.halfWidth ? t : null;
}

/** Deck height along a bridge: ramps up from each end to a level middle. */
const deck = (bridge, t) => bridge.height * Math.min(1, Math.min(t, 1 - t) / 0.3);

/** Fills gaps of up to `max` entries between two true ones. */
function close(flags, max) {
  let last = -Infinity;
  flags.forEach((on, i) => {
    if (!on) return;
    if (i - last - 1 <= max) flags.fill(true, last + 1, i);
    last = i;
  });
  return flags;
}

/**
 * The track to draw: each canonical centreline cut where its routes, width or level change, plus
 * short connectors where routes move from one centreline to another.
 */
function buildRibbons(nodes, chains, shapes, { expressNodes, z, level, why, routeOrder, routeColor }) {
  const routesAt = new Map();
  const links = new Map();
  for (const s of shapes) {
    s.path.forEach((n, i) => {
      if (!routesAt.has(n)) routesAt.set(n, new Set());
      routesAt.get(n).add(s.routeId);
      if (i === 0) return;
      const [a, b] = [nodes[s.path[i - 1]], nodes[n]];
      if (a.chain === b.chain || dist(a.p, b.p) > 3 * SHARE_M) return;
      const key = a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`;
      if (!links.has(key)) links.set(key, { a: a.id, b: b.id, routes: new Set() });
      links.get(key).routes.add(s.routeId);
    });
  }
  const describe = (list, express, lvl) => {
    const routes = [...list].sort((a, b) => routeOrder.get(a) - routeOrder.get(b));
    const routeColors = routes.map((r) => routeColor.get(r));
    return { routes, routeColors, colors: [...new Set(routeColors)].slice(0, 4), tracks: express ? 4 : 2, level: lvl };
  };
  const ribbons = [];
  const emit = (ids, attrs) => {
    const pts = ids.map((n) => [...nodes[n].p, z.get(n)]);
    const path = simplify(pts, 2).flatMap((i) => [toLon(pts[i][0]), toLat(pts[i][1]), Math.round(pts[i][2] * 10) / 10]);
    ribbons.push({ ...attrs, path, why: why.get(ids[ids.length >> 1]) });
  };

  for (const chain of chains) {
    // A route that leaves a centreline for a few nodes and returns has not really left it.
    const passing = new Set(chain.flatMap((n) => [...(routesAt.get(n) ?? [])]));
    const on = new Map([...passing].map((r) => [r, close(chain.map((n) => !!routesAt.get(n)?.has(r)), 15)]));
    const express = close(chain.map((n) => expressNodes.has(n)), 40);
    const keys = chain.map((n, i) => JSON.stringify(describe(
      [...passing].filter((r) => on.get(r)[i]), express[i], level.get(n))));
    // Runs too short to see take on their neighbour's look.
    for (let i = 0, start = 0; i <= keys.length; i++) {
      if (i < keys.length && keys[i] === keys[start]) continue;
      if (i - start < 8 && (start > 0 || i < keys.length)) keys.fill(start > 0 ? keys[start - 1] : keys[i], start, i);
      start = i;
    }
    for (let i = 1, start = 0; i <= chain.length; i++) {
      if (i < chain.length && keys[i] === keys[start]) continue;
      const attrs = JSON.parse(keys[start]);
      const ids = chain.slice(start, i + 1);
      if (attrs.routes.length && ids.length > 1) emit(ids, attrs);
      start = i;
    }
  }
  for (const { a, b, routes } of links.values()) {
    emit([a, b], describe(routes, expressNodes.has(a) && expressNodes.has(b), Math.max(level.get(a), level.get(b))));
  }
  return ribbons;
}

/**
 * @param data      the packed timetable (stops, routes, shapes, patterns, trips)
 * @param stations  station id → { structure, division, complex }; empty for railroads
 * @param overrides hand-edited facts: bridges, crossing order, routes that are never express
 */
export function buildTracks(data, stations, overrides = {}) {
  const stopById = new Map(data.stops.map((s) => [s[0], s]));
  const parentOf = (id) => stopById.get(id)?.[5] || id;
  const routeColor = new Map(data.routes.map((r) => [r[0], r[3]]));
  const routeOrder = new Map(data.routes.map((r, i) => [r[0], i]));
  const bridges = overrides.bridges ?? [];
  const neverExpress = new Set(overrides.neverExpress ?? []);

  // One entry per shape: its route and the stations its most common trip calls at.
  const uses = new Map();
  for (const [, routeId, , , , shapeId, pattern] of data.trips) {
    if (!data.shapes[shapeId]) continue;
    let u = uses.get(shapeId);
    if (!u) uses.set(shapeId, (u = { routeId, patterns: new Map() }));
    u.patterns.set(pattern, (u.patterns.get(pattern) ?? 0) + 1);
  }
  const shapes = [...uses].map(([shapeId, u]) => {
    const pattern = [...u.patterns].sort((a, b) => b[1] - a[1])[0][0];
    return { shapeId, routeId: u.routeId, stops: [...new Set(data.patterns[pattern][0].map(parentOf))] };
  }).sort((a, b) => routeOrder.get(a.routeId) - routeOrder.get(b.routeId)
    || data.shapes[b.shapeId].length - data.shapes[a.shapeId].length || a.shapeId.localeCompare(b.shapeId));

  // The numbered lines' tunnels are narrower than the lettered lines': they never share track.
  const family = (s) => (/^(\d|GS)/.test(s.routeId) ? 'A' : 'B');
  const { nodes, paths, chains } = snapShapes(shapes.map((s) => data.shapes[s.shapeId]), shapes.map(family));

  // Where each shape stops, and which stations are served at each node.
  const served = new Map();
  shapes.forEach((s, k) => {
    s.path = paths[k];
    s.at = s.stops.flatMap((id) => {
      const stop = stopById.get(id);
      const i = stop ? locate(nodes, s.path, toXY(stop[2], stop[3])) : -1;
      return i < 0 ? [] : [{ id, i }];
    }).sort((a, b) => a.i - b.i);
    for (const { id, i } of s.at) {
      const n = s.path[i];
      if (!served.has(n)) served.set(n, new Set());
      served.get(n).add(id);
    }
  });

  // Express: between two of its stops it passes a station that other trains call at.
  const expressNodes = new Set();
  for (const s of shapes) {
    s.express = new Array(s.path.length).fill(false);
    if (neverExpress.has(s.routeId)) continue;
    const own = s.stops.map((id) => stopById.get(id)).filter(Boolean).map((st) => toXY(st[2], st[3]));
    for (let k = 1; k < s.at.length; k++) {
      const [a, b] = [s.at[k - 1].i, s.at[k].i];
      let passes = false;
      for (let i = a + 1; i < b && !passes; i++) {
        for (const id of served.get(s.path[i]) ?? []) {
          const stop = stopById.get(id);
          const p = toXY(stop[2], stop[3]);
          if (own.every((o) => dist(o, p) > 250)) passes = true;
        }
      }
      if (!passes) continue;
      for (let i = a; i <= b; i++) {
        s.express[i] = true;
        expressNodes.add(s.path[i]);
      }
    }
  }

  // Height and drawing level of each node: from the structure of the stations either side,
  // then bridges, then hand-written crossing order.
  const z = new Map();
  const level = new Map();
  const why = new Map();
  for (const s of shapes) {
    const info = (k) => stations[s.at[k]?.id] ?? { structure: 'at grade' };
    let k = 0;
    s.path.forEach((n, i) => {
      if (z.has(n)) return;
      while (k + 1 < s.at.length && s.at[k + 1].i <= i) k++;
      const next = Math.min(s.at.length - 1, k + 1);
      const mid = s.at.length ? (s.at[k].i + s.at[next].i) / 2 : 0;
      const at = info(i > mid ? next : k);
      const structure = at.structure;
      const lift = LIFT[structure] ?? 0;
      z.set(n, lift);
      if (structure === 'subway') {
        level.set(n, TUNNEL_LEVEL[at.division] ?? -1);
        why.set(n, `tunnel, estimated from the ${at.division} being built in that order`);
      } else {
        level.set(n, lift > 3 ? ELEVATED_LEVEL : SURFACE_LEVEL);
        why.set(n, `${structure}, from the MTA station list`);
      }
    });
  }
  for (const node of nodes) {
    for (const bridge of bridges) {
      const t = onBridge(bridge, node.p);
      if (t === null || !bridge.routes.some((r) => shapes.some((s) => s.routeId === r))) continue;
      z.set(node.id, Math.max(deck(bridge, t), z.get(node.id) ?? 0));
      level.set(node.id, BRIDGE_LEVEL);
      why.set(node.id, bridge.name);
    }
  }

  for (const c of overrides.crossings ?? []) {
    const p = toXY(...c.at);
    for (const n of nodes) {
      if (dist(n.p, p) > 120 || !shapes.some((s) => s.routeId === c.over && s.path.includes(n.id))) continue;
      level.set(n.id, level.get(n.id) + 0.5);
      why.set(n.id, c.note);
    }
  }

  const ribbons = buildRibbons(nodes, chains, shapes, { expressNodes, z, level, why, routeOrder, routeColor });

  const packed = {};
  for (const s of shapes) {
    const pts = s.path.map((n) => nodes[n].p);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
    const lane = blend(s.path.map((n, i) => (!s.express[i] && expressNodes.has(n) ? LOCAL_LANE : EXPRESS_LANE)), cum, LANE_BLEND_M);
    const height = blend(s.path.map((n) => z.get(n)), cum, RAMP_M);
    const full = pts.map((p, i) => [p[0], p[1], lane[i], height[i]]);
    const keep = simplify(full, 2);
    packed[s.shapeId] = {
      route: s.routeId,
      path: keep.flatMap((i) => [toLat(full[i][1]), toLon(full[i][0])]),
      lane: keep.map((i) => Math.round(lane[i] * 100) / 100),
      z: keep.map((i) => Math.round(height[i] * 10) / 10),
      level: keep.map((i) => level.get(s.path[i])),
    };
  }
  return { shapes: packed, ribbons, crossings: findCrossings(ribbons), ...groupStations(data, stations, shapes, z, level, nodes) };
}

/** Where ribbons on different levels cross, and which one is on top. */
export function findCrossings(ribbons) {
  const CELL = 200;
  const grid = new Map();
  const segments = [];
  ribbons.forEach((r, k) => {
    for (let i = 3; i < r.path.length; i += 3) {
      const a = toXY(r.path[i - 2], r.path[i - 3]);
      const b = toXY(r.path[i + 1], r.path[i]);
      const seg = { r, k, a, b };
      const id = segments.push(seg) - 1;
      for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x <= Math.floor(Math.max(a[0], b[0]) / CELL); x++) {
        for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y <= Math.floor(Math.max(a[1], b[1]) / CELL); y++) {
          const key = `${x},${y}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(id);
        }
      }
    }
  });
  const out = [];
  const seen = new Set();
  for (const ids of grid.values()) {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const s = segments[ids[i]];
        const t = segments[ids[j]];
        if (s.r.level === t.r.level || s.r.routes.some((x) => t.r.routes.includes(x))) continue;
        const d1 = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
        const d2 = [t.b[0] - t.a[0], t.b[1] - t.a[1]];
        const den = d1[0] * d2[1] - d1[1] * d2[0];
        if (!den) continue;
        const w = [t.a[0] - s.a[0], t.a[1] - s.a[1]];
        const u = (w[0] * d2[1] - w[1] * d2[0]) / den;
        const v = (w[0] * d1[1] - w[1] * d1[0]) / den;
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        const p = [s.a[0] + d1[0] * u, s.a[1] + d1[1] * u];
        const [over, under] = s.r.level > t.r.level ? [s.r, t.r] : [t.r, s.r];
        const key = `${over.routes}|${under.routes}|${Math.round(p[0] / 100)},${Math.round(p[1] / 100)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ at: [toLon(p[0]), toLat(p[1])], over: over.routes, under: under.routes, overWhy: over.why, underWhy: under.why });
      }
    }
  }
  return out;
}

/** Station complexes (one label each) and one platform per member station. */
function groupStations(data, stations, shapes, z, level, nodes) {
  const stopById = new Map(data.stops.map((s) => [s[0], s]));
  const routeOrder = new Map(data.routes.map((r, i) => [r[0], i]));
  const routesAt = new Map();
  const parentOf = (id) => stopById.get(id)?.[5] || id;
  for (const [, routeId, , , , , pattern] of data.trips) {
    for (const stopId of data.patterns[pattern][0]) {
      const id = parentOf(stopId);
      if (!routesAt.has(id)) routesAt.set(id, new Set());
      routesAt.get(id).add(routeId);
    }
  }

  const platforms = [];
  for (const [id, routes] of routesAt) {
    const stop = stopById.get(id);
    if (!stop) continue;
    const p = toXY(stop[2], stop[3]);
    let h = [0, 1];
    let height = 0;
    let order = -1;
    let tracks = 2;
    let best = AT_STOP_M;
    for (const s of shapes) {
      const i = s.at.find((a) => a.id === id)?.i;
      if (i === undefined) continue;
      const pts = s.path.map((n) => nodes[n].p);
      const d = dist(pts[i], p);
      if (s.express[i]) tracks = 4;
      if (d >= best) continue;
      best = d;
      h = heading(pts, i);
      height = z.get(s.path[i]);
      order = level.get(s.path[i]);
    }
    const bearing = Math.round(((Math.atan2(h[0], h[1]) * 180) / Math.PI + 360) % 180);
    platforms.push({ id, complex: stations[id]?.complex ?? id, at: [stop[3], stop[2]], bearing, z: height, level: order, tracks });
  }

  const members = new Map();
  for (const pl of platforms) {
    if (!members.has(pl.complex)) members.set(pl.complex, []);
    members.get(pl.complex).push(pl);
  }
  const complexes = [...members].map(([id, list]) => {
    const routes = [...new Set(list.flatMap((pl) => [...routesAt.get(pl.id)]))]
      .sort((a, b) => routeOrder.get(a) - routeOrder.get(b))
      // "6X" is the 6 running express: one bullet is enough.
      .filter((r, _, all) => !(r.endsWith('X') && all.includes(r.slice(0, -1))));
    const main = [...list].sort((a, b) => routesAt.get(b.id).size - routesAt.get(a.id).size)[0];
    return {
      id,
      name: stopById.get(main.id)[1],
      at: [1, 0].map((k) => Math.round((list.reduce((t, pl) => t + pl.at[k], 0) / list.length) * 1e6) / 1e6),
      routes,
      stations: list.map((pl) => pl.id),
      main: main.id,
    };
  });
  return { platforms, complexes };
}
