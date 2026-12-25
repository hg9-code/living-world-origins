// Drinking water from authoritative terrain water (Phase 12A-S2, survival-1).
//
// A drinking point is derived from the relief-3 water of the world, never
// from the legacy region patch: a dry, standable bank point with fresh
// water (a river or lake surface above sea level, depth > 0, current a
// walker can stand in) within reach. The sea is not fresh water. Points are
// found per terrain cell on a fixed sampling grid and cached (shoreline
// candidates); queries never search the globe.
//
// Reachability uses a bounded local A* over the real walkability rules
// (`authority.blocked`), at most `budget` expanded nodes, with unreachable
// results cached. It is for validation and evidence; nothing in a tick
// runs a global search.
//
// Headless and deterministic.
import { cross, mix, normal, region, tangent, type V } from "../planet/geometry";
import { authority, type ModelWorld } from "../biosphere/authority";
import { locate, point, size, walker } from "../biosphere/terrain";
import { cellHabitats } from "../biosphere/ecosystems";
import { geography } from "../biosphere/geography";
import { HYDRO } from "../biosphere/continents3";

export type DrinkPoint = {
  /** `cell:k`: terrain cell and sample index (stable for a world). */
  id: string;
  cell: number;
  /** Dry standable bank point a body drinks from. */
  bank: V;
  /** The water point within reach of the bank. */
  water: V;
  depth: number;
  current: number;
  /** River or lake water (surface above sea level). */
  fresh: boolean;
};
/** Smallest depth (m) that counts as drinkable surface water. */
export const minDepth = 0.05;
/** Water surface (m) above which water is inland (river or lake), not sea. */
export const inland = 0.05;

const keyOf = (w: ModelWorld) => w.seed + ":" + w.radius + ":" + w.model.geography + ":" + w.model.terrain + ":" + w.model.collision;
const cache = new Map<string, DrinkPoint[]>();
export const cellMetres = (w: ModelWorld) => (Math.PI * w.radius) / 2 / size;

const shore = ["coast", "ocean", "lake", "river", "floodplain"];
/** Can a terrain cell hold a water edge? Fresh water or a shore biome in it or a neighbour. */
export function wetCell(w: ModelWorld, cell: number) {
  const hab = cellHabitats(geography(w.seed, w.model.geography));
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const h = hab[dx || dy ? locate(point(cell, dx, dy)) : cell];
      if (h.freshWater || shore.includes(h.biome)) return true;
    }
  return false;
}
/**
 * Can a terrain cell hold fresh water? A river or lake within two cells
 * (hydrology habitat `freshWater` of the cell or a neighbour; one ring
 * is not enough: meandering channels reach past it).
 */
export function freshCell(w: ModelWorld, cell: number) {
  const hab = cellHabitats(geography(w.seed, w.model.geography));
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) if (hab[dx || dy ? locate(point(cell, dx, dy)) : cell].freshWater) return true;
  return false;
}
/** Is the water at `q` drinkable by a walker (fresh unless `salt` is allowed)? */
export function waterAt(w: ModelWorld, q: V, salt = false) {
  const A = authority(w);
  const s = A.water(q);
  const fresh = s.surface > inland;
  const ok = s.wet && s.depth > minDepth && s.current <= walker.current && (fresh || salt);
  return { ok, fresh, depth: s.depth, current: s.current };
}

/**
 * Shoreline candidates of one terrain cell: grid samples (6 × 6 over the
 * cell) that are dry standable bank points with drinkable water within
 * `reach` m in one of eight directions. Salt shores are kept (gulls drink
 * there) and flagged `fresh: false`.
 */
export function shoreline(w: ModelWorld, cell: number, reach = 1): DrinkPoint[] {
  const k = keyOf(w) + ":" + cell + ":" + reach;
  const hit = cache.get(k);
  if (hit) return hit;
  const A = authority(w);
  const out: DrinkPoint[] = [];
  // Hydrology prefilter (ecosystems habitat of the cell): only cells with a
  // river or lake in or next to them, or a shore biome, can hold a water
  // edge; dry inland cells are not sampled.
  if (!wetCell(w, cell)) {
    cache.set(k, out);
    return out;
  }
  const n = 6;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const bank = point(cell, (i + 0.5) / n - 0.5, (j + 0.5) / n - 0.5);
      if (locate(bank) !== cell) continue;
      // Dry ground first (one relief sample), then a water edge within
      // reach, and only then the full standability check (flora solids).
      if (A.water(bank).wet) continue;
      const f0 = tangent(bank, Math.abs(bank[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
      const side = cross(bank, f0);
      for (let d = 0; d < 8; d++) {
        const a = (d * Math.PI) / 4;
        const f = normal(mix(f0, Math.cos(a), side, Math.sin(a)));
        const water = w.travel({ up: bank, forward: f }, reach).up;
        const q = waterAt(w, water, true);
        if (!q.ok) continue;
        if (A.depth(bank) > 0 || !A.standable(bank, 0.3)) break;
        out.push({ id: cell + ":" + (j * n + i), cell, bank, water, depth: q.depth, current: q.current, fresh: q.fresh });
        break;
      }
    }
  if (cache.size > 8192) cache.clear();
  cache.set(k, out);
  return out;
}

/** Largest distance (m) from a cell's centre to its corners. */
const circum = new Map<string, number>();
export function circumradius(w: ModelWorld, cell: number) {
  const k = w.radius + ":" + cell;
  let r = circum.get(k);
  if (r === undefined) {
    const c = point(cell);
    r = Math.max(...[[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]].map(([dx, dy]) => w.distance(c, point(cell, dx, dy))));
    if (circum.size > 65536) circum.clear();
    circum.set(k, r);
  }
  return r;
}
/** Terrain cells whose area can hold a point within `metres` of `v` (fixed order). */
const around = new Map<string, number[]>();
export function cellsAround(w: ModelWorld, v: V, metres: number) {
  const r = Math.ceil(metres / cellMetres(w)) + 1;
  const centre = locate(v);
  // The cells depend only on the centre cell and the ring count: cached
  // (S2R; the same list in the same order).
  const k = w.radius + ":" + centre + ":" + r;
  const hit = around.get(k);
  if (hit) return hit;
  const seen = new Set<number>();
  const out: number[] = [];
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const n = locate(point(centre, dx, dy));
      if (!seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
    }
  if (around.size > 8192) around.clear();
  around.set(k, out);
  return out;
}

/**
 * Drinking points whose water lies within `metres` of `v` (nearest first,
 * ties by id). Per-world bucket cache: the points within the cell's
 * circumradius plus `metres` of a terrain cell's centre, so a query is a
 * filter of one cached list (deterministic: the result does not depend on
 * the cache state).
 */
const near = new Map<string, DrinkPoint[]>();
export function drinkNear(w: ModelWorld, v: V, metres: number, salt = false): (DrinkPoint & { metres: number })[] {
  const c = locate(v);
  const k = keyOf(w) + ":" + c + ":" + Math.ceil(metres) + (salt ? ":salt" : "");
  let list = near.get(k);
  if (!list) {
    const centre = point(c);
    const r = Math.ceil(metres) + cellMetres(w) * 0.75;
    list = [];
    // Fresh-only queries skip cells with no river or lake within two cells
    // (their banks can only be salt): the same points (checked against the
    // unfiltered query on 2000 land points), without sampling sea shores.
    // Cells that cannot hold a point within `r` are skipped (S2R): every
    // bank lies inside its cell and its water within 1 m of the bank, so a
    // cell whose farthest corner plus 1 m is beyond `r` contributes nothing.
    for (const n of cellsAround(w, centre, r))
      if ((salt || freshCell(w, n)) && w.distance(centre, point(n)) - circumradius(w, n) - 1.05 <= r)
        for (const p of shoreline(w, n)) if (w.distance(centre, p.water) <= r) list.push(p);
    if (near.size > 8192) near.clear();
    near.set(k, list);
  }
  const out: (DrinkPoint & { metres: number })[] = [];
  for (const p of list) {
    if (!salt && !p.fresh) continue;
    const m = w.distance(v, p.water);
    if (m <= metres) out.push({ ...p, metres: m });
  }
  return out.sort((a, b) => a.metres - b.metres || (a.id < b.id ? -1 : 1));
}
/**
 * Fresh water heard from afar (forage-1 hearing): the centres of terrain
 * cells whose hydrology holds a river or lake, within `metres` of `v`,
 * nearest first (ties by cell). Hydrology atlas only, no relief sampling,
 * so a cold query costs a few hundred array reads instead of thousands of
 * bank samples. A heard point is a direction to walk, not a drinking
 * point: drinking always needs a bank from `drinkNear`/`drinkHere`.
 */
const heard = new Map<string, { cell: number; at: V }[]>();
export function heardWater(w: ModelWorld, v: V, metres: number): { cell: number; at: V; metres: number }[] {
  const atlas = geography(w.seed, w.model.geography).atlas;
  if (!atlas) return [];
  // River and lake cells around the centre cell, cached (S2R): a query is
  // a distance filter of the cached list (same result, same order).
  const k = keyOf(w) + ":" + locate(v) + ":" + metres;
  let list = heard.get(k);
  if (!list) {
    list = [];
    for (const n of cellsAround(w, v, metres)) if (atlas.hydro[n] & (HYDRO.river | HYDRO.lake)) list.push({ cell: n, at: point(n) });
    if (heard.size > 8192) heard.clear();
    heard.set(k, list);
  }
  const out: { cell: number; at: V; metres: number }[] = [];
  for (const c of list) {
    const m = w.distance(v, c.at);
    if (m <= metres) out.push({ cell: c.cell, at: c.at, metres: m });
  }
  return out.sort((a, b) => a.metres - b.metres || a.cell - b.cell);
}
/** The drinking point with an id (`cell:k`), if it exists in this world. */
export function drinkById(w: ModelWorld, id: string): DrinkPoint | undefined {
  const m = /^(\d+):(\d+)$/.exec(id);
  if (!m) return;
  return shoreline(w, Number(m[1])).find((p) => p.id === id);
}
/** Local line to a freshwater surface, sampled against terrain and solid footprints. */
export function clearWaterLine(w: ModelWorld, at: V, water: V, eye: number) {
  const A = authority(w);
  const start = w.radius + A.relief.sample(at).height + eye;
  const end = w.radius + A.water(water).surface;
  const span = w.distance(at, water);
  const steps = Math.max(2, Math.ceil(span / 0.25));
  const sameFace = region(at) === region(water);
  const solids = sameFace ? A.flora?.solids(normal(mix(at, 1, water, 1)), span + 3) : undefined;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const ray = mix(at, start * (1 - t), water, end * t);
    const v = normal(ray);
    if (A.relief.sample(v).height > Math.hypot(...ray) - w.radius) return false;
    const local = sameFace ? solids : A.flora?.solids(v, 3);
    if (local?.some((solid) => {
      const distance = w.distance(v, solid.up);
      return distance <= 3 && distance < solid.radius;
    })) return false;
  }
  return true;
}

/** Shared local reach check for humanoid sensing and authoritative DRINK. */
export function accessibleDrink(w: ModelWorld, at: V, metres: number) {
  const accessible = (point: DrinkPoint) =>
    canDrink(w, at, point, metres).ok && clearWaterLine(w, at, point.water, 0.9);
  const sampled = drinkHere(w, at, metres);
  if (sampled && accessible(sampled)) return sampled;
  return drinkNear(w, at, metres).find(accessible);
}

/**
 * Can a body at `at` drink now? Fresh water must be within `reach` m of the
 * body: the authoritative check (water, depth, current, fresh) is recomputed
 * at the point, not read from the cache.
 */
export function canDrink(w: ModelWorld, at: V, p: DrinkPoint, reach: number, salt = false) {
  if (w.distance(at, p.water) > reach) return { ok: false, reason: "out of reach" };
  const q = waterAt(w, p.water, salt);
  if (!q.ok) return { ok: false, reason: q.fresh || salt ? "unsafe water" : "not fresh water" };
  if (!q.fresh && !salt) return { ok: false, reason: "not fresh water" };
  if (authority(w).depth(at) > walker.wade) return { ok: false, reason: "body in deep water" };
  return { ok: true, reason: "" };
}

/**
 * Fresh water within arm's reach of a body where it stands (≤ `reach` m in
 * one of 16 directions, 0.3 m steps): what it can drink from right here,
 * whether or not a cached shoreline sample is nearby. Authoritative (the
 * same water, depth and current test); the body must not stand in deep
 * water. Deterministic (fixed directions from the local tangent frame).
 */
/** Test hook: disable the fresh-cell prefilter of `drinkHere` (exactness checks only). */
let freshFilter = true;
export const setFreshFilter = (on: boolean) => void (freshFilter = on);
export function drinkHere(w: ModelWorld, at: V, reach: number, salt = false): (DrinkPoint & { metres: number }) | undefined {
  const A = authority(w);
  // Fresh water lies only in or near cells with a river or lake within two
  // cells (S2R: same result as sampling, checked on bank neighbourhoods).
  if (!salt && freshFilter && !freshCell(w, locate(at))) return undefined;
  if (A.depth(at) > walker.wade) return undefined;
  const base = tangent(at, Math.abs(at[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  const side = cross(at, base);
  const cell = locate(at);
  for (let d = 0.3; d <= reach + 1e-9; d += 0.3)
    for (let k = 0; k < 16; k++) {
      const t = (k * Math.PI) / 8;
      const q = w.travel({ up: at, forward: normal(mix(base, Math.cos(t), side, Math.sin(t))) }, d).up;
      const s = waterAt(w, q, salt);
      if (s.ok) return { id: cell + ":here", cell, bank: at, water: q, depth: s.depth, current: s.current, fresh: s.fresh, metres: d };
    }
  return undefined;
}

// ------------------------------------------------------ reachability ----
const unreachable = new Map<string, true>();
/**
 * Bounded local A* from `from` to within `goalMetres` of `to` on a 0.5 m
 * tangent grid centred at `from`, each edge validated by
 * `authority.blocked` (walker limits, trunks, rocks, logs). At most
 * `budget` expanded nodes; failures are cached by start cell and goal.
 */
export function reach(w: ModelWorld, from: V, to: V, goalMetres = 0.6, budget = 2000, maxMetres = Infinity) {
  const t0 = performance.now();
  const key = keyOf(w) + ":" + locate(from) + ":" + to.map((x) => x.toFixed(7)).join(",") + ":" + budget + (maxMetres < Infinity ? ":" + maxMetres : "");
  if (unreachable.has(key)) return { ok: false, metres: null as number | null, expanded: 0, ms: performance.now() - t0, cached: true };
  const A = authority(w);
  const step = 0.5;
  const f = tangent(from, Math.abs(from[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  const s = cross(from, f);
  const at = (x: number, y: number): V => {
    if (!x && !y) return from;
    const d = Math.hypot(x, y) * step;
    return w.travel({ up: from, forward: normal(mix(f, x, s, y)) }, d).up;
  };
  const h = (v: V) => Math.max(0, w.distance(v, to) - goalMetres);
  type N = { x: number; y: number; g: number; f: number; v: V };
  const open: N[] = [{ x: 0, y: 0, g: 0, f: h(from), v: from }];
  const best = new Map<string, number>([["0,0", 0]]);
  let expanded = 0;
  while (open.length && expanded < budget) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f || (open[i].f === open[bi].f && open[i].g > open[bi].g)) bi = i;
    const n = open.splice(bi, 1)[0];
    if ((best.get(n.x + "," + n.y) ?? Infinity) < n.g) continue;
    expanded++;
    if (w.distance(n.v, to) <= goalMetres) return { ok: true, metres: n.g, expanded, ms: performance.now() - t0, cached: false };
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const x = n.x + dx,
        y = n.y + dy,
        k = x + "," + y;
      const v = at(x, y);
      if (region(v) !== region(from) && region(v) !== region(to)) continue;
      const g = n.g + w.distance(n.v, v);
      if ((best.get(k) ?? Infinity) <= g) continue;
      // Bounded search (habitat-1): a node that cannot lie on a path of at
      // most `maxMetres` is not opened (h never overestimates).
      const f = g + h(v);
      if (f > maxMetres) continue;
      if (A.blocked(n.v, v, 0.3)) continue;
      best.set(k, g);
      open.push({ x, y, g, f, v });
    }
  }
  if (unreachable.size > 4096) unreachable.clear();
  unreachable.set(key, true);
  return { ok: false, metres: null, expanded, ms: performance.now() - t0, cached: false };
}
