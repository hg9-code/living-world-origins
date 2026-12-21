// Wildlife rule `wildlife-1` (Phase 12A.1R.2-OPT.4R highlands).
//
// Headless and deterministic: ibex, hare and three bird species as compact
// region entities of a natural4 world. Each entity belongs to the region
// that contains it (the region owner simulates it, under the same authority
// fencing as actors) and moves to a neighbouring region through the
// checkpoint's `migrate`. Deer are not here: they stay the population.ts
// grazer actors, unchanged.
//
// Every move is validated against the authoritative world:
// * walkers (ibex, hare) use `authority.blocked` / `standable` with their
//   species-2 locomotion limits (slope, step, wading depth, current);
// * birds fly a bounded point-mass model — gravity, lift limited by speed
//   (stall), flapping thrust, glide sink, slope and thermal updrafts,
//   turning radius — and are never below the terrain, water surface or a
//   tree canopy plus their clearance; a substep that would be is rejected
//   (the bird pulls up and turns away instead).
//
// Perception is local: an animal sees the ground and trees within its
// perception radius and remembers only its own home (nest or range centre).
// No entity reads global geography (atlas, continents, maps).
import {
  cross,
  dot,
  mix,
  normal,
  region,
  tangent,
  type Face,
  type V,
} from "../planet/geometry";
import { authority, type ModelWorld } from "./authority";
import { continentIds } from "./continents3";
import { cellHabitats, species2Config, suitability, type Species } from "./ecosystems";
import { treeShape } from "./flora";
import { geography } from "./geography";
import { adjacent, locate, point, size } from "./terrain";
import { faunaDiet1, habitat1 } from "../survival/rules";
import { birdWater, reject, waterPath, type Rejections } from "./habitat";
import { grantReserve, useReserve, validReserve, type Reserve } from "../survival/reserve";
import { foodNear, graze, poolAt, take, unitsOf, type BiomassDelta, type FoodDelta, type Pool } from "../survival/resources";
import { canDrink, drinkNear } from "../survival/water";
import type { Ledger } from "../survival/step";

export const wildSpecies = ["ibex", "hare", "finch", "chough", "gull"] as const;
export type WildSpecies = (typeof wildSpecies)[number];
export const wildStates = [
  "rest",
  "graze",
  "walk",
  "perch",
  "nest",
  "takeoff",
  "flap",
  "glide",
  "soar",
  "land",
] as const;
export type WildState = (typeof wildStates)[number];
export const airborne = (s: WildState) => s === "takeoff" || s === "flap" || s === "glide" || s === "soar" || s === "land";
export type WildTarget = {
  up: V;
  /** Elevation (m) of the landing point: ground, tree perch or cliff top. */
  alt: number;
  kind: "perch" | "nest" | "ground";
  /** Tree id for a perch (its trunk top is the landing point). */
  ref: string;
};
/** A wildlife entity (checkpointed; numbers rounded to 1e-7). */
export type Wild = {
  id: string;
  species: WildSpecies;
  /** Unit direction of the position. */
  up: V;
  /** Unit tangent heading. */
  forward: V;
  /** Elevation of the body (m above sea level): feet on the ground or perch, the body in flight. */
  alt: number;
  /** Horizontal speed (m/s) and vertical speed (m/s). */
  speed: number;
  climb: number;
  energy: number;
  state: WildState;
  age: number;
  /** Its own home: nest (birds) or range centre (walkers). */
  home: V;
  homeAlt: number;
  target: WildTarget | null;
  /** fauna-diet-1 worlds (natural8): hunger and thirst (0–1). */
  hunger?: number;
  thirst?: number;
  /** reserve-1 worlds (natural11): remaining emergency reserve (granted once, never refilled). */
  reserve?: Reserve;
};
/** A region's food state and survival ledger for fauna-diet-1 (natural8). */
export type DietContext = { food: FoodDelta[]; biomass: BiomassDelta[]; ledger: Ledger; region: Face };
/** Planet-level wildlife record: id counter and event counts. */
export type Fauna = {
  version: "wildlife-1";
  next: number;
  births: number;
  deaths: number;
  crossings: number;
  landings: number;
  /** Substeps rejected because they would enter terrain, water or a canopy. */
  avoided: number;
};

/** wildlife-1 configuration (founders per continent, perception, flight). */
export const wildlifeConfig = Object.freeze({
  id: "wildlife-1",
  founders: Object.freeze({
    ibex: { CONTINENT_C: 4, CONTINENT_A: 2 },
    hare: { CONTINENT_B: 5, CONTINENT_A: 2 },
    finch: { CONTINENT_A: 3, CONTINENT_B: 2, CONTINENT_C: 2 },
    chough: { CONTINENT_C: 3, CONTINENT_A: 1 },
    gull: { CONTINENT_A: 2, CONTINENT_B: 2, CONTINENT_C: 1 },
  }) as Record<WildSpecies, Partial<Record<(typeof continentIds)[number], number>>>,
  /** Perception radius (m). */
  perception: { ibex: 12, hare: 10, finch: 25, chough: 60, gull: 60 } as Record<WildSpecies, number>,
  /** Home range (m) before an animal turns back toward its home. */
  range: { ibex: 40, hare: 25, finch: 80, chough: 160, gull: 400 } as Record<WildSpecies, number>,
  /**
   * Cruise height above the local ground or canopy (m): above the tallest
   * tree (7.3 m), so a cruising bird needs no tree look-ups.
   */
  cruise: { finch: 10, chough: 18, gull: 12 } as Record<"finch" | "chough" | "gull", number>,
  gravity: 9.81,
  /** Seconds per tick and flight substeps per tick. */
  dt: 1,
  substeps: 4,
  /** Steady wind (m/s) driving slope lift. */
  wind: 4,
  /** Maximum climb rate when flapping (m/s). */
  climb: 2.5,
  /** Wildlife per region (validated). */
  perRegion: 24,
});

const birds = new Set<WildSpecies>(["finch", "chough", "gull"]);
export const isBird = (s: WildSpecies) => birds.has(s);
const spec = (id: WildSpecies) => species2Config.species.find((s) => s.id === id)!;
const round = (x: number) => Math.round(x * 1e7) / 1e7;
const roundV = (v: V): V => [round(v[0]), round(v[1]), round(v[2])];
function random(seed: number, tick: number, id: string, salt: number) {
  let h = (seed ^ Math.imul(tick + 1, 2654435761) ^ Math.imul(salt + 7, 40503)) >>> 0;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
const turn = (up: V, f: V, angle: number): V =>
  normal(mix(f, Math.cos(angle), cross(up, f), Math.sin(angle)));
const capsOf = (s: Species) => {
  const l = s.locomotion!;
  if (l.mode !== "walk") throw Error("not a walker");
  return { slope: l.slope, step: l.step, width: l.width, wade: l.wade, current: l.current, speed: l.speed, efficiency: 1 };
};
const bodyRadius = (s: WildSpecies) => (s === "ibex" ? 0.35 : s === "hare" ? 0.15 : 0.1);

/** Ground (or water surface) elevation under a point. */
function groundAt(A: ReturnType<typeof authority>, v: V) {
  const s = A.relief.sample(v);
  return s.land < 0 ? Math.max(s.height, s.water ?? 0) : s.height;
}
type Tree = { id: string; up: V; base: number; top: number; perch: number; canopy: number };
/** Trees (with their canopy) within `metres` of a point, from the authoritative flora. */
function treesNear(A: ReturnType<typeof authority>, v: V, metres: number): Tree[] {
  if (!A.flora) return [];
  const out: Tree[] = [];
  for (const o of A.flora.obstacles(v, metres, ["tree"])) {
    const shape = treeShape[o.asset];
    if (!shape) continue;
    out.push({
      id: o.id,
      up: o.up,
      base: o.height,
      top: o.height + shape.height * o.scale,
      perch: o.height + shape.perch * o.scale,
      canopy: shape.canopy * o.scale,
    });
  }
  return out;
}

// ------------------------------------------------------------- spawn ----
/**
 * Founders of a natural4 world (deterministic): for each species and
 * continent of `wildlifeConfig.founders`, the suitable cells (species-2
 * habitat ≥ 0.5) in hash order, at least four cells apart; a walker stands
 * on the first authoritatively standable point of the cell (its limits),
 * a finch perches on a tree of the cell, a chough nests on a cliff-top
 * point, a gull rests on a dry shore point.
 */
export function spawnWildlife(w: ModelWorld, report?: WildHabitatReport): Wild[] {
  const A = authority(w);
  const g = geography(w.seed, w.model.geography);
  const a = g.atlas!;
  const hab = cellHabitats(g);
  const out: Wild[] = [];
  let next = 0;
  const cellMetres = (Math.PI * w.radius) / 2 / size;
  for (const sid of wildSpecies) {
    const s = spec(sid);
    const placed: V[] = [];
    for (const [ci, cid] of continentIds.entries()) {
      const want = wildlifeConfig.founders[sid][cid] ?? 0;
      if (!want) continue;
      const cells: number[] = [];
      for (let n = 0; n < hab.length; n++)
        if (a.continent[n] === ci && a.major[n] && suitability(s, hab[n]) >= 0.5) cells.push(n);
      cells.sort((x, y) => random(w.seed, 0, sid, x) - random(w.seed, 0, sid, y) || x - y);
      let count = 0;
      for (const n of cells) {
        if (count >= want) break;
        const c = point(n);
        if (placed.some((p) => Math.acos(Math.min(1, dot(p, c))) * w.radius < 4 * cellMetres)) continue;
        const spot = spawnSpot(A, w, sid, n);
        if (!spot) continue;
        // habitat-1 (S2R.1): walkers need a walking path to fresh water,
        // birds fresh (gull: also salt) water within flight range. Food is
        // the cell's own suitable habitat (biomass pools, ≥ 0.5 above).
        if (w.model.habitat) {
          const ok = isBird(sid) ? birdWater(w, spot.up, sid === "gull") : !!waterPath(w, spot.up, habitat1, habitat1.wildWaterPath, habitat1.wildWaterSearch);
          if (!ok) {
            if (report) reject((report.rejected[sid] ??= {}), isBird(sid) ? "no-water-in-flight-range" : "water-path");
            continue;
          }
        }
        placed.push(c);
        count++;
        if (report) report.placed[sid] = (report.placed[sid] ?? 0) + 1;
        const id = (isBird(sid) ? "Bird-" : sid === "ibex" ? "Ibex-" : "Hare-") + ++next;
        const forward = tangent(spot.up, normal([spot.up[1], -spot.up[0] + 0.3, spot.up[2] + 0.1]));
        out.push(
          clean({
            id,
            species: sid,
            up: spot.up,
            forward,
            alt: spot.alt,
            speed: 0,
            climb: 0,
            energy: 0.8,
            state: spot.state,
            age: 0,
            home: spot.up,
            homeAlt: spot.alt,
            target: null,
          }),
        );
      }
      if (report && count < want) report.short.push({ species: sid, continent: cid, wanted: want, placed: count });
    }
  }
  return out;
}
/** habitat-1 wildlife spawn outcome: placed per species, rejections, and shortfalls against wildlife-1's founders. */
export type WildHabitatReport = { placed: Record<string, number>; rejected: Record<string, Rejections>; short: { species: string; continent: string; wanted: number; placed: number }[] };
function spawnSpot(
  A: ReturnType<typeof authority>,
  w: ModelWorld,
  sid: WildSpecies,
  n: number,
): { up: V; alt: number; state: WildState } | undefined {
  const offsets: [number, number][] = [[0, 0]];
  for (let k = 1; k <= 3; k++)
    for (let dy = -k; dy <= k; dy++)
      for (let dx = -k; dx <= k; dx++)
        if (Math.max(Math.abs(dx), Math.abs(dy)) === k) offsets.push([dx * 0.12, dy * 0.12]);
  const cellMetres = (Math.PI * w.radius) / 2 / size;
  if (sid === "finch") {
    const t = treesNear(A, point(n), cellMetres * 0.7).sort((x, y) => (x.id < y.id ? -1 : 1))[0];
    return t && { up: t.up, alt: t.perch, state: "perch" };
  }
  if (sid === "chough" && !adjacent(n).some((m) => ["cliff", "ridge"].includes(A.kind(m, 0)))) return;
  if (sid === "gull" && !adjacent(n).some((m) => A.kind(m, 0) === "ocean")) return;
  const s = spec(sid);
  for (const [dx, dy] of offsets) {
    const v = point(n, dx, dy);
    const ok = isBird(sid)
      ? A.relief.sample(v).land > 0.05 && A.depth(v) === 0 && A.standable(v, 0.3)
      : A.standable(v, bodyRadius(sid), capsOf(s));
    if (ok) return { up: v, alt: A.relief.sample(v).height, state: sid === "chough" ? "nest" : "rest" };
  }
}

// -------------------------------------------------------------- step ----
/** One tick of every wildlife entity of a region (the region owner's step). */
export function stepWildlife(list: Wild[], w: ModelWorld, tick: number, fauna?: Fauna, held?: ReadonlySet<string>, diet?: DietContext) {
  const A = authority(w);
  for (const x of list) {
    x.age++;
    // fauna-diet-1: needs rise every tick, also while carried or guided.
    if (diet) needs(x, diet, tick);
    // Led by a host-guided approach walk (vessels-1 worlds, M2): the walk moves it.
    if (held?.has(x.id)) {
      Object.assign(x, clean(x));
      continue;
    }
    if (isBird(x.species)) stepBird(x, A, w, tick, fauna, diet);
    else if (diet) stepGrazer(x, A, w, tick, diet);
    else stepWalker(x, A, w, tick);
    Object.assign(x, clean(x));
  }
}

// --------------------------------------------------- fauna-diet-1 ----
const dietOf = (sid: WildSpecies) => faunaDiet1.species[sid];
/** Hunger and thirst rise; an unmet need drains energy (starvation, dehydration). */
function needs(x: Wild, c?: DietContext, tick = 0) {
  const d = dietOf(x.species);
  x.hunger = Math.min(1, (x.hunger ?? 0) + d.hunger);
  x.thirst = Math.min(1, (x.thirst ?? 0) + d.thirst);
  // reserve-1 (natural11): a bounded physiological reserve, used only in a
  // critical state and only as much as needed; it never refills.
  if (x.reserve) {
    const u = useReserve(x.reserve, { hunger: x.hunger, thirst: x.thirst, energy: x.energy });
    if (u.used.length) {
      x.reserve = u.reserve;
      x.hunger = u.hunger;
      x.thirst = u.thirst;
      x.energy = u.energy;
      if (c) for (const e of u.used) {
        tally(c, "animalReserve");
        note(c, tick, "reserve", x, e.need, e.amount.toFixed(4));
      }
    }
  }
  if (x.hunger >= 1 || x.thirst >= 1) x.energy = Math.max(0, x.energy - faunaDiet1.starve);
}
const tally = (c: DietContext, k: string) => (c.ledger.counts[k] = (c.ledger.counts[k] ?? 0) + 1);
const note = (c: DietContext, tick: number, kind: string, x: Wild, target: string, detail: string) => {
  c.ledger.events.push({ tick, kind, entity: x.id, target, detail });
  if (c.ledger.events.length > 64) c.ledger.events.splice(0, c.ledger.events.length - 64);
};
/** Drink fresh (gull: also salt) water within reach; true when it drank. */
function tryDrink(x: Wild, w: ModelWorld, tick: number, c: DietContext) {
  if ((x.thirst ?? 0) < faunaDiet1.need) return false;
  const salt = x.species === "gull";
  const p = drinkNear(w, x.up, faunaDiet1.reach, salt).find((q) => canDrink(w, x.up, q, faunaDiet1.reach, salt).ok);
  if (!p) return false;
  x.thirst = Math.max(0, x.thirst! - dietOf(x.species).drink);
  tally(c, "animalDrinks");
  note(c, tick, "animal-drink", x, p.id, p.fresh ? "fresh" : "salt");
  return true;
}
/**
 * Eat from what is within reach: a cell pool (grass, browse, seed, shore)
 * or one unit of a berry bush of this region. Returns the hunger relieved.
 */
function tryEat(x: Wild, w: ModelWorld, tick: number, c: DietContext) {
  const d = dietOf(x.species);
  for (const food of d.food) {
    if (food === "berry") {
      // A bird takes a berry every 20 ticks at most; a hare every 10.
      if (tick % (isBird(x.species) ? 20 : 10)) continue;
      const bush = foodNear(w, x.up, faunaDiet1.reach).find((s) => s.kind === "berry-bush" && region(s.position) === c.region && unitsOf(c.food, s) > 0);
      if (!bush || !take(c.food, bush, 1, tick)) continue;
      tally(c, isBird(x.species) ? "birdFeeds" : "browsed");
      note(c, tick, isBird(x.species) ? "bird-feed" : "browse", x, bush.id, "1 berries");
      return d.relief * (isBird(x.species) ? 1 : 6);
    }
    const pool = food as Pool;
    const here = poolAt(w, c.biomass, x.up, pool);
    if (here.amount <= 0.05) continue;
    const eaten = graze(c.biomass, here.cell, pool, d.bite, tick);
    if (eaten <= 0) continue;
    tally(c, isBird(x.species) ? "birdFeeds" : "grazed");
    if (tick % 10 === 0) note(c, tick, isBird(x.species) ? "bird-feed" : "graze", x, "cell:" + here.cell, pool + " " + eaten.toFixed(3));
    return d.relief * (eaten / d.bite);
  }
  return 0;
}
/** Water taken in with fresh forage (fauna-diet-1 `moisture` × hunger relief). */
function moisten(x: Wild, relief: number) {
  x.thirst = Math.max(0, x.thirst! - relief * dietOf(x.species).moisture);
}
/** Food available to a species at a point (pools only; for heading choices). */
function foodScore(w: ModelWorld, c: DietContext, x: Wild, v: V) {
  let best = 0;
  for (const food of dietOf(x.species).food) if (food !== "berry") best = Math.max(best, poolAt(w, c.biomass, v, food as Pool).amount);
  return best;
}
/**
 * fauna-diet-1 walker (ibex, hare): grazes only where its food is, drinks
 * at fresh water it perceives, rests without free energy while starving.
 */
function stepGrazer(x: Wild, A: ReturnType<typeof authority>, w: ModelWorld, tick: number, c: DietContext) {
  const s = spec(x.species);
  const cap = capsOf(s);
  const r = (k: number) => random(w.seed, tick, x.id, k);
  const starving = x.hunger! >= 1 || x.thirst! >= 1;
  if (tryDrink(x, w, tick, c)) {
    x.state = "rest";
    x.speed = 0;
    return;
  }
  if (x.state === "graze") {
    const relief = tryEat(x, w, tick, c);
    if (relief > 0) {
      x.hunger = Math.max(0, x.hunger! - relief);
      moisten(x, relief);
      x.energy = Math.min(1, x.energy + 0.003);
      if (x.hunger < 0.1 && x.energy > 0.6) x.state = "walk";
    } else x.state = "walk";
    x.forward = turn(x.up, x.forward, (r(1) - 0.5) * 0.3);
    x.speed = 0;
    return;
  }
  if (x.state === "rest") {
    if (!starving && x.hunger! < 0.9 && x.thirst! < 0.9) x.energy = Math.min(1, x.energy + 0.002);
    if (r(2) < 0.04 || x.hunger! >= faunaDiet1.need || x.thirst! >= faunaDiet1.need) x.state = "walk";
    x.speed = 0;
    return;
  }
  x.energy = Math.max(0, x.energy - 0.004);
  // Hungry, or thirsty with forage underfoot (moisture): graze here.
  if ((x.hunger! >= faunaDiet1.need || x.thirst! >= faunaDiet1.need) && foodScore(w, c, x, x.up) > 0.05) {
    x.state = "graze";
    return;
  }
  if (x.energy < 0.3 && !starving && r(3) < 0.2) {
    x.state = "rest";
    return;
  }
  // Water the animal perceives (fresh shore points within its senses).
  const water = x.thirst! >= faunaDiet1.need ? drinkNear(w, x.up, wildlifeConfig.perception[x.species])[0] : undefined;
  const step = cap.speed * wildlifeConfig.dt;
  const home = w.distance(x.up, x.home);
  let best: { f: V; score: number } | undefined;
  for (const [k, angle] of [0, -0.7, 0.7, -1.4, 1.4].entries()) {
    const f = turn(x.up, x.forward, angle + (r(10 + k) - 0.5) * 0.3);
    const ahead = w.travel({ up: x.up, forward: f }, Math.min(3, wildlifeConfig.perception[x.species])).up;
    let score = foodScore(w, c, x, ahead) - Math.abs(angle) * 0.05 + r(20 + k) * 0.2;
    if (water) score += 2 * dot(f, tangent(x.up, water.bank));
    else if (home > wildlifeConfig.range[x.species]) score += dot(f, tangent(x.up, x.home));
    if (!best || score > best.score) best = { f, score };
  }
  x.forward = best!.f;
  const to = w.travel({ up: x.up, forward: x.forward }, step);
  if (A.blocked(x.up, to.up, bodyRadius(x.species), cap, tick)) {
    x.forward = turn(x.up, x.forward, 0.9 + r(4));
    x.speed = 0;
    return;
  }
  x.up = to.up;
  x.forward = to.forward;
  x.speed = step / wildlifeConfig.dt;
  x.alt = A.relief.sample(x.up).height;
}
/** A landing a hungry or thirsty bird can perceive: water's edge or food (fauna-diet-1). */
function dietLanding(x: Wild, A: ReturnType<typeof authority>, w: ModelWorld, tick: number, c: DietContext): WildTarget | null {
  const sid = x.species as "finch" | "chough" | "gull";
  const range = Math.min(30, wildlifeConfig.perception[sid]);
  if (x.thirst! >= faunaDiet1.need) {
    const p = drinkNear(w, x.up, range, sid === "gull").find((q) => openSky(A, q.bank));
    if (p) return { up: p.bank, alt: A.relief.sample(p.bank).height, kind: "ground", ref: "" };
  }
  if (x.hunger! >= faunaDiet1.need && sid === "chough") {
    // A berry bush with fruit within sight: land beside it.
    for (const [k, d] of [8, 16, 24].entries())
      for (let j = 0; j < 8; j++) {
        const f = turn(x.up, x.forward, (j / 8) * Math.PI * 2 + random(w.seed, tick, x.id, 60 + k) * 0.5);
        const v = w.travel({ up: x.up, forward: f }, d).up;
        const bush = foodNear(w, v, 6).find((s) => s.kind === "berry-bush" && region(s.position) === c.region && unitsOf(c.food, s) > 0);
        if (!bush) continue;
        const spot = w.travel({ up: bush.position, forward: tangent(bush.position, x.up) }, 0.8).up;
        if (A.depth(spot) > 0 || !A.standable(spot, 0.1) || !openSky(A, spot)) continue;
        return { up: spot, alt: A.relief.sample(spot).height, kind: "ground", ref: "" };
      }
  }
  if (x.hunger! >= faunaDiet1.need && sid === "finch") {
    const here = A.relief.sample(x.up);
    if (here.land > 0.2 && here.forest < 0.3 && A.standable(x.up, 0.1) && openSky(A, x.up) && foodScore(w, c, x, x.up) > 0.05)
      return { up: x.up, alt: here.height, kind: "ground", ref: "" };
  }
  return null;
}

function habitatScore(w: ModelWorld, s: Species, v: V) {
  const g = geography(w.seed, w.model.geography);
  const hab = cellHabitats(g);
  return suitability(s, hab[locateCell(v)]);
}
const locateCell = (v: V) => locate(v);

function stepWalker(x: Wild, A: ReturnType<typeof authority>, w: ModelWorld, tick: number) {
  const s = spec(x.species);
  const cap = capsOf(s);
  const here = habitatScore(w, s, x.up);
  const r = (k: number) => random(w.seed, tick, x.id, k);
  // Grazers spend most of their time grazing and resting, and walk in
  // short bouts between feeding spots.
  if (x.state === "graze") {
    x.energy = Math.min(1, x.energy + 0.004 * here + 0.001);
    if (x.energy > 0.95 || here < 0.3) x.state = "walk";
    x.forward = turn(x.up, x.forward, (r(1) - 0.5) * 0.3);
    return;
  }
  if (x.state === "rest") {
    x.energy = Math.min(1, x.energy + 0.002);
    if (r(2) < 0.04) x.state = "walk";
    return;
  }
  x.energy = Math.max(0, x.energy - 0.004);
  if (x.energy < 0.8 && here >= 0.5) {
    x.state = "graze";
    return;
  }
  if (r(3) < 0.04) {
    x.state = "rest";
    return;
  }
  // Local choice: five headings, scored by the habitat 3 m ahead (its own
  // perception) and by its home range; blocked headings are skipped.
  const step = cap.speed * wildlifeConfig.dt;
  const home = w.distance(x.up, x.home);
  let best: { f: V; score: number } | undefined;
  for (const [k, angle] of [0, -0.7, 0.7, -1.4, 1.4].entries()) {
    const f = turn(x.up, x.forward, angle + (r(10 + k) - 0.5) * 0.3);
    const ahead = w.travel({ up: x.up, forward: f }, Math.min(3, wildlifeConfig.perception[x.species])).up;
    let score = habitatScore(w, s, ahead) - Math.abs(angle) * 0.05 + r(20 + k) * 0.2;
    if (home > wildlifeConfig.range[x.species]) score += dot(f, tangent(x.up, x.home));
    if (!best || score > best.score) best = { f, score };
  }
  x.forward = best!.f;
  const to = w.travel({ up: x.up, forward: x.forward }, step);
  if (A.blocked(x.up, to.up, bodyRadius(x.species), cap, tick)) {
    x.forward = turn(x.up, x.forward, 0.9 + r(4));
    x.speed = 0;
    return;
  }
  x.up = to.up;
  x.forward = to.forward;
  x.speed = step / wildlifeConfig.dt;
  x.alt = A.relief.sample(x.up).height;
}

// ------------------------------------------------------------- flight ----
type Flight = Extract<NonNullable<Species["locomotion"]>, { mode: "fly" }>;
function flightOf(sid: WildSpecies): Flight {
  const l = spec(sid).locomotion!;
  if (l.mode !== "fly") throw Error("not a bird");
  return l;
}
/** Updraft (m/s): slope lift where the wind meets rising ground, thermals over open land by day. */
function updraft(A: ReturnType<typeof authority>, w: ModelWorld, v: V, tick: number) {
  const angle = (w.seed % 360) * (Math.PI / 180) + tick / 900;
  const ref: V = Math.abs(v[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e = normal(cross(ref, v)),
    nth = cross(v, e);
  const wind = normal(mix(e, Math.cos(angle), nth, Math.sin(angle)));
  // Slope lift: ground rising downwind deflects the wind upward.
  const h0 = A.relief.sample(v).height;
  const h1 = A.relief.sample(w.travel({ up: v, forward: wind }, 6).up).height;
  const slope = Math.max(0, (h1 - h0) / 6);
  const lift = Math.min(3, wildlifeConfig.wind * slope * 2);
  const day = tick % 1200 < 720;
  const s = A.relief.sample(v);
  const thermal = day && s.land > 0 && s.forest < 0.4 ? 0.6 * (0.5 + 0.5 * s.mountain) : 0;
  return lift + thermal;
}
/** The lowest elevation a bird may occupy at a point (ground or canopy plus clearance). */
/** Tallest tree (m) above its base: trunks-3 tree scales are 0.62–1.0. */
const tallest = Math.max(...Object.values(treeShape).map((t) => t!.height));
function floorAt(A: ReturnType<typeof authority>, v: V, clearance: number, ignore?: string, alt = -Infinity) {
  const ground = groundAt(A, v);
  let floor = ground + clearance;
  // Trees only matter below the tallest possible canopy.
  if (alt > ground + tallest + clearance + 1) return floor;
  const R = A.relief.radius!;
  // M1: only trees whose canopy (≤ 2.29 m + 0.3 m) or trunk can reach the
  // point matter, so the query covers that disc exactly instead of the
  // generic obstacle box (same trees, same floor).
  for (const t of treesAround(A, v, floorReach)) {
    if (t.id === ignore) continue;
    const d = Math.acos(Math.min(1, dot(t.up, v))) * R;
    // Final approach (`ignore` set, no clearance): a small bird slips
    // through the edge of foliage but never through a trunk.
    if (clearance === 0 && ignore !== undefined) {
      if (d <= trunkRadius * (t.top - t.base) / treeShapeHeight + 0.15) floor = Math.max(floor, t.perch);
    } else if (d <= t.canopy + 0.3) floor = Math.max(floor, t.top + clearance);
  }
  return floor;
}
/** Farthest tree base (m) that can raise the floor: widest canopy at scale 1 plus 0.3 m. */
const floorReach = Math.max(...Object.values(treeShape).map((t) => t!.canopy)) + 0.3 + 1e-6;
/** Trees within `metres` of a point (exact disc), as `treesNear` shapes them. */
function treesAround(A: ReturnType<typeof authority>, v: V, metres: number): Tree[] {
  if (!A.flora) return [];
  const out: Tree[] = [];
  for (const o of A.flora.trees(v, metres)) {
    const shape = treeShape[o.asset];
    if (!shape) continue;
    out.push({
      id: o.id,
      up: o.up,
      base: o.height,
      top: o.height + shape.height * o.scale,
      perch: o.height + shape.perch * o.scale,
      canopy: shape.canopy * o.scale,
    });
  }
  return out;
}
/** Trunk capsule radius (catalog, 0.24 m at scale 1) per metre of tree height. */
const trunkRadius = 0.24;
const treeShapeHeight = 6.27469;

function stepBird(x: Wild, A: ReturnType<typeof authority>, w: ModelWorld, tick: number, fauna?: Fauna, diet?: DietContext) {
  const f = flightOf(x.species);
  const r = (k: number) => random(w.seed, tick, x.id, k);
  const sid = x.species as "finch" | "chough" | "gull";
  // ---- on the ground or a perch ----
  if (!airborne(x.state) && diet) {
    // fauna-diet-1: drink or feed where it stands; resting restores energy
    // only while fed and watered (no free energy).
    x.speed = 0;
    x.climb = 0;
    const drank = tryDrink(x, w, tick, diet);
    const relief = drank ? 0 : tryEat(x, w, tick, diet);
    if (relief > 0) {
      x.hunger = Math.max(0, x.hunger! - relief);
      moisten(x, relief);
      x.energy = Math.min(1, x.energy + 0.01);
    } else if (x.hunger! < 0.8 && x.thirst! < 0.8) x.energy = Math.min(1, x.energy + 0.004);
    const needy = x.hunger! >= faunaDiet1.need || x.thirst! >= faunaDiet1.need;
    // Leave when rested and fed, or to search when nothing here helps.
    if ((x.energy >= 0.95 && !needy) || (x.energy > 0.65 && r(1) < 0.03) || (needy && !relief && !drank && x.energy > 0.3 && r(5) < 0.1)) {
      x.state = "takeoff";
      x.target = null;
      x.forward = turn(x.up, x.forward, (r(2) - 0.5) * Math.PI);
      x.speed = 0.4 * f.speed;
      x.climb = wildlifeConfig.climb;
    }
    return;
  }
  if (!airborne(x.state)) {
    x.energy = Math.min(1, x.energy + (x.state === "graze" ? 0.012 : 0.008));
    x.speed = 0;
    x.climb = 0;
    if (x.energy >= 0.95 || (x.energy > 0.65 && r(1) < 0.03)) {
      x.state = "takeoff";
      x.target = null;
      x.forward = turn(x.up, x.forward, (r(2) - 0.5) * Math.PI);
      x.speed = 0.4 * f.speed;
      x.climb = wildlifeConfig.climb;
    }
    return;
  }
  // ---- decisions (once per tick, local perception only) ----
  const cost = { takeoff: 0.01, flap: 0.005, glide: 0.0015, soar: 0.0005, land: 0.003 } as Record<string, number>;
  x.energy = Math.max(0.05, x.energy - (cost[x.state] ?? 0.003));
  if (diet && x.state !== "land" && x.state !== "takeoff" && !x.target && (x.hunger! >= faunaDiet1.need || x.thirst! >= faunaDiet1.need) && x.age % 5 === 0) {
    const target = dietLanding(x, A, w, tick, diet);
    if (target) {
      x.target = target;
      x.state = "land";
    }
  }
  if (x.state !== "land" && x.state !== "takeoff" && (x.energy < 0.45 || x.age % 600 === 599)) {
    const target = chooseLanding(x, A, w, tick);
    if (target) {
      x.target = target;
      x.state = "land";
    }
  }
  let desired = x.forward;
  const homeDistance = w.distance(x.up, x.home);
  if (x.target) desired = tangent(x.up, x.target.up);
  else {
    desired = turn(x.up, x.forward, (r(3) - 0.5) * 0.8);
    if (homeDistance > wildlifeConfig.range[sid]) desired = normal(mix(desired, 1, tangent(x.up, x.home), 1.5));
  }
  const lift = updraft(A, w, x.up, tick);
  // Cruise heights exceed the tallest tree, so the ground alone sets them.
  const cruiseAlt = groundAt(A, x.up) + wildlifeConfig.cruise[sid];
  if (x.state !== "land") {
    if (x.state === "takeoff" && x.alt >= cruiseAlt - 0.4 * wildlifeConfig.cruise[sid]) x.state = "flap";
    else if (x.state !== "takeoff") {
      const sink = f.speed / f.glide;
      x.state = lift >= sink + 0.2 ? "soar" : x.alt < cruiseAlt - 1 || x.speed < 0.8 * f.speed ? "flap" : "glide";
    }
  }
  // ---- bounded flight dynamics ----
  const dt = wildlifeConfig.dt / wildlifeConfig.substeps;
  let refused = 0;
  for (let k = 0; k < wildlifeConfig.substeps; k++) {
    const toTarget = x.target ? w.distance(x.up, x.target.up) : Infinity;
    // Speed: thrust when flapping, drag toward a glide speed otherwise; the
    // landing approach slows down with the remaining distance.
    const want =
      x.state === "land" ? Math.max(0.6, Math.min(f.speed, toTarget * 0.9)) : x.state === "flap" || x.state === "takeoff" ? f.speed : 0.9 * f.speed;
    x.speed += Math.max(-3 * dt, Math.min(2 * dt, want - x.speed));
    // Turning radius: heading changes by at most v / r per second; in the
    // last 3 m of a landing the bird flares and hovers, pivoting freely.
    const flare = x.state === "land" && toTarget < 3;
    // Steer at the landing point every substep.
    if (x.target && toTarget > 1e-4) desired = tangent(x.up, x.target.up);
    const maxTurn = flare ? Math.PI : (Math.max(1, x.speed) / f.turnRadius) * dt;
    const side = dot(cross(x.up, x.forward), desired),
      ahead = dot(x.forward, desired);
    const angle = Math.atan2(side, ahead);
    x.forward = turn(x.up, x.forward, Math.max(-maxTurn, Math.min(maxTurn, angle)));
    // Vertical: lift ≈ weight × (v / v_cruise)², so below 35 % of cruise
    // speed the bird stalls and gravity accelerates it down; otherwise the
    // state sets the vertical speed within the glide polar.
    const sink = x.speed / f.glide;
    let vz: number;
    if (x.state === "land") {
      const time = Math.max(0.5, toTarget / Math.max(0.6, x.speed));
      vz = Math.max(-3, Math.min(1, (x.target!.alt - x.alt) / time));
    } else if (x.state === "takeoff" || x.state === "flap")
      vz = Math.max(-2, Math.min(wildlifeConfig.climb, 0.8 * (cruiseAlt - x.alt)));
    else if (x.state === "soar") vz = Math.min(1.5, lift - sink);
    else vz = -sink + lift;
    const ratio = x.speed / f.speed;
    if (x.state !== "land" && x.state !== "takeoff" && ratio < 0.35) vz = x.climb - wildlifeConfig.gravity * dt * (1 - (ratio / 0.35) ** 2);
    x.climb = vz;
    const next = w.travel({ up: x.up, forward: x.forward }, x.speed * dt);
    const alt = x.alt + vz * dt;
    // Authority: never below the ground, water surface or a canopy plus
    // clearance — except the final approach to its own landing point.
    const final = x.target && w.distance(next.up, x.target.up) < 1.5;
    const floor = floorAt(A, next.up, final ? 0 : Math.min(0.5, f.clearance), x.target?.ref, alt);
    if (alt < floor) {
      if (fauna) fauna.avoided++;
      // Go-around: an approach blocked twice in one tick is abandoned.
      if (x.state === "land" && ++refused >= 2) {
        x.target = null;
        x.state = "flap";
      }
      // Pull up and turn toward lower ground; the horizontal move is refused.
      x.climb = wildlifeConfig.climb;
      x.alt = Math.max(x.alt, floorAt(A, x.up, 0.3, x.target?.ref));
      x.forward = turn(x.up, x.forward, 0.6);
      if (x.state === "glide" || x.state === "soar") x.state = "flap";
      continue;
    }
    x.up = next.up;
    x.forward = next.forward;
    x.alt = alt;
    // Touchdown: within 0.8 m of the landing point and 0.6 m of its height.
    if (x.target && w.distance(x.up, x.target.up) <= 0.8 && Math.abs(x.alt - x.target.alt) <= 0.6) {
      const t = x.target;
      x.up = t.up;
      x.alt = t.alt;
      x.speed = 0;
      x.climb = 0;
      x.state = t.kind === "perch" ? "perch" : t.kind === "nest" ? "nest" : sid === "finch" ? "graze" : "rest";
      x.target = null;
      if (fauna) fauna.landings++;
      return;
    }
  }
  // A landing target that drifted out of perception is dropped.
  if (x.target && w.distance(x.up, x.target.up) > wildlifeConfig.perception[sid] * 1.5) {
    x.target = null;
    x.state = "flap";
  }
}

/** No canopy over a ground point (a ground landing needs open sky). */
const openSky = (A: ReturnType<typeof authority>, v: V) => floorAt(A, v, 0) <= groundAt(A, v) + 1e-6;

/** A landing point the bird can perceive (its home when in view). */
function chooseLanding(x: Wild, A: ReturnType<typeof authority>, w: ModelWorld, tick: number): WildTarget | null {
  const sid = x.species as "finch" | "chough" | "gull";
  const range = wildlifeConfig.perception[sid];
  if (w.distance(x.up, x.home) <= range && (sid !== "finch" || x.energy < 0.3)) {
    // A finch's home is its perch tree: name it so its own canopy is the target.
    const own = sid === "finch" ? treesNear(A, x.home, 0.5).find((t) => w.distance(t.up, x.home) < 0.05) : undefined;
    return { up: x.home, alt: x.homeAlt, kind: sid === "finch" ? "perch" : "nest", ref: own?.id ?? "home" };
  }
  if (sid === "finch") {
    // Feed on open grassland when hungry, otherwise perch on a tree.
    const here = A.relief.sample(x.up);
    if (x.energy < 0.35 && here.land > 0.2 && here.forest < 0.3 && A.standable(x.up, 0.1) && openSky(A, x.up))
      return { up: x.up, alt: here.height, kind: "ground", ref: "" };
    const trees = treesNear(A, x.up, Math.min(range, 20));
    let best: Tree | undefined,
      d = Infinity;
    for (const t of trees) {
      const dt = w.distance(x.up, t.up);
      if (dt < d && dt > 2) {
        d = dt;
        best = t;
      }
    }
    return best ? { up: best.up, alt: best.perch, kind: "perch", ref: best.id } : null;
  }
  // Chough: rocky or meadow ground ahead; gull: a dry shore point.
  for (const [k, distance] of [20, 35, 50].entries())
    for (let j = 0; j < 8; j++) {
      const f = turn(x.up, x.forward, (j / 8) * Math.PI * 2 + random(w.seed, tick, x.id, 40 + k) * 0.5);
      const v = w.travel({ up: x.up, forward: f }, Math.min(range, distance)).up;
      const s = A.relief.sample(v);
      if (s.land < 0.05 || A.depth(v) > 0 || !A.standable(v, 0.2) || !openSky(A, v)) continue;
      const ok = sid === "gull" ? s.land < 0.5 && s.height < 3 : s.mountain > 0.3 || ["scree", "ridge", "grass"].includes(s.kind);
      if (ok) return { up: v, alt: s.height, kind: "ground", ref: "" };
    }
  return null;
}

// ------------------------------------------------- checkpoint support ----
export function clean(x: Wild): Wild {
  return {
    id: x.id,
    species: x.species,
    up: roundV(normal(x.up)),
    forward: roundV(normal(x.forward)),
    alt: round(x.alt),
    speed: round(x.speed),
    climb: round(x.climb),
    energy: round(Math.max(0, Math.min(1, x.energy))),
    state: x.state,
    age: x.age,
    home: roundV(x.home),
    homeAlt: round(x.homeAlt),
    target: x.target && {
      up: roundV(x.target.up),
      alt: round(x.target.alt),
      kind: x.target.kind,
      ref: x.target.ref,
    },
    ...(x.hunger !== undefined ? { hunger: round(Math.max(0, Math.min(1, x.hunger))), thirst: round(Math.max(0, Math.min(1, x.thirst ?? 0))) } : {}),
    ...(x.reserve ? { reserve: { food: x.reserve.food, water: x.reserve.water, energy: x.reserve.energy } } : {}),
  };
}
const unitV = (v: unknown) =>
  Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && Math.abs(Math.hypot(...(v as number[])) - 1) < 1e-5;
const exactKeys = (o: object, keys: string) => Object.keys(o).sort().join(" ") === keys.split(" ").sort().join(" ");
/** Schema check of one entity (shape and ranges; positions by the caller). */
export function validWild(x: Wild) {
  return (
    !!x &&
    typeof x === "object" &&
    (exactKeys(x, "id species up forward alt speed climb energy state age home homeAlt target") ||
      (exactKeys(x, "id species up forward alt speed climb energy state age home homeAlt target hunger thirst") &&
        [x.hunger!, x.thirst!].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) ||
      (exactKeys(x, "id species up forward alt speed climb energy state age home homeAlt target hunger thirst reserve") &&
        [x.hunger!, x.thirst!].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
        validReserve(x.reserve, x.species))) &&
    /^(Ibex|Hare|Bird)-[1-9]\d*$/.test(x.id) &&
    wildSpecies.includes(x.species) &&
    (x.id.startsWith("Bird") === isBird(x.species)) &&
    unitV(x.up) &&
    unitV(x.forward) &&
    unitV(x.home) &&
    [x.alt, x.speed, x.climb, x.homeAlt].every((n) => Number.isFinite(n) && Math.abs(n) < 1e4) &&
    Number.isFinite(x.energy) &&
    x.energy >= 0 &&
    x.energy <= 1 &&
    wildStates.includes(x.state) &&
    (isBird(x.species) || !airborne(x.state)) &&
    Number.isSafeInteger(x.age) &&
    x.age >= 0 &&
    (x.target === null ||
      (typeof x.target === "object" &&
        exactKeys(x.target, "up alt kind ref") &&
        unitV(x.target.up) &&
        Number.isFinite(x.target.alt) &&
        ["perch", "nest", "ground"].includes(x.target.kind) &&
        typeof x.target.ref === "string" &&
        x.target.ref.length <= 32))
  );
}
export const validFauna = (f: Fauna) =>
  !!f &&
  exactKeys(f, "version next births deaths crossings landings avoided") &&
  f.version === "wildlife-1" &&
  [f.next, f.births, f.deaths, f.crossings, f.landings, f.avoided].every((n) => Number.isSafeInteger(n) && n >= 0);

/** Initial wildlife record of a world with `count` founders. */
export const faunaRecord = (count: number): Fauna => ({
  version: "wildlife-1",
  next: count,
  births: 0,
  deaths: 0,
  crossings: 0,
  landings: 0,
  avoided: 0,
});

/**
 * Wildlife turnover (planet level, after every region stepped): walkers
 * past their life span die; every `intervalTicks` an adult walker with
 * energy above 0.7 in a region below its species limit may have one young
 * beside it (deterministic lottery). Birds do not reproduce under species-2.
 */
export function wildlifeTurnover(regions: { id: Face; tick: number; seed: number; wildlife?: Wild[] }[], fauna: Fauna) {
  for (const r of regions) {
    if (!r.wildlife) continue;
    r.wildlife = r.wildlife.filter((x) => {
      const rep = spec(x.species).reproduction;
      if (rep.model === "sexual-lottery" && x.age >= rep.lifeSpanTicks) {
        fauna.deaths++;
        return false;
      }
      // fauna-diet-1: an animal whose energy ran out while starving or
      // dehydrated dies (counted with the other deaths).
      if (x.hunger !== undefined && x.energy <= 0 && (x.hunger >= 1 || (x.thirst ?? 0) >= 1)) {
        fauna.deaths++;
        return false;
      }
      return true;
    });
    for (const sid of ["ibex", "hare"] as const) {
      const rep = spec(sid).reproduction;
      if (rep.model !== "sexual-lottery" || r.tick % rep.intervalTicks) continue;
      // wildlife-1: rested adults (energy > 0.7). fauna-diet-1: energy no
      // longer regenerates for free, so a well-fed, watered adult qualifies.
      const fit = (x: Wild) => (x.hunger === undefined ? x.energy > 0.7 : x.energy > 0.3 && x.hunger < 0.3 && (x.thirst ?? 0) < 0.3);
      const adults = r.wildlife.filter((x) => x.species === sid && x.age >= rep.adultAgeTicks && fit(x));
      const total = regions.reduce((n, q) => n + (q.wildlife?.filter((x) => x.species === sid).length ?? 0), 0);
      if (adults.length < 2 || total >= spec(sid).populationLimit || r.wildlife.length >= wildlifeConfig.perRegion) continue;
      if (random(r.seed, r.tick, r.id + sid, 9) > 0.5) continue;
      const parent = adults[Math.floor(random(r.seed, r.tick, r.id + sid, 10) * adults.length)];
      parent.energy = round(parent.energy - 0.2);
      const id = (sid === "ibex" ? "Ibex-" : "Hare-") + ++fauna.next;
      fauna.births++;
      r.wildlife.push(
        // reserve-1: a newborn gets its own reserve once (never the parent's remainder).
        clean({ ...parent, id, age: 0, energy: 0.6, state: "rest", speed: 0, climb: 0, target: null, home: parent.up, homeAlt: parent.alt, ...(parent.reserve ? { reserve: grantReserve(sid) } : {}) }),
      );
    }
  }
}

/**
 * Largest distance (m) an entity of a species may move in one tick: its
 * walking speed, or its cruise flight speed plus the 1 m landing snap.
 */
export function wildMaxStep(sid: WildSpecies) {
  const l = spec(sid).locomotion!;
  return l.mode === "walk" ? l.speed * wildlifeConfig.dt : (l.speed + 2) * wildlifeConfig.dt + 1;
}

/** Region (face) that owns an entity. */
export const regionOf = (x: Wild): Face => region(x.up);
