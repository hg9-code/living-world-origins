// survival-1 planet record, settlement, validation and authority fencing
// (Phase 12A-S2). Used by src/planet/state.ts and src/host/engine.ts for
// worlds whose model names survival-1 (natural8) only.
import { notRefilled, type Reserve } from "./reserve";
import { region } from "../planet/geometry";
import type { Actor, Region } from "../planet/simulation";
import type { ModelWorld } from "../biosphere/authority";
import type { TransportRecord } from "../transport/vessels";
import { faunaDiet1, survival1, type DietRule, type ForageRule, type SurvivalRule } from "./rules";
import { pools, sourceById, type BiomassDelta, type FoodDelta } from "./resources";
import { validCarry, foodUnits } from "./inventory";
import { maxBlocks, maxDetour, memoryLimit } from "./forage";
import { navLimits, type CognitiveMap } from "./navigate";
import { pendingId, type Ledger, type SurvivalEvent } from "./step";

export const statKeys = [
  "harvests",
  "meals",
  "drinks",
  "refused",
  "regrown",
  "poolsRegrown",
  "grazed",
  "browsed",
  "birdFeeds",
  "animalDrinks",
] as const;
export type SurvivalRecord = {
  version: SurvivalRule;
  forage: ForageRule;
  diet: DietRule;
  stats: Record<(typeof statKeys)[number], number>;
  /** Most recent authoritative survival events (bounded). */
  log: SurvivalEvent[];
};
export const logLimit = 16;
/** Per-region delta limits (checkpoint size stays bounded). */
export const limits = Object.freeze({ food: 160, biomass: 160 });
export const emptySurvival = (forage: ForageRule = "forage-1"): SurvivalRecord => ({
  version: "survival-1",
  forage,
  diet: "fauna-diet-1",
  stats: Object.fromEntries(statKeys.map((k) => [k, 0])) as SurvivalRecord["stats"],
  log: [],
});

/**
 * Planet-level settlement of one tick's region ledgers (after every region
 * stepped, before the fence and the seal): items created by harvests get
 * transport ids in deterministic order (regions in face order, actors and
 * carry entries in order); the unit totals count harvested units in and
 * eaten units out; counters and the event log are updated.
 */
export function settle(regions: Region[], ledgers: (Ledger | undefined)[], t: TransportRecord, rec: SurvivalRecord) {
  for (const [i, r] of regions.entries()) {
    const l = ledgers[i];
    if (!l) continue;
    for (const a of r.actors)
      for (const e of a.carry ?? []) if (e.id === pendingId) e.id = "Item-" + ++t.next;
    for (const [type, n] of Object.entries(l.made)) t.totals[type] = (t.totals[type] ?? 0) + n;
    for (const [type, n] of Object.entries(l.eaten)) {
      const left = (t.totals[type] ?? 0) - n;
      if (left < 0) throw Error("survival: more " + type + " eaten than exist");
      if (left) t.totals[type] = left;
      else delete t.totals[type];
    }
    for (const [k, n] of Object.entries(l.counts)) if (k in rec.stats) rec.stats[k as keyof SurvivalRecord["stats"]] += n;
    rec.log.push(...l.events.map((e) => ({ ...e, detail: e.detail.slice(0, 40) })));
  }
  if (rec.log.length > logLimit) rec.log.splice(0, rec.log.length - logLimit);
}

const nat = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const keys = (o: object, k: string) => Object.keys(o).sort().join(" ") === k.split(" ").sort().join(" ");
export function validRecord(r: SurvivalRecord, forage: ForageRule = "forage-1") {
  return (
    !!r &&
    keys(r, "version forage diet stats log") &&
    r.version === "survival-1" &&
    r.forage === forage &&
    r.diet === "fauna-diet-1" &&
    keys(r.stats, statKeys.join(" ")) &&
    Object.values(r.stats).every(nat) &&
    Array.isArray(r.log) &&
    r.log.length <= logLimit &&
    r.log.every(
      (e) =>
        keys(e, "tick kind entity target detail") &&
        nat(e.tick) &&
        [e.kind, e.entity, e.target, e.detail].every((s) => typeof s === "string" && s.length <= 48),
    )
  );
}
/** Schema and identity of a region's food and biomass deltas. */
export function validDeltas(w: ModelWorld, r: Region) {
  const food = r.food,
    bio = r.biomass;
  if (!Array.isArray(food) || food.length > limits.food || !Array.isArray(bio) || bio.length > limits.biomass) return false;
  let last = "";
  for (const d of food as FoodDelta[]) {
    if (!Array.isArray(d) || d.length !== 3 || typeof d[0] !== "string" || !(d[0] > last)) return false;
    last = d[0];
    const s = sourceById(w, d[0]);
    if (!s || region(s.position) !== r.id || !nat(d[1]) || d[1] >= s.max || !nat(d[2]) || d[2] > r.tick) return false;
  }
  let prev = -1;
  for (const d of bio as BiomassDelta[]) {
    if (!Array.isArray(d) || d.length !== 4 || !nat(d[0]) || !pools.includes(d[1])) return false;
    const order = d[0] * 8 + pools.indexOf(d[1]);
    if (order <= prev) return false;
    prev = order;
    if (!nat(d[2]) || d[2] >= 1000 || !nat(d[3]) || d[3] > r.tick) return false;
  }
  return true;
}
/** Schema of an actor's carry and foraging memory. */
const unit = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && Math.abs(Math.hypot(...(v as number[])) - 1) < 1e-5;
/** Schema of a forage-2 cognitive map (bounded sizes, unit positions, integer counters). */
export function validMap(m: CognitiveMap) {
  return (
    !!m &&
    keys(m, "places tiles trail side follow escape goal loops pursuit") &&
    Array.isArray(m.places) &&
    m.places.length <= navLimits.places &&
    m.places.every((p) => Array.isArray(p) && p.length === 6 && [0, 1, 2].includes(p[0]) && unit(p.slice(1, 4)) && nat(p[4]) && p[4] <= 255 && nat(p[5])) &&
    Array.isArray(m.tiles) &&
    m.tiles.length <= navLimits.tiles &&
    m.tiles.every(nat) &&
    new Set(m.tiles).size === m.tiles.length &&
    Array.isArray(m.trail) &&
    m.trail.length <= navLimits.trail &&
    m.trail.every(unit) &&
    (m.side === 1 || m.side === -1) &&
    nat(m.follow) &&
    m.follow <= navLimits.maxFollow &&
    nat(m.escape) &&
    m.escape <= navLimits.maxEscape &&
    (m.goal === null || unit(m.goal)) &&
    nat(m.loops) &&
    m.loops <= navLimits.maxLoops &&
    nat(m.pursuit) &&
    m.pursuit <= 1e6
  );
}
export function validSurvivor(a: Actor, forage: ForageRule = "forage-1") {
  const m = a.forage;
  return (
    validCarry(a.carry, a.id) &&
    !!m &&
    keys(m, forage === "forage-2" ? "cues detour blocks water food map" : "cues detour blocks water food") &&
    (forage !== "forage-2" || validMap(m.map!)) &&
    [m.water, m.food].every((v) => v === null || (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && Math.abs(Math.hypot(...v) - 1) < 1e-5)) &&
    Number.isInteger(m.detour) &&
    Math.abs(m.detour) <= maxDetour &&
    nat(m.blocks) &&
    m.blocks <= maxBlocks &&
    Array.isArray(m.cues) &&
    m.cues.length <= memoryLimit &&
    m.cues.every((e) => Array.isArray(e) && e.length === 3 && nat(e[0]) && e[0] <= 100 && nat(e[1]) && e[1] <= 255 && nat(e[2]) && e[2] <= e[1]) &&
    new Set(m.cues.map((e) => e[0])).size === m.cues.length
  );
}

/**
 * Authority fence for one region's survival state (natural8): a proposal
 * may change food, biomass, carried food and needs only within what one
 * tick of the rules can produce.
 *  - food: a source loses at most one unit per entity of the region this
 *    tick, gains at most one unit, and only after its last change;
 *  - biomass: a pool loses at most the largest bite per entity, and gains
 *    less than one tenth of capacity;
 *  - carry: at most one food unit more or less per actor;
 *  - needs: hunger and thirst rise at most one tick's rate and fall at most
 *    one action's relief (animals: their species rate and relief).
 */
export function fenceSurvival(r: Region, p: Region, w: ModelWorld) {
  const fail = (why: string) => {
    throw Error("Invalid or stale region transition (survival: " + why + ")");
  };
  if (!r.food !== !p.food || !r.biomass !== !p.biomass) fail("schema");
  if (!r.food) return;
  // reserve-1: a reserve never grows (no refill on restore, transfer or
  // migration); an entity keeps or loses its reserve key only with the rule.
  const reserves = (l: { id: string; reserve?: Reserve }[]) => new Map(l.map((x) => [x.id, x.reserve] as const));
  const priorRes = new Map([...reserves(r.actors), ...reserves(r.wildlife ?? [])]);
  for (const x of [...p.actors, ...(p.wildlife ?? [])]) {
    if (!priorRes.has(x.id)) continue;
    const before = priorRes.get(x.id);
    if (!before !== !x.reserve) fail("reserve schema of " + x.id);
    if (before && !notRefilled(before, x.reserve!)) fail("reserve refilled for " + x.id);
  }
  const eaters = p.actors.length + (p.wildlife?.length ?? 0);
  const byId = (l: FoodDelta[]) => new Map(l.map((d) => [d[0], d] as const));
  const before = byId(r.food),
    after = byId(p.food!);
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const s = sourceById(w, id);
    if (!s) fail("unknown source " + id);
    const b = before.get(id),
      a = after.get(id);
    const ub = b ? b[1] : s!.max,
      ua = a ? a[1] : s!.max;
    // Regrowth adds at most one unit, once its regrowth time has passed
    // since the last change; takers remove at most one unit each. Both
    // stamp the delta with this tick.
    const regrew = b && b[2] < p.tick ? 1 : 0;
    if (ua > ub + regrew) fail("food regrown " + id);
    // Without a regrowth this tick, ub − ua units were taken.
    if (ub - ua > eaters) fail("food taken " + id);
    if (a && b && a[2] !== b[2] && a[2] !== p.tick) fail("food tick " + id);
    if (a && !b && a[2] !== p.tick) fail("food tick " + id);
  }
  const bite = Math.max(...Object.values(faunaDiet1.species).map((s) => s.bite)) * 1000;
  const pool = (l: BiomassDelta[]) => new Map(l.map((d) => [d[0] + ":" + d[1], d[2]] as const));
  const pb = pool(r.biomass!),
    pa = pool(p.biomass!);
  for (const k of new Set([...pb.keys(), ...pa.keys()])) {
    const b = pb.get(k) ?? 1000,
      a = pa.get(k) ?? 1000;
    if (a < b - bite * eaters - 1e-9) fail("biomass grazed " + k);
    if (a > b + 100) fail("biomass regrown " + k);
  }
  const old = new Map(r.actors.map((a) => [a.id, a] as const));
  for (const a of p.actors) {
    const b = old.get(a.id);
    if (!b) fail("unknown actor " + a.id);
    if (Math.abs(foodUnits(a.carry ?? []) - foodUnits(b!.carry ?? [])) > survival1.harvestUnits) fail("carry " + a.id);
    for (const k of ["hunger", "thirst"] as const) {
      const d = a.vitals[k] - b!.vitals[k];
      if (d > survival1.fence.rise + 1e-9 || d < -survival1.fence.relief - 1e-9) fail(k + " " + a.id);
    }
    // Walking speed (ecology trips are bounded by navigation; transport
    // moves passengers after this fence).
    if (w.distance(a.up, b!.up) > 2) fail("moved " + a.id);
  }
  if (p.wildlife) {
    const prior = new Map((r.wildlife ?? []).map((x) => [x.id, x] as const));
    for (const x of p.wildlife) {
      const b = prior.get(x.id);
      if (!b || x.hunger === undefined || b.hunger === undefined) continue;
      const s = faunaDiet1.species[x.species];
      for (const [k, rate] of [["hunger", s.hunger], ["thirst", s.thirst]] as const) {
        const d = (x[k] ?? 0) - (b[k] ?? 0);
        if (d > rate + 1e-6 || d < -(Math.max(s.relief * 6, s.drink) + 1e-6)) fail(k + " " + x.id);
      }
    }
  }
}
