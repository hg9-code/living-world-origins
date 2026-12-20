// Hull-aware voyage planning for vessels-2 worlds (Phase 12A.1R.2-OPT.4R.4-M2R).
//
// A pure, deterministic function of a planning request: the same request
// gives the same route on the host thread, in a worker thread or after a
// restart. It reads the authoritative world (relief, water) and never
// writes any state; the host validates the result against the vessel's
// current state before it becomes an order.
//
// Planning uses the hull geometry of the physics (`hullPoints`, the loaded
// draft from `requiredDepth`):
//   1. Grid nodes (A*) must float the hull at ANY heading: the hull lies
//      inside a disc of half its length, so the disc (centre, a ring at the
//      hull's half length plus half the grid spacing and a margin, and a
//      ring at half that) must be allowed, calm water deeper than the
//      loaded draft plus a margin.
//   2. Straight runs after string-pulling are swept with the oriented
//      11-point hull outline (the same points `stepTransport` checks) every
//      0.5 m, also offset sideways by the cross-track tolerance of the helm.
//   3. The whole route is checked again the same way; a failing stretch
//      blocks its grid nodes and the search is repaired (bounded).
//
// Headless (no DOM, WebGL or Three.js). Never given to an NPC policy.
import { cross, mix, normal, tangent, type V } from "../planet/geometry";
import type { ModelWorld, WorldModel } from "../biosphere/authority";
import { requiredDepth, vesselProfile, type VesselProfile, type VesselType } from "./catalog";
import { grid, Heap } from "./route";
import { waters } from "./water";
import { hullAt, hullPoints } from "./vessels";

/** A persistent planning request (vessels-2): everything the route depends on. */
export type PlanRequest = {
  /** `Plan-n`, unique in the world and never reused. */
  id: string;
  vessel: string;
  type: VesselType;
  /** Why: a new voyage or a replan of a stalled one. */
  purpose: "voyage" | "replan";
  /** World identity: seed, radius and the rule ids (generation and geography versions). */
  world: { seed: number; radius: number; model: WorldModel };
  /** Region holding the hull and its authority epoch when the request was made. */
  region: string;
  epoch: number;
  /** Ticks: made, earliest acceptance, give up after. */
  tick: number;
  due: number;
  deadline: number;
  attempt: number;
  /** Hull pose at the request and the point the route starts from (after backing off a berth). */
  from: V;
  forward: V;
  start: V;
  astern: boolean;
  /** Route goal (a berth's approach point or the destination) and, for a berth, the berth itself. */
  goal: V;
  to: V;
  berth: V | null;
  dest: string;
  payloadKg: number;
  /** Loaded draft plus clearance (m) the route was planned for. */
  draft: number;
  energy: number;
  maxMetres: number;
  /**
   * Acceptance schedule version (M2R.1). "work-1": the result is accepted
   * at a tick computed from the search's own deterministic work count
   * (`readyTick`), not when the executor happened to finish. Absent on
   * requests filed before M2R.1 (accepted from `due` on, as in M2R).
   */
  schedule?: "work-1";
};
export type PlanResult = {
  id: string;
  ok: boolean;
  reason: string;
  waypoints: V[];
  metres: number;
  expanded: number;
  repairs: number;
  /** Hull poses checked by the route sweeps. */
  poses: number;
  /** Wall time of the search (ms) in the executor that ran it; not part of the simulation. */
  ms: number;
};

/** Cross-track tolerance (m) the swept hull must also clear (helm overshoot, current set). */
export const crossTrack = (p: VesselProfile) => Math.min(0.8, 0.25 + 0.05 * p.length);
/** Extra depth (m) the planned water must have under the hull outline. */
export const planMargin = 0.15;

/**
 * Does the oriented hull at (up, forward) float: every one of the 11
 * physics outline points in allowed, calm water deeper than `need`?
 * Returns the reason, or "" when it floats.
 */
export function hullFits(w: ModelWorld, p: VesselProfile, need: number, up: V, forward: V) {
  const W = waters(w);
  for (const h of hullPoints(p)) {
    const s = W.at(hullAt(w, up, forward, h));
    if (!s.env) return "shore";
    if (!p.waters.includes(s.env)) return "water " + s.env;
    if (s.depth < need) return "shallow";
    if (s.current > p.maxCurrent || s.fall >= 0.5) return "current";
  }
  return "";
}

/**
 * Grid density per terrain cell side: nodes about a third of the hull
 * length apart, at most 1.6 m (sailboat and boat at R 128: 1.5 m, k = 4;
 * raft at R 512: 1.0 m, k = 25), so a narrow river still has nodes whose
 * disc fits the hull.
 */
const cellMetres = (w: ModelWorld) => (Math.PI * w.radius) / 2 / 33;
const density = (w: ModelWorld, p: VesselProfile) => Math.max(1, Math.ceil(cellMetres(w) / Math.min(1.6, p.length / 3)));
const spacingOf = (w: ModelWorld, p: VesselProfile) => cellMetres(w) / density(w, p);

/** Points every `step` metres on a straight run (both ends). */
function run(w: ModelWorld, a: V, b: V, step: number) {
  const d = w.distance(a, b);
  const n = Math.max(1, Math.ceil(d / step));
  const out: V[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push(normal([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]));
  }
  return out;
}

/**
 * Sweep the oriented hull along a straight run (every 0.5 m, on the line
 * and `side` metres to either side). The first failing pose, or null.
 */
export function sweep(w: ModelWorld, p: VesselProfile, need: number, a: V, b: V, side: number, count?: { poses: number }) {
  const it = sweepSteps(w, p, need, a, b, side, count);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}
/** `sweep`, yielding every 8 points along the run. */
function* sweepSteps(w: ModelWorld, p: VesselProfile, need: number, a: V, b: V, side: number, count?: { poses: number }): Generator<void, { at: V; why: string } | null> {
  if (w.distance(a, b) < 1e-6) return null;
  let i = 0;
  for (const q of run(w, a, b, 0.5)) {
    if (++i % 8 === 0) yield;
    const heading = w.distance(q, b) < 1e-6 ? tangent(q, mix(q, 2, a, -1)) : tangent(q, b);
    const right = normal(cross(heading, q));
    for (const off of side > 0 ? [0, side, -side] : [0]) {
      const c = off ? w.travel({ up: q, forward: off > 0 ? right : [-right[0], -right[1], -right[2]] }, Math.abs(off)).up : q;
      if (count) count.poses++;
      const why = hullFits(w, p, need, c, tangent(c, heading));
      if (why) return { at: c, why };
    }
  }
  return null;
}

/** Can the hull swing from heading `from` to `to` at `at` (checked every 15°)? */
function swing(w: ModelWorld, p: VesselProfile, need: number, at: V, from: V, to: V, count?: { poses: number }) {
  const a = tangent(at, from),
    b = tangent(at, to);
  const angle = Math.atan2(dotV(cross(at, a), b), dotV(a, b));
  const n = Math.ceil(Math.abs(angle) / (Math.PI / 12));
  for (let i = 1; i < n; i++) {
    const t = (angle * i) / n;
    const h = normal(mix(a, Math.cos(t), cross(at, a), Math.sin(t)));
    if (count) count.poses++;
    const why = hullFits(w, p, need, at, h);
    if (why) return { at, why };
  }
  return null;
}
const dotV = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Check a whole route as the physics will see it: every straight run swept
 * with the oriented hull (with cross-track offsets except on the first
 * and last runs, which start or end alongside a berth), every corner swung.
 */
export function checkRoute(w: ModelWorld, type: VesselType, payloadKg: number, route: V[], count?: { poses: number }) {
  const it = checkSteps(w, type, payloadKg, route, count);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}
/** `checkRoute` one run at a time (yields after each run). */
function* checkSteps(w: ModelWorld, type: VesselType, payloadKg: number, route: V[], count?: { poses: number }): Generator<void, { index: number; at: V; why: string } | null> {
  const p = vesselProfile(type);
  const need = requiredDepth(p, payloadKg) + planMargin;
  // Alongside a berth the outline only needs the plain loaded draft (the
  // berth was surveyed with it) and no sideways slack.
  const bare = requiredDepth(p, payloadKg);
  const side = crossTrack(p);
  for (let i = 0; i + 1 < route.length; i++) {
    const edge = i === 0 || i === route.length - 2;
    const bad = yield* sweepSteps(w, p, edge ? bare : need, route[i], route[i + 1], edge ? 0 : side, count);
    if (bad) return { index: i, ...bad };
    if (i > 0) {
      const turn = swing(w, p, need, route[i], tangent(route[i], mix(route[i], 2, route[i - 1], -1)), tangent(route[i], route[i + 1]), count);
      if (turn) return { index: i, ...turn };
    }
  }
  return null;
}

/** Disc test of a grid node: the hull floats there at any heading. */
function discFloats(w: ModelWorld, p: VesselProfile, need: number, v: V, radius: number) {
  const W = waters(w);
  const ok = (q: V) => {
    const s = W.at(q);
    return !!s.env && p.waters.includes(s.env) && s.depth >= need && s.current <= p.maxCurrent && s.fall < 0.5;
  };
  if (!ok(v)) return false;
  const e = normal(cross(v, Math.abs(v[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const n = cross(v, e);
  if (radius <= 0) return true;
  for (const [r, k] of [
    [radius, 16],
    [radius / 2, 8],
  ] as const)
    for (let i = 0; i < k; i++) {
      const a = (i * 2 * Math.PI) / k;
      if (!ok(w.travel({ up: v, forward: normal(mix(e, Math.cos(a), n, Math.sin(a))) }, r).up)) return false;
    }
  return true;
}

/**
 * Heuristic weight: a weighted A* (bounded suboptimal: at most 30 % longer
 * than the shortest grid route; string-pulling then straightens it).
 */
export const greed = 1.3;

/**
 * Incremental planner: a generator that yields after every bounded piece of
 * work (16 node expansions, one swept run). `step(ms)` runs it for about
 * `ms` milliseconds and returns the result once done (null while working).
 * Pure: the route does not depend on how the work is sliced.
 */
export function planner(w: ModelWorld, req: PlanRequest, limit = 600000) {
  const p = vesselProfile(req.type);
  const need = requiredDepth(p, req.payloadKg) + planMargin;
  const bare = requiredDepth(p, req.payloadKg);
  const G = grid(density(w, p));
  const spacing = spacingOf(w, p);
  const radius = p.length / 2 + spacing / 2 + 0.1;
  const count = { poses: 0 };
  const blocked = new Set<number>();
  const memo = new Map<number, boolean>();
  // A replan starts where a stalled hull lies, often close to a bank:
  // within a hull length of it the grid only needs water under the centre
  // (the runs from there are swept with the real hull like any other).
  const near = req.purpose === "replan" ? p.length : 0;
  const pass = (n: number) => {
    if (blocked.has(n)) return false;
    let x = memo.get(n);
    if (x === undefined) {
      const c = G.centre(n);
      x = near && w.distance(c, req.start) < near ? discFloats(w, p, requiredDepth(p, req.payloadKg), c, 0) : discFloats(w, p, need, c, radius);
      memo.set(n, x);
    }
    return x;
  };
  const s = G.locate(req.start),
    t = G.locate(req.goal);
  let expanded = 0,
    repairs = 0,
    ms = 0;
  const done = (ok: boolean, reason: string, waypoints: V[] = [], metres = 0): PlanResult => ({
    id: req.id,
    ok,
    reason,
    waypoints,
    metres: Math.round(metres * 1e4) / 1e4,
    expanded,
    repairs,
    poses: count.poses,
    ms: Math.round(ms * 10) / 10,
  });

  /** Weighted A* over the disc-tested grid; the node path or the reason. */
  function* search(): Generator<void, number[] | string> {
    const cost = new Map<number, number>([[s, 0]]);
    const parent = new Map<number, number>();
    const closed = new Set<number>();
    const open = new Heap();
    open.push(w.distance(G.centre(s), G.centre(t)), s);
    while (open.size) {
      const n = open.pop();
      // Weighted A* without reopening: a node is expanded once.
      if (closed.has(n)) continue;
      closed.add(n);
      if (n === t) {
        const nodes: number[] = [];
        for (let c: number | undefined = n; c !== undefined; c = parent.get(c)) nodes.push(c);
        return nodes.reverse();
      }
      if (++expanded > limit) return "search limit";
      if (expanded % 16 === 0) yield;
      const base = cost.get(n)!;
      const here = n === s ? req.start : G.centre(n);
      for (const m of G.around(n)) {
        if (m !== t && !pass(m)) continue;
        const there = G.centre(m);
        const c = base + w.distance(here, there);
        if (c > req.maxMetres) continue;
        if (closed.has(m) || c >= (cost.get(m) ?? Infinity)) continue;
        cost.set(m, c);
        parent.set(m, n);
        open.push(c + greed * w.distance(there, G.centre(t)), m);
      }
    }
    return `no ${p.waters.join("/")} route for the ${p.length} m hull at ${bare.toFixed(2)} m draft within ${Math.round(req.maxMetres)} m`;
  }

  /** String-pull with the swept oriented hull (window of 48 nodes, coarse first). */
  function* pull(path: V[]): Generator<void, V[]> {
    const out: V[] = [path[0]];
    let i = 0;
    while (i < path.length - 1) {
      const end = Math.min(path.length - 1, i + 48);
      let j = i + 1;
      for (const k of [end, i + Math.floor((end - i) * 0.75), i + Math.floor((end - i) / 2), i + Math.floor((end - i) / 4), i + 3, i + 2]) {
        if (k <= j || k > end) continue;
        const edge = i === 0 || k === path.length - 1;
        const bad = yield* sweepSteps(w, p, edge ? bare : need, path[i], path[k], edge ? 0 : crossTrack(p), count);
        if (!bad) {
          j = k;
          break;
        }
      }
      out.push(path[j]);
      i = j;
    }
    return out;
  }

  function* work(): Generator<void, PlanResult> {
    for (;;) {
      const nodes = yield* search();
      if (typeof nodes === "string") return done(false, nodes);
      // The route: the true start, the grid nodes, the true goal.
      const path = [req.start, ...nodes.slice(1, -1).map((n) => G.centre(n)), req.goal];
      const route = yield* pull(path);
      if (req.astern) route.unshift(req.from);
      if (req.berth) route.push(req.to);
      const bad = yield* checkSteps(w, req.type, req.payloadKg, req.astern ? route.slice(1) : route, count);
      if (!bad) {
        let metres = 0;
        for (let i = 1; i < route.length; i++) metres += w.distance(route[i - 1], route[i]);
        if (metres > req.maxMetres) return done(false, `range: ${Math.round(metres)} m route exceeds ${Math.round(req.maxMetres)} m`);
        return done(true, "", route, metres);
      }
      // Repair: block the grid nodes around the failing pose and search again.
      if (++repairs > 6) return done(false, `no hull-clear route (${bad.why} near waypoint ${bad.index})`);
      const c = G.locate(bad.at);
      for (const m of [c, ...G.around(c)]) if (m !== s && m !== t) blocked.add(m);
    }
  }

  const gen = work();
  let result: PlanResult | null = null;
  return {
    request: req,
    /** Work for about `budgetMs` ms (at least one piece); the result once done. */
    step(budgetMs: number): PlanResult | null {
      if (result) return result;
      const t0 = performance.now();
      for (;;) {
        const r = gen.next();
        const now = performance.now();
        if (r.done) {
          ms += now - t0;
          result = { ...r.value, ms: Math.round(ms * 10) / 10 };
          return result;
        }
        if (now - t0 >= budgetMs) {
          ms += now - t0;
          return null;
        }
      }
    },
  };
}

/** Run a whole request at once (worker threads, tests). */
export function planVoyage(w: ModelWorld, req: PlanRequest, limit?: number): PlanResult {
  const job = planner(w, req, limit);
  for (;;) {
    const r = job.step(Infinity);
    if (r) return r;
  }
}

/**
 * Stable digest of a route (M2R.1): FNV-1a (32-bit) over the outcome and
 * every waypoint at 1e-9 resolution. Plain arithmetic, no Web Crypto, so
 * the host, Node workers and browser workers compute the same value. It
 * identifies a route for replay and cross-executor checks; it is not a
 * security hash.
 */
export function routeDigest(r: Pick<PlanResult, "ok" | "reason" | "waypoints" | "metres">) {
  const text = (r.ok ? "ok" : "no:" + r.reason) + "|" + r.metres.toFixed(6) + "|" + r.waypoints.map((v) => v.map((x) => x.toFixed(9)).join(",")).join(";");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Work units of a finished search (deterministic per request): node
 * expansions weigh twice a swept hull pose (each expansion tests a hull
 * disc). Measured on the M2R scenario searches (i7-8650U, Node 24, warm):
 * 2.7–3.1 units/ms; cold worker caches about 2.2 units/ms.
 */
export const searchWork = (r: Pick<PlanResult, "expanded" | "poses">) => 2 * r.expanded + r.poses;
/**
 * Virtual planner budget of the "work-1" schedule: work units credited per
 * tick. 200 units/tick leaves a 2.7× margin over a cold worker at the
 * default 250 ms tick on the measured machine; a slower executor (or a
 * shorter tick) can miss it, and the acceptance is then late and logged.
 */
export const workPerTick = 200;
/** First tick a "work-1" result may be accepted at (never before `due`). */
export const readyTick = (q: Pick<PlanRequest, "tick" | "due">, r: Pick<PlanResult, "expanded" | "poses">) => Math.max(q.due, q.tick + Math.ceil(searchWork(r) / workPerTick));
