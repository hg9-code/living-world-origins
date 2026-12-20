// Authoritative food resources (Phase 12A-S2, survival-1 / fauna-diet-1).
//
// Food is not a second map: every plant food source IS a flora placement
// of the world (trunks-4), identified by the placement's stable id
// `face:layer:i:j`. The visible berry-01 GLB at that id is the resource.
// Only edible flora becomes a source; every other plant stays decorative:
//   berry-01 (catalog `edibleCandidate: true`) → berry-bush, item `berries`
//   oak-01 / oak-02                            → nut-tree, item `nuts`
//                                                (seasonal: summer/autumn)
// `fruit-tree` and `root-patch` are defined kinds without a placement rule:
// no catalog asset represents them yet, so none is generated (no invented
// food). Grass, browse, seed and shore food for animals are per-cell
// biomass pools (no entity per blade of grass).
//
// Sources are generated lazily and deterministically from the seed, the
// geography, relief and flora rules and the placement id. A checkpoint
// stores only mutable deltas: the units of a harvested source and the tick
// of its last change, and the remaining fraction of a grazed cell pool.
// A delta is dropped when its source or pool is full again.
//
// Headless and deterministic; no DOM, WebGL or Three.js.
import { dot, region, type Face, type V } from "../planet/geometry";
import { authority, type ModelWorld } from "../biosphere/authority";
import { cellHabitats, type Biome, type Habitat } from "../biosphere/ecosystems";
import { geography } from "../biosphere/geography";
import { locate, point, size } from "../biosphere/terrain";
import type { Placement } from "../biosphere/flora";
import type { EdibleItem } from "./rules";

export const foodKinds = ["berry-bush", "fruit-tree", "nut-tree", "root-patch", "grass-patch"] as const;
export type FoodKind = (typeof foodKinds)[number];
export type FoodSource = {
  /** The flora placement id (face:layer:i:j). */
  id: string;
  kind: FoodKind;
  item: EdibleItem;
  /** Asset drawn at this id (berry-01, oak-01, …). */
  asset: string;
  /** Unit direction of the plant base. */
  position: V;
  continent: string | null;
  habitat: Biome;
  /** Units at full stock and per-unit hunger relief. */
  max: number;
  nutrition: number;
  /** Base ticks per regrown unit before season and climate factors. */
  regrowTicks: number;
  /** Climate factors from the cell habitat (0–1.5). */
  rain: number;
  temperatureC: number;
  freshWater: boolean;
};
/** Mutable state of a source: [id, units, tick of last change]. Absent means full. */
export type FoodDelta = [string, number, number];
/** Per-cell biomass pool: [terrain cell, pool, remaining ‰ of capacity, tick of last change]. */
export const pools = ["grass", "browse", "seed", "shore"] as const;
export type Pool = (typeof pools)[number];
export type BiomassDelta = [number, Pool, number, number];

const fnv = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};
/** Food role of a flora asset under survival-1 (undefined: decorative). */
export function foodRole(asset: string): { kind: FoodKind; item: EdibleItem; max: [number, number]; regrowTicks: number; nutrition: number } | undefined {
  if (asset === "berry-01") return { kind: "berry-bush", item: "berries", max: [3, 4], regrowTicks: 150, nutrition: 0.22 };
  if (asset === "oak-01" || asset === "oak-02") return { kind: "nut-tree", item: "nuts", max: [4, 6], regrowTicks: 320, nutrition: 0.3 };
  return undefined;
}
const habitatOf = (w: ModelWorld, v: V): Habitat => cellHabitats(geography(w.seed, w.model.geography))[locate(v)];
const sources = new Map<string, FoodSource | null>();
const keyOf = (w: ModelWorld) => w.seed + ":" + w.radius + ":" + w.model.geography + ":" + w.model.collision;
/** The food source of a placement (undefined for decorative plants). */
export function sourceOf(w: ModelWorld, p: Placement): FoodSource | undefined {
  const k = keyOf(w) + ":" + p.id;
  const hit = sources.get(k);
  if (hit !== undefined) return hit ?? undefined;
  const role = foodRole(p.asset);
  let s: FoodSource | null = null;
  if (role) {
    const h = habitatOf(w, p.up);
    const [lo, hi] = role.max;
    s = {
      id: p.id,
      kind: role.kind,
      item: role.item,
      asset: p.asset,
      position: p.up,
      continent: h.continent,
      habitat: h.biome,
      max: lo + Math.floor(fnv(p.id) * (hi - lo + 1)),
      nutrition: role.nutrition,
      regrowTicks: role.regrowTicks,
      rain: h.rainfall,
      temperatureC: h.temperatureC,
      freshWater: h.freshWater,
    };
  }
  if (sources.size > 20000) sources.clear();
  sources.set(k, s);
  return s ?? undefined;
}
/** The food source with a placement id, if that id is edible flora of this world. */
export function sourceById(w: ModelWorld, id: string): FoodSource | undefined {
  const k = keyOf(w) + ":" + id;
  const hit = sources.get(k);
  if (hit !== undefined) return hit ?? undefined;
  const p = authority(w).flora?.placement(id);
  if (!p) {
    sources.set(k, null);
    return;
  }
  return sourceOf(w, p);
}

// ------------------------------------------------------------- index ----
/**
 * Food sources whose base lies within `metres` of a point (its own face).
 * Per-world bucket cache: a terrain cell's bucket holds every source within
 * the cell's circumradius plus 12 m of its centre, so any query of up to
 * 12 m from inside the cell is a filter of one cached list. Deterministic:
 * the order is the flora order, independent of the cache state.
 */
const buckets = new Map<string, FoodSource[]>();
const bucketReach = 12;
export function foodNear(w: ModelWorld, v: V, metres: number): FoodSource[] {
  if (metres > bucketReach) return scan(w, v, metres);
  const n = locate(v);
  const k = keyOf(w) + ":" + n;
  let list = buckets.get(k);
  if (!list) {
    const cellMetres = (Math.PI * w.radius) / 2 / size;
    list = scan(w, point(n), cellMetres * 0.75 + bucketReach);
    if (buckets.size > 4096) buckets.clear();
    buckets.set(k, list);
  }
  const face = region(v);
  return list.filter((s) => region(s.position) === face && w.distance(v, s.position) <= metres);
}
function scan(w: ModelWorld, v: V, metres: number): FoodSource[] {
  const flora = authority(w).flora;
  if (!flora) return [];
  const out: FoodSource[] = [];
  for (const p of flora.nearby(v, metres, ["shrub", "tree"])) {
    const s = sourceOf(w, p);
    if (s) out.push(s);
  }
  return out;
}

// -------------------------------------------------------- regrowth ----
/** Season factors (seasonAt phases spring, summer, autumn, winter). */
const seasonFactor: Record<FoodKind, number[]> = {
  "berry-bush": [1, 1.2, 0.8, 0.25],
  "nut-tree": [0, 0.6, 1.5, 0],
  "fruit-tree": [0.4, 1.2, 1, 0],
  "root-patch": [0.6, 0.8, 1, 0.3],
  "grass-patch": [1.2, 1, 0.7, 0.2],
};
const seasons = ["spring", "summer", "autumn", "winter"];
/** Soil suitability of a biome for plant growth (deterministic table). */
export const soil: Partial<Record<Biome, number>> = {
  grassland: 1,
  floodplain: 1.2,
  river: 1.1,
  forest: 1,
  "highland-forest": 0.9,
  "plateau-grassland": 0.9,
  "mountain-valley": 1,
  "alpine-meadow": 0.8,
  highland: 0.7,
  coast: 0.7,
  tundra: 0.4,
  "mesa-summit": 0.5,
  "rocky-summit": 0.3,
  lake: 0.6,
  ocean: 0,
};
/** Growth factor of a source now (season × rainfall × temperature × water × soil); 0: no growth. */
export function growthFactor(s: Pick<FoodSource, "kind" | "rain" | "temperatureC" | "freshWater" | "habitat">, season: string, temperatureOffset = 0) {
  const phase = Math.max(0, seasons.indexOf(season));
  const t = s.temperatureC + temperatureOffset;
  const temp = t <= -2 ? 0 : t < 8 ? (t + 2) / 10 : t <= 28 ? 1 : Math.max(0, 1 - (t - 28) / 10);
  // Rainfall (0–1 in the habitat table): dry ground grows slowly; fresh
  // water nearby (river or lake cell) compensates part of it.
  const rain = Math.min(1.3, 0.35 + s.rain * (s.freshWater ? 1.1 : 0.9));
  const water = s.freshWater ? 1.15 : 1;
  return seasonFactor[s.kind][phase] * temp * rain * water * (soil[s.habitat] ?? 0.6);
}
/** Ticks per regrown unit now (Infinity when the plant does not grow). */
export function regrowTicksOf(s: FoodSource, season: string, temperatureOffset = 0) {
  const f = growthFactor(s, season, temperatureOffset);
  return f <= 0.02 ? Infinity : Math.max(20, Math.round(s.regrowTicks / f));
}

// ------------------------------------------------------------ deltas ----
/** Units of a source now (full when no delta exists). */
export function unitsOf(deltas: readonly FoodDelta[], s: FoodSource) {
  const d = deltas.find((x) => x[0] === s.id);
  return d ? d[1] : s.max;
}
/**
 * Take `n` units from a source in a region's delta list (sorted by id).
 * Returns the units taken (0 when empty): never negative, never twice.
 */
export function take(deltas: FoodDelta[], s: FoodSource, n: number, tick: number) {
  const i = deltas.findIndex((x) => x[0] === s.id);
  const units = i < 0 ? s.max : deltas[i][1];
  const got = Math.max(0, Math.min(n, units));
  if (!got) return 0;
  if (i < 0) {
    deltas.push([s.id, units - got, tick]);
    deltas.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  } else deltas[i] = [s.id, units - got, tick];
  return got;
}
/**
 * One tick of regrowth for a region's food deltas: a source regains one
 * unit when its regrowth time has passed since its last change; full
 * sources leave the list. Returns the number of units regrown.
 */
export function regrow(w: ModelWorld, deltas: FoodDelta[], tick: number, season: string, temperatureOffset = 0) {
  let grown = 0;
  for (let i = deltas.length - 1; i >= 0; i--) {
    const [id, units, at] = deltas[i];
    const s = sourceById(w, id);
    if (!s) throw Error("food delta of unknown source " + id);
    if (tick - at < regrowTicksOf(s, season, temperatureOffset)) continue;
    grown++;
    if (units + 1 >= s.max) deltas.splice(i, 1);
    else deltas[i] = [id, units + 1, tick];
  }
  return grown;
}

// ----------------------------------------------------------- biomass ----
/** Capacity (0–1) of a cell pool from its habitat (deterministic). */
export function capacity(h: Habitat, pool: Pool): number {
  const b = h.biome;
  if (b === "ocean" || b === "lake") return pool === "shore" ? 0.4 : 0;
  if (pool === "grass" || pool === "seed") {
    const base: Partial<Record<Biome, number>> = {
      grassland: 1, "plateau-grassland": 1, floodplain: 1, "alpine-meadow": 0.9, "mountain-valley": 0.9,
      highland: 0.7, river: 0.7, coast: 0.5, forest: 0.35, "highland-forest": 0.35, tundra: 0.4,
      "mesa-summit": 0.4, "rocky-summit": 0.15,
    };
    return (base[b] ?? 0) * (pool === "seed" ? 0.8 : 1);
  }
  if (pool === "browse") {
    const base: Partial<Record<Biome, number>> = {
      forest: 0.9, "highland-forest": 0.9, highland: 0.8, "alpine-meadow": 0.6, "mountain-valley": 0.7,
      "rocky-summit": 0.4, "mesa-summit": 0.5, grassland: 0.3, "plateau-grassland": 0.4, floodplain: 0.5, river: 0.5,
      coast: 0.3, tundra: 0.3,
    };
    return base[b] ?? 0;
  }
  // shore: wrack and algae along coasts and lake shores.
  return b === "coast" ? 1 : b === "river" || b === "floodplain" ? 0.4 : 0;
}
export const cellHabitat = habitatOf;
/** Remaining fraction (0–1) of a cell pool's capacity. */
export function poolLeft(deltas: readonly BiomassDelta[], cell: number, pool: Pool) {
  const d = deltas.find((x) => x[0] === cell && x[1] === pool);
  return d ? d[2] / 1000 : 1;
}
/** Graze `bite` (fraction of capacity) from a cell pool; returns the fraction eaten. */
export function graze(deltas: BiomassDelta[], cell: number, pool: Pool, bite: number, tick: number) {
  const i = deltas.findIndex((x) => x[0] === cell && x[1] === pool);
  const left = i < 0 ? 1000 : deltas[i][2];
  const eat = Math.min(left, Math.round(bite * 1000));
  if (eat <= 0) return 0;
  const d: BiomassDelta = [cell, pool, left - eat, tick];
  if (i < 0) {
    deltas.push(d);
    deltas.sort((a, b) => a[0] - b[0] || pools.indexOf(a[1]) - pools.indexOf(b[1]));
  } else deltas[i] = d;
  return eat / 1000;
}
/** One tick of pool regrowth: every 10 ticks a pool regains `rate` × 10 × growth (‰, at least 1). */
export function regrowPools(w: ModelWorld, deltas: BiomassDelta[], tick: number, season: string, rates: Readonly<Record<string, number>>) {
  if (tick % 10) return 0;
  let n = 0;
  for (let i = deltas.length - 1; i >= 0; i--) {
    const [cell, pool, left] = deltas[i];
    const h = cellHabitats(geography(w.seed, w.model.geography))[cell];
    const f = growthFactor({ kind: "grass-patch", rain: h.rainfall, temperatureC: h.temperatureC, freshWater: h.freshWater, habitat: h.biome }, season);
    const add = f > 0 ? Math.max(1, Math.round(rates[pool] * 10 * f * 1000)) : 0;
    if (!add) continue;
    n++;
    if (left + add >= 1000) deltas.splice(i, 1);
    else deltas[i] = [cell, pool, left + add, tick];
  }
  return n;
}
/** Food available to an animal standing at `v`: the cell pool's capacity × remaining fraction. */
export function poolAt(w: ModelWorld, deltas: readonly BiomassDelta[], v: V, pool: Pool) {
  const cell = locate(v);
  return { cell, amount: capacity(habitatOf(w, v), pool) * poolLeft(deltas, cell, pool) };
}
