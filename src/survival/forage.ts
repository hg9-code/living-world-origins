// forage-1 (Phase 12A-S2): local survival goals over the base policy.
//
// Input: one actor's survival observation (version 2, below) — what its own
// senses report this tick — and its own foraging memory. Output: a bounded
// proposal (`harvest`, `eat`, `drink`, a motor action or the base policy's
// choice). The host validates every proposal (src/survival/actions.ts):
// a refused proposal changes nothing.
//
// What the layer never gets: coordinates, resource ids, stocks, maps,
// routes or the host's food index. It sees bearings, distance bands,
// angular sizes and hues (ripeness cue) of the plants and water its vision
// reports, water sounds, its own physiology and a summary of what it
// carries. Which plant cues are worth harvesting is learned from its own
// harvest outcomes (tries / yields per hue cue, a Beta(1, 1) estimate);
// recognising water by its sound and colour is innate.
//
// This is a rule layer, explicitly versioned, not a trained policy: the
// pinned Q-table and the cognition brain keep choosing whenever no need is
// pressing (and explore when nothing useful is perceived).
import type { NPCObservation, VisualFeature } from "../agent/protocol";
import type { Choice } from "../rl/policy";
import { survival1 } from "./rules";
import { emptyMap, navigate, navLimits, type CognitiveMap, type NavResult, type NavView } from "./navigate";

/** Observation version 2: the version 1 senses plus a summary of carried food. */
export type Recall = Readonly<{ bearing: number; distanceBand: 0 | 1 | 2 | 3 }>;
export type SurvivalObservation = Readonly<
  Omit<NPCObservation, "version"> & {
    version: 2;
    waterAtHand?: boolean;
    carry: Readonly<{ food: number; kg: number }>;
    /**
     * Its own memory of where it last drank and harvested, as a bearing and
     * a coarse distance band (< 2 m, < 5 m, < 20 m, farther): idealised path
     * integration, the same model as the cognition brain's place memory.
     */
    recall: Readonly<{ water: Recall | null; food: Recall | null }>;
  }
>;
export function observe(o: NPCObservation, carry: { food: number; kg: number }, recall: SurvivalObservation["recall"] = { water: null, food: null }, waterAtHand?: boolean): SurvivalObservation {
  const { version: _v, ...rest } = o;
  void _v;
  return Object.freeze({ ...rest, version: 2, ...(waterAtHand === undefined ? {} : { waterAtHand }), carry: Object.freeze({ ...carry }), recall: Object.freeze({ ...recall }) });
}
export const band = (m: number): Recall["distanceBand"] => (m < 2 ? 0 : m < 5 ? 1 : m < 20 ? 2 : 3);
/** Visual cue hues (what a plant or water looks like; nothing else is shown). */
export const cues = Object.freeze({ ripe: 0.32, bare: 0.22, nuts: 0.12, bareTree: 0.18, water: 0.56 });
export const cueOf = (hue: number) => Math.round(hue * 100);
/**
 * Foraging memory: per hue cue [cue, harvest tries, harvests that yielded
 * food] (at most 6 cues), the ticks left of a detour after the way to
 * a goal was blocked (positive: obstacle kept on the right while going
 * round it to the left, negative: mirrored), and how many obstacle
 * episodes in a row it met (each new episode tries the other side, twice
 * as long every second time: a bounded bug-style boundary following from
 * touch alone; reset by a drink or a harvest).
 */
export type ForageMemory = {
  cues: [number, number, number][];
  detour: number;
  blocks: number;
  /** Where it last drank and last harvested (its own path integration; never shown to the policy as coordinates). */
  water: [number, number, number] | null;
  food: [number, number, number] | null;
  /** forage-2 (natural9, S2R) only: its private cognitive spatial memory. */
  map?: CognitiveMap;
};
export const memoryLimit = 6;
export const detourTicks = 20;
export const maxBlocks = 15;
/** Detour length after the n-th block in a row (20, 20, 40, 40, 80, 80, 160…). */
export const detourOf = (blocks: number) => detourTicks * 2 ** Math.min(3, (Math.max(1, blocks) - 1) >> 1);
export const maxDetour = detourOf(maxBlocks);
export const emptyMemory = (forage2 = false): ForageMemory =>
  forage2 ? { cues: [], detour: 0, blocks: 0, water: null, food: null, map: emptyMap() } : { cues: [], detour: 0, blocks: 0, water: null, food: null };
export function cueValue(m: ForageMemory, cue: number) {
  const e = m.cues.find((x) => x[0] === cue);
  return e ? (e[2] + 1) / (e[1] + 2) : 0.5;
}
/** Record a harvest attempt on a cue (the oldest cue is forgotten past the limit). */
export function remember(m: ForageMemory, cue: number, yielded: boolean) {
  const i = m.cues.findIndex((x) => x[0] === cue);
  const e: [number, number, number] = i < 0 ? [cue, 0, 0] : m.cues.splice(i, 1)[0];
  e[1] = Math.min(255, e[1] + 1);
  e[2] = Math.min(e[1], e[2] + (yielded ? 1 : 0));
  m.cues.push(e);
  if (m.cues.length > memoryLimit) m.cues.splice(0, m.cues.length - memoryLimit);
}
export type Proposal = Choice | "harvest" | "eat";
export type Goal = "none" | "eat" | "food" | "water" | "rest";
/** Within reach: angular size of a 0.45 m plant at ≤ 1 m, of a 0.6 m water edge at ≤ 1.2 m. */
const plantReach = 2 * Math.asin(0.45 / survival1.harvestReach) - 1e-9;
const waterReach = 2 * Math.asin(Math.min(1, 0.6 / survival1.drinkReach)) - 1e-9;
const isWater = (f: VisualFeature) => cueOf(f.hue) === cueOf(cues.water);
const steer = (angle: number): Choice => (Math.abs(angle) < 0.4 ? "move" : angle > 0 ? "left" : "right");
const nearest = (a: VisualFeature, b: VisualFeature) => a.distanceBand - b.distanceBand || b.angularSize - a.angularSize || a.bearing - b.bearing;

/**
 * The forage-1 proposal for this tick. `base` is the base policy's choice;
 * `instinct` marks animals (deer), which know their food without learning.
 */
export function forage(o: SurvivalObservation, memory: ForageMemory, base: Choice, instinct = false): { proposal: Proposal; goal: Goal } {
  const r = decideForage(o, memory, base, instinct);
  // Blocked on the way to a goal: turn away and walk a short detour
  // before steering at the goal again (no map: just its own body sense).
  if (r.goal === "food" || r.goal === "water") {
    const turn = (left: boolean): Choice => (left ? "left" : "right");
    if (o.touch.includes("blocked")) {
      // Already following an obstacle: keep it on the same side.
      if (memory.detour !== 0) return { proposal: turn(memory.detour > 0), goal: r.goal };
      // A new obstacle episode: the other side each time, longer every second time.
      memory.blocks = Math.min(maxBlocks, memory.blocks + 1);
      const left = memory.blocks % 2 === 1;
      memory.detour = left ? detourOf(memory.blocks) : -detourOf(memory.blocks);
      return { proposal: turn(left), goal: r.goal };
    }
    if (memory.detour !== 0 && r.proposal !== "harvest" && r.proposal !== "drink") {
      const left = memory.detour > 0;
      memory.detour += left ? -1 : 1;
      // Follow the obstacle: every 4th tick lean back towards it (the goal side).
      const since = detourOf(memory.blocks) - Math.abs(memory.detour);
      return { proposal: since % 4 === 3 ? turn(!left) : "move", goal: r.goal };
    }
  } else {
    memory.detour = 0;
    memory.blocks = 0;
  }
  return r;
}
function decideForage(o: SurvivalObservation, memory: ForageMemory, base: Choice, instinct: boolean): { proposal: Proposal; goal: Goal } {
  const p = o.physiology;
  const blocked = o.touch.includes("blocked");
  // Searching without a cue: walk straight (a long, mostly straight search
  // covers new ground), turning only when blocked or every 150 ticks.
  const explore = (): Choice => (blocked ? "left" : o.tick % 150 === 0 ? "right" : "move");
  if (o.waterAtHand && p.thirst >= navLimits.scout && p.thirst >= p.hunger) return { proposal: "drink", goal: "water" };
  if (p.hunger >= survival1.eatThreshold && o.carry.food > 0) return { proposal: "eat", goal: "eat" };
  const need = Math.max(p.hunger, p.thirst);
  if (p.energy < survival1.spent || (p.energy < survival1.exhausted && need < survival1.critical)) return { proposal: "rest", goal: "rest" };
  if (need < survival1.needThreshold) {
    // No pressing need: the base policy chooses. Its interaction choices
    // become the matching validated proposals when something it has
    // learned to be food (or water) is within reach; otherwise it looks
    // elsewhere (as the cognition brain does for distant cues).
    if (base === "consume") {
      const near = o.vision.some((f) => !isWater(f) && f.angularSize >= plantReach && cueValue(memory, cueOf(f.hue)) >= 0.3);
      return { proposal: near ? "harvest" : "left", goal: "none" };
    }
    if (base === "drink") return { proposal: (o.waterAtHand ?? o.vision.some((f) => isWater(f) && f.angularSize >= waterReach)) ? "drink" : "left", goal: "none" };
    return { proposal: base, goal: "none" };
  }
  if (p.hunger >= p.thirst) {
    const plants = o.vision
      .filter((f) => !isWater(f) && (instinct ? cueOf(f.hue) === cueOf(cues.ripe) : cueValue(memory, cueOf(f.hue)) >= 0.3))
      .sort(nearest);
    const f = plants[0];
    if (f) {
      if (f.angularSize >= plantReach) return { proposal: "harvest", goal: "food" };
      return { proposal: blocked ? "left" : steer(f.bearing), goal: "food" };
    }
    const back = o.recall.food;
    if (back && back.distanceBand > 0) return { proposal: blocked ? "left" : steer(back.bearing), goal: "food" };
    return { proposal: explore(), goal: "food" };
  }
  const water = o.vision.filter(isWater).sort(nearest)[0];
  if (water) {
    if (water.angularSize >= waterReach) return { proposal: "drink", goal: "water" };
    return { proposal: blocked ? "left" : steer(water.bearing), goal: "water" };
  }
  const sound = o.hearing[0];
  if (sound) return { proposal: blocked ? "left" : steer(sound.bearing), goal: "water" };
  const back = o.recall.water;
  if (back && back.distanceBand > 0) return { proposal: blocked ? "left" : steer(back.bearing), goal: "water" };
  return { proposal: explore(), goal: "water" };
}

/**
 * forage-2 (natural9, Phase 12A-S2R): the same needs, cues and validated
 * proposals as forage-1, with movement from its own cognitive memory
 * (`navigate`): remembered drinking and harvest places before heard water,
 * the least-walked direction when nothing is known, one wall-following
 * side per pursuit, and an escape when its own body senses a loop. `view`
 * holds bearings and distance bands only.
 */
export function forage2(o: SurvivalObservation, memory: ForageMemory, base: Choice, instinct: boolean, view: NavView): { proposal: Proposal; goal: Goal; nav?: NavResult } {
  const m = memory.map!;
  const p = o.physiology;
  const calm = () => {
    m.pursuit = 0;
    m.follow = 0;
    m.escape = 0;
  };
  if (o.waterAtHand && p.thirst >= navLimits.scout && p.thirst >= p.hunger) return { proposal: "drink", goal: "water" };
  if (p.hunger >= survival1.eatThreshold && o.carry.food > 0) return { proposal: "eat", goal: "eat" };
  const need = Math.max(p.hunger, p.thirst);
  if (p.energy < survival1.spent || (p.energy < survival1.exhausted && need < survival1.critical)) return { proposal: "rest", goal: "rest" };
  // Knowing no drinking place yet, it starts looking for water earlier.
  const thirsty = p.thirst >= (view.water.length ? survival1.needThreshold : navLimits.scout);
  const hungry = p.hunger >= survival1.needThreshold;
  if (!thirsty && !hungry) {
    calm();
    if (base === "consume") {
      const near = o.vision.some((f) => !isWater(f) && f.angularSize >= plantReach && cueValue(memory, cueOf(f.hue)) >= 0.3);
      return { proposal: near ? "harvest" : "left", goal: "none" };
    }
    if (base === "drink") return { proposal: (o.waterAtHand ?? o.vision.some((f) => isWater(f) && f.angularSize >= waterReach)) ? "drink" : "left", goal: "none" };
    return { proposal: base, goal: "none" };
  }
  m.pursuit = Math.min(1e6, m.pursuit + 1);
  const blocked = o.touch.includes("blocked");
  let target: number | null = null;
  let hint: number | undefined;
  let goal: Goal;
  if (hungry && (!thirsty || p.hunger >= p.thirst)) {
    goal = "food";
    const f = o.vision
      .filter((x) => !isWater(x) && (instinct ? cueOf(x.hue) === cueOf(cues.ripe) : cueValue(memory, cueOf(x.hue)) >= 0.3))
      .sort(nearest)[0];
    if (f && f.angularSize >= plantReach) return { proposal: "harvest", goal };
    const known = view.food.find((x) => x.distanceBand > 0);
    target = f ? f.bearing : known ? known.bearing : null;
  } else {
    goal = "water";
    const water = o.vision.filter(isWater).sort(nearest)[0];
    if (o.waterAtHand ?? (water && water.angularSize >= waterReach)) return { proposal: "drink", goal };
    const known = view.water.find((x) => o.waterAtHand === false || x.distanceBand > 0);
    if (water) target = hint = water.bearing;
    else if (known) target = known.bearing;
    // A sound that has led it into dead ends again and again is not
    // followed any more: it explores until it finds or remembers water.
    else if (o.hearing[0] && m.loops < navLimits.deaf) target = o.hearing[0].bearing;
  }
  const nav = navigate(m, view, target, blocked, hint);
  return { proposal: nav.proposal, goal, nav };
}
