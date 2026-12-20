// Host-side route feasibility (M2). Headless and deterministic.
//
// A* over a fine cube-sphere grid (each 33×33 face cell split k×k), with
// passability decided by the authoritative world: for a hull, water of an
// allowed environment, deep enough under the hull's beam, without rapids or
// falls or currents beyond the vessel's limit; for a walker, `blocked`
// (slope, step, wading depth, current, trunks, rocks, logs) between grid
// neighbours. The result is a list of waypoints after string-pulling with
// the same checks.
//
// Never given to an NPC: the waypoints live in the vessel's helm order (or
// an approach walk) on the host, like the existing host-guided journeys.
// NPC policies, memories and observations do not see them.
import { axes, cross, dot, faces, mix, normal, region, type Face, type V } from "../planet/geometry";
import type { ModelWorld } from "../biosphere/authority";
import { walker } from "../biosphere/terrain";
import { requiredDepth, type VesselProfile } from "./catalog";
import { waters } from "./water";

const half = 16.5;
function basis(f: Face) {
  const up = axes[f],
    north: V = Math.abs(up[1]) ? [1, 0, 0] : [0, 1, 0];
  return { up, north, east: cross(up, north) };
}
const bases = Object.fromEntries(faces.map((f) => [f, basis(f)])) as Record<Face, ReturnType<typeof basis>>;

/** Fine grid of `k` nodes per terrain cell side. */
export function grid(k: number) {
  const M = 33 * k;
  const id = (f: number, i: number, j: number) => (f * M + i) * M + j;
  const centre = (n: number): V => {
    const f = Math.floor(n / (M * M)),
      i = Math.floor(n / M) % M,
      j = n % M;
    const b = bases[faces[f]];
    const X = -half + (i + 0.5) / k,
      Y = -half + (j + 0.5) / k;
    return normal(mix(mix(b.up, half, b.east, X), 1, b.north, Y));
  };
  const locate = (v: V) => {
    const f = region(v),
      b = bases[f];
    const u = dot(v, b.up);
    const X = (dot(v, b.east) / u) * half,
      Y = (dot(v, b.north) / u) * half;
    const c = (x: number) => Math.max(0, Math.min(M - 1, Math.floor((x + half) * k)));
    return id(faces.indexOf(f), c(X), c(Y));
  };
  /** The 8 neighbours (across face edges through re-location). */
  const around = (n: number) => {
    const f = Math.floor(n / (M * M)),
      i = Math.floor(n / M) % M,
      j = n % M;
    const b = bases[faces[f]];
    const out: number[] = [];
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      const a = i + di,
        c = j + dj;
      if (a >= 0 && a < M && c >= 0 && c < M) out.push(id(f, a, c));
      else {
        const X = -half + (a + 0.5) / k,
          Y = -half + (c + 0.5) / k;
        const m = locate(normal(mix(mix(b.up, half, b.east, X), 1, b.north, Y)));
        if (m !== n && !out.includes(m)) out.push(m);
      }
    }
    return out;
  };
  return { M, id, centre, locate, around };
}

/** Min-heap of (score, node). */
export class Heap {
  private s: number[] = [];
  private n: number[] = [];
  get size() {
    return this.s.length;
  }
  push(score: number, node: number) {
    const s = this.s,
      n = this.n;
    let i = s.length;
    s.push(score);
    n.push(node);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (s[p] < s[i] || (s[p] === s[i] && n[p] <= n[i])) break;
      [s[p], s[i]] = [s[i], s[p]];
      [n[p], n[i]] = [n[i], n[p]];
      i = p;
    }
  }
  pop() {
    const s = this.s,
      n = this.n;
    const top = n[0];
    const ls = s.pop()!,
      ln = n.pop()!;
    if (s.length) {
      s[0] = ls;
      n[0] = ln;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        const less = (a: number, b: number) => s[a] < s[b] || (s[a] === s[b] && n[a] < n[b]);
        if (l < s.length && less(l, m)) m = l;
        if (r < s.length && less(r, m)) m = r;
        if (m === i) break;
        [s[m], s[i]] = [s[i], s[m]];
        [n[m], n[i]] = [n[i], n[m]];
        i = m;
      }
    }
    return top;
  }
}

export type RouteResult =
  | { ok: true; waypoints: V[]; metres: number; expanded: number }
  | { ok: false; reason: string; expanded: number };

function astar(
  w: ModelWorld,
  k: number,
  from: V,
  to: V,
  passable: (n: number, v: V) => boolean,
  edge: (a: V, b: V) => boolean,
  limit: number,
  maxMetres: number,
): { path: V[] | null; expanded: number; reason: string } {
  const G = grid(k);
  const s = G.locate(from),
    t = G.locate(to);
  const goal = G.centre(t);
  const cost = new Map<number, number>([[s, 0]]);
  const parent = new Map<number, number>();
  const ok = new Map<number, boolean>();
  const pass = (n: number) => {
    let x = ok.get(n);
    if (x === undefined) ok.set(n, (x = passable(n, G.centre(n))));
    return x;
  };
  const open = new Heap();
  open.push(w.distance(G.centre(s), goal), s);
  let expanded = 0;
  while (open.size) {
    const n = open.pop();
    if (n === t) {
      const path: V[] = [];
      for (let c: number | undefined = n; c !== undefined; c = parent.get(c)) path.push(G.centre(c));
      path.reverse();
      return { path, expanded, reason: "" };
    }
    if (++expanded > limit) return { path: null, expanded, reason: "search limit" };
    const base = cost.get(n)!;
    // Edges leave the start from the true start point (the path's first
    // leg is from there, not from the start cell's centre).
    const here = n === s ? from : G.centre(n);
    for (const m of G.around(n)) {
      if (!pass(m) && m !== t) continue;
      const there = G.centre(m);
      const c = base + w.distance(here, there);
      if (c > maxMetres) continue;
      if (c >= (cost.get(m) ?? Infinity)) continue;
      if (!edge(here, there)) continue;
      cost.set(m, c);
      parent.set(m, n);
      open.push(c + w.distance(there, goal), m);
    }
  }
  return { path: null, expanded, reason: "no route" };
}

/**
 * String-pull: from each kept waypoint, the farthest node within a window
 * of `window` nodes whose straight run is clear (coarse tries first, then
 * node by node). Grid edges were checked by the search, so a single step
 * is always clear.
 */
function pull(path: V[], clear: (a: V, b: V) => boolean, window = 48) {
  const out: V[] = [path[0]];
  let i = 0;
  while (i < path.length - 1) {
    const end = Math.min(path.length - 1, i + window);
    let j = i + 1;
    for (const k of [end, i + Math.floor((end - i) * 0.75), i + Math.floor((end - i) / 2), i + Math.floor((end - i) / 4)])
      if (k > j && clear(path[i], path[k])) {
        j = k;
        break;
      }
    if (j === i + 1) for (let k = Math.min(end, i + 12); k > i + 1; k--) if (clear(path[i], path[k])) { j = k; break; }
    out.push(path[j]);
    i = j;
  }
  return out;
}
const pathMetres = (w: ModelWorld, p: V[]) => p.slice(1).reduce((s, v, i) => s + w.distance(p[i], v), 0);

/** Points along a straight run every `step` metres (both ends included). */
export function along(w: ModelWorld, a: V, b: V, step: number) {
  const d = w.distance(a, b);
  const n = Math.max(1, Math.ceil(d / step));
  const out: V[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push(normal([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]));
  }
  return out;
}

/** Turning circle (m): a hull can swing through any heading inside it. */
export const turning = (p: VesselProfile) => p.length / 2 + 0.3;
/**
 * Is a hull centred at `v` free to take any heading there: allowed, deep,
 * calm water at the centre and at 8 points of its turning circle (or of
 * `radius`)?
 */
export function hullWater(w: ModelWorld, p: VesselProfile, payloadKg: number, v: V, margin = 0, radius = turning(p)) {
  const W = waters(w);
  const need = requiredDepth(p, payloadKg) + margin;
  const e = normal(cross(v, Math.abs(v[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const n = cross(v, e);
  const ok = (q: V) => {
    const s = W.at(q);
    return !!s.env && p.waters.includes(s.env) && s.depth >= need && s.current <= p.maxCurrent && s.fall < 0.5;
  };
  if (!ok(v)) return false;
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    if (!ok(w.travel({ up: v, forward: normal(mix(e, Math.cos(a), n, Math.sin(a))) }, radius).up)) return false;
  }
  return true;
}

/**
 * Water route for a vessel type at a payload, from `from` to `to`, at most
 * `maxMetres` long. Grid spacing about 1.5 m at R 128 (k = 4) and 3 m at
 * R 512 (k = 8); the clearance margin keeps the planned line 0.2 m deeper
 * than the hull needs.
 */
export function waterRoute(w: ModelWorld, p: VesselProfile, payloadKg: number, from: V, to: V, maxMetres: number): RouteResult {
  const k = w.radius >= 512 ? 8 : 4;
  const spacing = (Math.PI * w.radius) / 2 / 33 / k;
  const ok = (v: V) => hullWater(w, p, payloadKg, v, 0.2);
  const clear = (a: V, b: V) => along(w, a, b, Math.min(1.5, spacing)).every((v) => hullWater(w, p, payloadKg, v, 0.1));
  const r = astar(w, k, from, to, (_n, v) => ok(v), () => true, 400000, maxMetres);
  if (!r.path) return { ok: false, reason: r.reason, expanded: r.expanded };
  const path = [from, ...r.path.slice(1, -1), to];
  const waypoints = pull(path, clear);
  return { ok: true, waypoints, metres: pathMetres(w, waypoints), expanded: r.expanded };
}

/**
 * Walking route for a body (radius, capabilities) on land, validated by
 * `blocked` between grid neighbours and again after string-pulling.
 */
export function walkRoute(
  w: ModelWorld,
  blocked: (a: V, b: V, radius: number, cap: typeof walker) => unknown,
  radius: number,
  cap: typeof walker,
  from: V,
  to: V,
  maxMetres: number,
): RouteResult {
  const k = w.radius >= 512 ? 16 : 6;
  const free = (a: V, b: V) => !blocked(a, b, radius, cap);
  const r = astar(w, k, from, to, () => true, free, 60000, maxMetres * 1.5);
  if (!r.path) return { ok: false, reason: r.reason, expanded: r.expanded };
  const path = [from, ...r.path.slice(1, -1), to];
  if (!free(path[path.length - 2], to)) return { ok: false, reason: "goal not reachable", expanded: r.expanded };
  const waypoints = pull(path, free);
  const metres = pathMetres(w, waypoints);
  if (metres > maxMetres) return { ok: false, reason: "too far", expanded: r.expanded };
  return { ok: true, waypoints, metres, expanded: r.expanded };
}
