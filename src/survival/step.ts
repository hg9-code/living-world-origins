// Authoritative survival step (Phase 12A-S2): survival-1, forage-1 and the
// deer part of fauna-diet-1, for worlds whose model names them (natural8).
// natural1–natural7 never reach this file (src/planet/simulation.ts keeps
// their code path byte-for-byte).
//
// Per actor and tick, in the region owner's deterministic actor order:
//   1. perception: plants with food roles and fresh water within the
//      senses' range become local objects (bearing, distance, hue only);
//   2. the base policy proposes (pinned Q-table + cognition brain; grazer
//      wander; orbit and survey walk ahead), forage-1 may override it;
//   3. the host validates the proposal (safety gate, reach, stock, region
//      ownership, carry limit, water safety) and applies its outcome;
//   4. every move of every policy is validated by the authoritative
//      terrain, water and collision rules (`authority.blocked`); with an
//      ecology `Life`, navigation's `authorize` applies as well;
//   5. physiology evolves with the survival-1 rates.
import type { ExperimentInput, SurvivalExperiment } from "./experiment";
import type { Actor, Region } from "../planet/simulation";
import { cross, dot, mix, normal, region, tangent, type V } from "../planet/geometry";
import { authority, type ModelWorld } from "../biosphere/authority";
import { walker } from "../biosphere/terrain";
import { characterShape } from "../biosphere/body";
import { advance, evolve, type Config, type ObjectState, type World } from "../simulation/world";
import { SensoryManager } from "../simulation/sensors";
import { validateAction } from "../safety";
import { choices, type Choice } from "../rl/policy";
import type { NPCObservation } from "../agent/protocol";
import type { ItemType } from "../transport/catalog";
import type { CargoEntry } from "../transport/vessels";
import { faunaDiet1, survival1, type EdibleItem } from "./rules";
import { foodNear, take, unitsOf, poolAt, graze, type FoodSource } from "./resources";
import { drinkHere, drinkNear, canDrink, heardWater, accessibleDrink, clearWaterLine, type DrinkPoint } from "./water";
import { addCarry, carryKg, foodUnits, mealOf, refuseCarry, removeCarry } from "./inventory";
import { band, cueOf, cues, forage, forage2, observe, remember, type ForageMemory, type Proposal } from "./forage";
import { navLimits, placeKind, tileOf, type CognitiveMap, type NavView, type Place } from "./navigate";
import { profileKind, reserveKg, useReserve } from "./reserve";

/** Survival state an actor carries in a survival-1 world. */
export type Survivor = Actor & { carry: CargoEntry[]; forage: ForageMemory };
export type SurvivalEvent = { tick: number; kind: string; entity: string; target: string; detail: string };
/** Per-region results of one tick, settled at planet level (ids, totals, stats). */
export type Ledger = {
  made: Record<string, number>;
  eaten: Record<string, number>;
  events: SurvivalEvent[];
  counts: Record<string, number>;
};
export const newLedger = (): Ledger => ({ made: {}, eaten: {}, events: [], counts: {} });
const count = (l: Ledger, k: string, n = 1) => (l.counts[k] = (l.counts[k] ?? 0) + n);
const event = (l: Ledger, e: SurvivalEvent) => {
  l.events.push(e);
  if (l.events.length > 64) l.events.splice(0, l.events.length - 64);
};
const round7 = (x: number) => Math.round(x * 1e7) / 1e7;
/** Placeholder id of an item created inside a region step (settled to `Item-n` at planet level). */
export const pendingId = "Item-pending";

const sensors = new SensoryManager();
const sight = 9;
const hearing = survival1.hearing;
/** Local object (tangent chart centred on the actor) for a world point. */
function chartPoint(w: ModelWorld, a: Actor, v: V) {
  const d = w.distance(a.up, v),
    side = cross(a.up, a.forward);
  const angle = Math.atan2(dot(side, v), dot(a.forward, v));
  return { x: d * Math.cos(angle), y: d * Math.sin(angle), d };
}
export type Perceived = { objects: ObjectState[]; plants: { s: FoodSource; o: ObjectState; units: number }[]; water: { o: ObjectState; id: string }[]; sightObjects?: ObjectState[]; drinkingPoint?: DrinkPoint };
/**
 * What an actor's senses can pick up: food plants and drinkable banks
 * within sight, and fresh water heard within hearing (river and lake
 * cells of the hydrology, beyond sight, so heard water is sound only).
 */
export function perceiveFood(w: ModelWorld, r: Region, a: Actor, fov = Math.PI): Perceived {
  const plants: Perceived["plants"] = [];
  for (const s of foodNear(w, a.up, sight)) {
    const units = unitsOf(r.food ?? [], s);
    const p = chartPoint(w, a, s.position);
    const tree = s.kind === "nut-tree";
    const hue = tree ? (units > 0 ? cues.nuts : cues.bareTree) : units > 0 ? cues.ripe : cues.bare;
    plants.push({ s, units, o: { kind: "plant", x: p.x, y: p.y, radius: 0.45, hue, sound: 0, nutrition: units > 0 ? s.nutrition : 0, toxicity: 0 } });
  }
  const water: Perceived["water"] = [];
  if (w.model.reserve && a.policy !== "grazer") {
    const drinkingPoint = accessibleDrink(w, a.up, survival1.drinkReach);
    const visual: ObjectState[] = [];
    const sound: ObjectState[] = [];
    for (const d of drinkNear(w, a.up, sight).slice(0, 12)) {
      if (visual.length >= 4) break;
      const p = chartPoint(w, a, d.bank);
      // Limit samples to the same field of view used by the local vision sensor.
      if (Math.abs(Math.atan2(p.y, p.x)) > fov / 2) continue;
      if (!clearWaterLine(w, a.up, d.water, characterShape(a.id).height - 0.15)) continue;
      const o: ObjectState = { kind: "water", x: p.x, y: p.y, radius: 0.6, hue: cues.water, sound: 0 };
      visual.push(o);
      water.push({ id: d.id, o });
    }
    for (const h of heardWater(w, a.up, hearing)) {
      if (sound.length >= 2) break;
      const p = chartPoint(w, a, h.at);
      sound.push({ kind: "water", x: p.x, y: p.y, radius: 0.6, hue: cues.water, sound: 0.8 });
    }
    const sightObjects = [...plants.map(({ o }) => o), ...visual];
    return { objects: [...sightObjects, ...sound], plants, water, sightObjects, drinkingPoint };
  }
  // Water at arm's length is seen and touched where the body stands.
  const here = drinkHere(w, a.up, survival1.drinkReach);
  for (const d of [...(here ? [here] : []), ...drinkNear(w, a.up, sight).slice(0, here ? 3 : 4)]) {
    const p = chartPoint(w, a, d.water);
    water.push({ id: d.id, o: { kind: "water", x: p.x, y: p.y, radius: 0.6, hue: cues.water, sound: 0.8 } });
  }
  if (!water.length)
    for (const h of heardWater(w, a.up, hearing).filter((h) => h.metres > sight).slice(0, 2)) {
      const p = chartPoint(w, a, h.at);
      water.push({ id: "heard:" + h.cell, o: { kind: "water", x: p.x, y: p.y, radius: 0.6, hue: cues.water, sound: 0.8 } });
    }
  return { objects: [...plants.map((x) => x.o), ...water.map((x) => x.o)], plants, water };
}

export type StepContext = {
  experiment?: SurvivalExperiment;
  w: ModelWorld;
  r: Region;
  config: Config;
  ledger: Ledger;
  /** The base policy's choice from a local observation (pinned: Q-table + brain). */
  base: (a: Actor, o: NPCObservation, local: World) => Choice;
  /** After the motor step (pinned: brain learning and path integration). */
  after?: (a: Actor, o: NPCObservation, local: World, baseChoice: Choice) => void;
  /** Ecology movement authorisation (Life worlds), applied after the terrain check. */
  authorize?: (a: Actor, proposed: number, reject?: (reason: string) => void) => number;
};
/** Result of validating and applying a survival proposal. */
type Outcome = { action: Choice; relief?: { need: "hunger" | "thirst"; amount: number }; memory: string; waterSource?: DrinkPoint; refusal?: string };

/** Validate and apply one proposal (the authoritative outcome; the policy never sees why). */
export function resolve(ctx: StepContext, a: Survivor, proposal: Proposal, seen: Perceived): Outcome {
  const { w, r, ledger: l } = ctx;
  const tick = r.tick;
  const grazer = a.policy === "grazer";
  if (proposal === "eat") {
    const meal = mealOf(a.carry);
    if (!meal || !validateAction({ kind: "eat" }, { material: "plant", entityClass: "inanimate", wouldIntentionallyHarm: false }).allowed)
      return refused(l, a, "eat", "nothing to eat", tick);
    removeCarry(a.carry, meal.id, 1);
    l.eaten[meal.type] = (l.eaten[meal.type] ?? 0) + 1;
    count(l, "meals");
    a.meals++;
    event(l, { tick, kind: "eat", entity: a.id, target: meal.id, detail: "1 " + meal.type });
    return { action: "consume", relief: { need: "hunger", amount: survival1.nutrition[meal.type as EdibleItem] }, memory: "eat" };
  }
  if (proposal === "harvest" || proposal === "consume") {
    // Deer: graze the cell's grass when there is any, else browse a bush.
    if (grazer) {
      const here = poolAt(w, r.biomass ?? [], a.up, "grass");
      if (here.amount > 0.05) {
        const d = faunaDiet1.species.deer;
        const eaten = graze(r.biomass!, here.cell, "grass", d.bite, tick);
        if (eaten > 0) {
          count(l, "grazed");
          a.meals++;
          event(l, { tick, kind: "graze", entity: a.id, target: "cell:" + here.cell, detail: "grass " + eaten.toFixed(3) });
          return { action: "consume", relief: { need: "hunger", amount: d.relief * (eaten / d.bite) }, memory: "graze" };
        }
      }
    }
    // The nearest observed plant within reach in this region (same order
    // as the senses report it; nothing outside perception is a target).
    const target = seen.plants
      .filter((x) => w.distance(a.up, x.s.position) <= survival1.harvestReach)
      .sort((x, y) => w.distance(a.up, x.s.position) - w.distance(a.up, y.s.position) || (x.s.id < y.s.id ? -1 : 1))[0];
    if (!target) return refused(l, a, "harvest", "no plant within reach", tick);
    const cue = cueOf(target.o.hue);
    if (!validateAction({ kind: "harvest" }, { material: "plant", entityClass: "flora", wouldIntentionallyHarm: false }).allowed)
      return refused(l, a, "harvest", "safety", tick);
    if (region(target.s.position) !== r.id) {
      if (!grazer) remember(a.forage, cue, false);
      return refused(l, a, "harvest", "plant in another region", tick);
    }
    if (!grazer) {
      const why = refuseCarry(a.carry, target.s.item, survival1.harvestUnits, reserveKg(a.reserve, profileKind(a)));
      if (why) return refused(l, a, "harvest", why, tick);
    }
    const got = take(r.food!, target.s, survival1.harvestUnits, tick);
    if (!grazer) remember(a.forage, cue, got > 0);
    if (!got) return refused(l, a, "harvest", "no food left on " + target.s.id, tick);
    count(l, grazer ? "browsed" : "harvests");
    if (grazer) {
      a.meals++;
      event(l, { tick, kind: "browse", entity: a.id, target: target.s.id, detail: got + " " + target.s.item });
      return { action: "consume", relief: { need: "hunger", amount: target.s.nutrition * got }, memory: "browse" };
    }
    addCarry(a.carry, a.id, target.s.item as ItemType, got, () => pendingId);
    l.made[target.s.item] = (l.made[target.s.item] ?? 0) + got;
    event(l, { tick, kind: "harvest", entity: a.id, target: target.s.id, detail: got + " " + target.s.item });
    a.forage.food = [round7(a.up[0]), round7(a.up[1]), round7(a.up[2])];
    a.forage.blocks = 0;
    if (a.forage.map) relieved(w, a.forage.map, a.up, placeKind.food, tick);
    return { action: "interact", memory: "harvest" };
  }
  if (proposal === "drink") {
    if (!validateAction({ kind: "drink" }, { material: "water", entityClass: "inanimate", wouldIntentionallyHarm: false }).allowed)
      return refused(l, a, "drink", "safety", tick);
    const points = drinkNear(w, a.up, survival1.drinkReach);
    const p = w.model.reserve && a.policy !== "grazer"
      ? accessibleDrink(w, a.up, survival1.drinkReach)
      : points.find((x) => canDrink(w, a.up, x, survival1.drinkReach).ok) ?? drinkHere(w, a.up, survival1.drinkReach);
    if (!p) return refused(l, a, "drink", points.length ? "unsafe water" : "no fresh water within reach", tick);
    count(l, "drinks");
    a.meals++;
    event(l, { tick, kind: "drink", entity: a.id, target: p.id, detail: (p.depth).toFixed(2) + " m" });
    a.forage.water = [round7(a.up[0]), round7(a.up[1]), round7(a.up[2])];
    a.forage.blocks = 0;
    if (a.forage.map) relieved(w, a.forage.map, a.up, placeKind.water, tick);
    return { action: "drink", relief: { need: "thirst", amount: survival1.hydration }, memory: "drink", waterSource: p };
  }
  return { action: proposal, memory: proposal };
}
// ------------------------------------------- forage-2 memory (host side) ----
// Idealised path integration of the actor's own body: positions are kept in
// its private memory; the decision only ever gets bearings and bands.
const pt = (v: readonly number[]): [number, number, number] => [round7(v[0]), round7(v[1]), round7(v[2])];
/** Remember a place (merged with a remembered one of the same kind within `navLimits.merge` m). */
export function notePlace(w: ModelWorld, m: CognitiveMap, at: V, kind: Place[0], tick: number) {
  const near = m.places.find((p) => p[0] === kind && w.distance(at, [p[1], p[2], p[3]]) < (kind === placeKind.barrier ? 2 : navLimits.merge));
  if (near) {
    near[4] = Math.min(255, near[4] + 1);
    near[5] = tick;
  } else m.places.push([kind, ...pt(at), 1, tick]);
  if (m.places.length > navLimits.places) {
    // Forget the least recently used place.
    let oldest = 0;
    for (let i = 1; i < m.places.length; i++) if (m.places[i][5] < m.places[oldest][5]) oldest = i;
    m.places.splice(oldest, 1);
  }
}
/** A need was relieved here: remember the place and end the pursuit. */
function relieved(w: ModelWorld, m: CognitiveMap, at: V, kind: Place[0], tick: number) {
  notePlace(w, m, at, kind, tick);
  m.loops = 0;
  m.pursuit = 0;
  m.follow = 0;
  m.escape = 0;
  m.goal = null;
  m.trail = [];
}
/** Sample its own position into the trail and the walked-ground memory. */
function walked(a: Actor, m: CognitiveMap, R: number, tick: number) {
  if (tick % navLimits.sample) return;
  const k = tileOf(a.up, R);
  const i = m.tiles.indexOf(k);
  if (i >= 0) m.tiles.splice(i, 1);
  m.tiles.push(k);
  if (m.tiles.length > navLimits.tiles) m.tiles.splice(0, m.tiles.length - navLimits.tiles);
  if (m.pursuit > 0) {
    m.trail.push(pt(a.up));
    if (m.trail.length > navLimits.trail) m.trail.splice(0, m.trail.length - navLimits.trail);
  } else m.trail = [];
}
/** Heading rotated by `angle` (positive: towards its left). */
const rotated = (a: Actor, angle: number) => normal(mix(a.forward, Math.cos(angle), cross(a.up, a.forward), Math.sin(angle)));
/** Its own memory as bearings and distance bands (no coordinates reach the decision). */
export function navView(w: ModelWorld, a: Actor, m: CognitiveMap): NavView {
  const rel = (v: readonly number[]) => {
    const p = chartPoint(w, a, v as V);
    return { bearing: Math.atan2(p.y, p.x), distanceBand: band(p.d), d: p.d };
  };
  const of = (kind: Place[0]) =>
    m.places
      .filter((p) => p[0] === kind)
      .map((p) => ({ ...rel([p[1], p[2], p[3]]), uses: p[4] }))
      .sort((x, y) => x.d - y.d || y.uses - x.uses);
  const strip = <T extends { d: number }>(xs: T[]) => xs.map(({ d: _d, ...x }) => (void _d, x));
  const barriers = of(placeKind.barrier).filter((x) => x.d < 20);
  // Loop: barely moved over the last 80 ticks, or little over 160, while pursuing a need.
  const n = m.trail.length;
  const span = navLimits.trail >> 1;
  const stuck =
    m.pursuit >= span * navLimits.sample &&
    ((n >= span && w.distance(m.trail[n - span], a.up) < navLimits.loopMetres) ||
      (n === navLimits.trail && w.distance(m.trail[0], a.up) < 2 * navLimits.loopMetres));
  // Least-walked of eight directions: walked tiles 4 m and 8 m ahead, and
  // remembered barriers near the way, count against a direction; ties go
  // to the smallest turn.
  const seen = new Set(m.tiles);
  let novel = 0,
    best = Infinity;
  for (let k = 0; k < 8; k++) {
    const angle = k <= 4 ? (k * Math.PI) / 4 : ((k - 8) * Math.PI) / 4;
    const f = rotated(a, angle);
    let score = 0;
    for (const d of [4, 8]) if (seen.has(tileOf(w.travel({ up: a.up, forward: f }, d).up, w.radius))) score++;
    const mid = w.travel({ up: a.up, forward: f }, 5).up;
    if (m.places.some((p) => p[0] === placeKind.barrier && w.distance(mid, [p[1], p[2], p[3]]) < 4)) score += 2;
    score += Math.abs(angle) * 0.01;
    if (score < best) {
      best = score;
      novel = angle;
    }
  }
  return {
    water: strip(of(placeKind.water).slice(0, 3)),
    food: strip(of(placeKind.food).slice(0, 3)),
    barriers: strip(barriers.slice(0, 3)).map(({ uses: _u, ...x }) => (void _u, x)),
    goal: m.goal ? (({ d: _d, ...x }) => (void _d, x))(rel(m.goal)) : null,
    stuck,
    novel,
  };
}

function refused(l: Ledger, a: Actor, kind: string, why: string, tick: number): Outcome {
  count(l, "refused");
  event(l, { tick, kind: "refused:" + kind, entity: a.id, target: "", detail: why.slice(0, 64) });
  return { action: "stop", memory: kind + " refused", refusal: why };
}

/**
 * Validated displacement (m) of a body walking `proposed` metres along its
 * heading: 0 when the terrain, water or a solid blocks it.
 */
export function validateMove(w: ModelWorld, a: Actor, proposed: number, ctx?: StepContext, reject?: (reason: string) => void) {
  const deny = (reason: string) => {
    reject?.(reason);
    return 0;
  };
  if (!Number.isFinite(proposed) || Math.abs(proposed) > survival1.step + 1e-9) return deny("invalid-distance");
  if (!proposed) return 0;
  if (!validateAction({ kind: "move" }).allowed) return deny("safety");
  const end = w.travel(a, proposed).up;
  const cap = a.policy === "grazer" ? { ...walker, slope: 38 } : walker;
  const hit = authority(w).blocked(a.up, end, characterShape(a.id).radius, cap, ctx?.r.tick ?? 0);
  if (hit) return deny(hit.reason);
  return ctx?.authorize ? ctx.authorize(a, proposed, reject) : proposed;
}

function locomotionSense(w: ModelWorld, a: Actor, tick: number): NonNullable<ExperimentInput["locomotion"]> {
  const A = authority(w);
  const side = cross(a.up, a.forward);
  const radius = characterShape(a.id).radius;
  const probe = (heading: number) => w.travel({
    up: a.up, forward: tangent(a.up, mix(a.forward, Math.cos(heading), side, Math.sin(heading))),
  }, survival1.step).up;
  const forward = probe(0);
  const blocked = (end: V) => !!A.blocked(a.up, end, radius, walker, tick);
  return {
    slope: Math.atan2(A.relief.sample(forward).height - A.relief.sample(a.up).height, survival1.step),
    blocked: [blocked(probe(Math.PI / 4)), blocked(forward), blocked(probe(-Math.PI / 4))],
  };
}

/** One survival-1 tick of a non-held actor (any policy). Returns the distance walked. */
export function stepActor(ctx: StepContext, a: Survivor): number {
  const { w, r, config } = ctx;
  // reserve-1 (natural11): in a critical state the actor uses its own
  // finite reserve (plant ration, water skin, body energy), only as much as
  // brings the need back just past its threshold; it never refills.
  if (a.reserve && a.vitals.health > 0) {
    const u = useReserve(a.reserve, a.vitals);
    if (u.used.length) {
      a.reserve = u.reserve;
      a.vitals = { ...a.vitals, hunger: u.hunger, thirst: u.thirst, energy: u.energy };
      for (const e of u.used) {
        count(ctx.ledger, "reserve-" + e.need);
        event(ctx.ledger, { tick: r.tick, kind: "reserve", entity: a.id, target: e.need, detail: e.amount.toFixed(4) });
      }
    }
  }
  const seen = perceiveFood(w, r, a, config.fov);
  const local: World = {
    tick: r.tick - 1,
    seed: r.seed,
    x: 0,
    y: 0,
    objects: seen.objects,
    physiology: a.vitals,
    body: { ...a.body, orientation: 0 },
    contacts: a.contacts,
    warning: null,
  };
  const o = sensors.read(local, config, undefined, seen.sightObjects);
  const baseChoice = ctx.base(a, o, local);
  const recall = (site: [number, number, number] | null) => {
    if (!site) return null;
    const p = chartPoint(w, a, site);
    return { bearing: Math.atan2(p.y, p.x), distanceBand: band(p.d) };
  };
  const o2 = observe(o, { food: foodUnits(a.carry), kg: carryKg(a.carry) }, { water: recall(a.forage.water), food: recall(a.forage.food) }, seen.sightObjects && !!seen.drinkingPoint);
  // Deer rest until recovered once exhausted (no free energy: resting
  // still costs food and water).
  const deer = a.policy === "grazer";
  const map = a.forage.map;
  let proposal: Proposal;
  let loop = false;
  if (map) {
    // forage-2: its own memory first (path integration), then the decision
    // from bearings and bands only; the host anchors an escape as a point
    // and records a barrier where the body sensed a loop.
    walked(a, map, w.radius, r.tick);
    const view = navView(w, a, map);
    const f = forage2(o2, a.forage, baseChoice, deer, view);
    proposal = f.proposal;
    if (f.nav?.loop) {
      loop = true;
      notePlace(w, map, a.up, placeKind.barrier, r.tick);
      map.trail = [];
      count(ctx.ledger, "loops");
      event(ctx.ledger, { tick: r.tick, kind: "loop", entity: a.id, target: "", detail: f.goal + " escape " + map.escape });
    }
    if (f.nav?.escape !== undefined) map.goal = pt(w.travel({ up: a.up, forward: rotated(a, f.nav.escape) }, 12).up);
    else if (map.escape === 0) map.goal = null;
  } else proposal = forage(o2, a.forage, baseChoice, deer).proposal;
  if (deer && (a.vitals.energy < 0.3 || (a.action === "rest" && a.vitals.energy < 0.7)) && Math.max(a.vitals.hunger, a.vitals.thirst) < survival1.critical)
    proposal = "rest";
  // A hungry deer grazes the grass under its feet (its own local sense).
  else if (deer && a.vitals.hunger >= survival1.needThreshold && a.vitals.hunger >= a.vitals.thirst && poolAt(w, r.biomass ?? [], a.up, "grass").amount > 0.05)
    proposal = "harvest";
  const experiment = ctx.experiment?.actor === a.id && !deer ? ctx.experiment : undefined;
  if (experiment) proposal = experiment.choose({
    observation: o2, baseline: proposal, q1: baseChoice, recovering: loop || !!map?.escape,
    ...(experiment.locomotion ? { locomotion: locomotionSense(w, a, r.tick) } : {}),
    personalReserve: a.reserve && [
      Number(a.reserve.food > 0) + Number(a.reserve.food >= 0.1),
      Number(a.reserve.water > 0) + Number(a.reserve.water >= 0.1),
      Number(a.reserve.energy > 0) + Number(a.reserve.energy >= 0.1),
    ],
  });
  const profile = experiment?.locomotion;
  const motorStart = profile ? performance.now() : 0;
  if (experiment && proposal !== "harvest" && proposal !== "eat" && !choices.includes(proposal))
    throw new Error("Invalid survival experiment action");
  const out = resolve(ctx, a, proposal, seen);
  a.action = out.action;
  if (out.relief) local.physiology = { ...a.vitals, [out.relief.need]: Math.max(0, a.vitals[out.relief.need] - out.relief.amount) };
  const motor = out.action === "consume" || out.action === "drink" ? "interact" : out.action;
  // Perceived plants and water are not obstacles of the motor step: the
  // authoritative world decides collisions (berry bushes have none; trunks,
  // rocks, logs, slopes and water do), checked below.
  const interacted = out.action !== "stop" && (proposal === "harvest" || proposal === "eat" || proposal === "drink");
  local.objects = [];
  advance(local, motor, config);
  if (interacted) local.contacts = [...local.contacts, "interaction"];
  // The local chart's step is only a proposal: the world decides.
  const proposed = local.body.direction * survival1.step;
  let reason = out.refusal ?? null;
  const start = profile ? performance.now() : 0;
  const accepted = validateMove(w, a, proposed, ctx, profile ? (why) => { reason = why; } : undefined);
  const validationMs = profile ? performance.now() - start : 0;
  if (proposed !== 0 && accepted === 0) {
    local.body = { ...local.body, direction: 0, speed: 0, balanced: true };
    local.contacts = ["ground", "blocked"];
  }
  experiment?.record({
    proposal, accepted: !out.memory.endsWith(" refused") && (!proposed || !!accepted),
    blocked: !!proposed && !accepted, loop, physiology: local.physiology,
    ...(profile ? { diagnostic: {
      motor: out.action, reason, headingDelta: local.body.orientation,
      movedMetres: Math.abs(accepted), proposedMetres: Math.abs(proposed), validationMs, motorMs: start - motorStart,
    } } : {}),
    reserve: a.reserve && { ...a.reserve },
    drinking: {
      reachable: seen.sightObjects ? !!seen.drinkingPoint : undefined,
      natural: proposal === "drink" && out.action === "drink" && local.physiology.thirst < o2.physiology.thirst,
      thirstBefore: o2.physiology.thirst,
      movedMetres: Math.abs(accepted),
      proposedMetres: Math.abs(proposed),
      source: out.waterSource && { id: out.waterSource.id, position: out.waterSource.water },
      result: out.memory,
    },
  });
  ctx.after?.(a, o, local, baseChoice);
  a.vitals = local.physiology;
  a.contacts = local.contacts;
  a.body = local.body;
  const angle = local.body.orientation;
  a.forward = normal(mix(a.forward, Math.cos(angle), cross(a.up, a.forward), Math.sin(angle)));
  a.previous = o.vision[0]?.bearing ?? null;
  a.memory.push(out.memory.slice(0, 24));
  return accepted;
}

/** A passenger or guided walker (moved by the transport rules): it may eat what it carries. */
export function stepHeld(ctx: StepContext, a: Survivor) {
  a.action = "rest";
  let vitals = a.vitals;
  if (a.vitals.hunger >= survival1.eatThreshold && mealOf(a.carry)) {
    const out = resolve(ctx, a, "eat", { objects: [], plants: [], water: [] });
    if (out.relief) {
      vitals = { ...vitals, hunger: Math.max(0, vitals.hunger - out.relief.amount) };
      a.action = "consume";
    }
  }
  a.vitals = evolve(vitals, ctx.config, a.action === "consume" ? "interact" : "rest");
}
