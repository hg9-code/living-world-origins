// forage-2 (Phase 12A-S2R): private cognitive spatial memory, obstacle-loop
// detection and recovery, and experience-based water and food navigation.
//
// Two halves, kept apart on purpose:
//  - the actor's own spatial memory (`CognitiveMap`), updated by the host
//    as idealised path integration of the actor's own body (the same model
//    as forage-1's last drink and harvest places): where it drank, where it
//    harvested, where it got stuck, which ground it has walked;
//  - the decision (`navigate`), which never sees coordinates: only a
//    `NavView` of bearings (relative to its own heading) and coarse
//    distance bands derived from that memory, plus its senses.
// Nothing here reads the world: no global map, no hidden food or water
// locations, no routes. Every proposal is still validated by the host.
import type { Choice } from "../rl/policy";
import type { Recall } from "./forage";

/** One remembered place: [kind, x, y, z, uses, tick]. Kinds: water, food, barrier. */
export type Place = [0 | 1 | 2, number, number, number, number, number];
export const placeKind = Object.freeze({ water: 0, food: 1, barrier: 2 } as const);
export type CognitiveMap = {
  /** Remembered places (at most `navLimits.places`, least recently used forgotten first). */
  places: Place[];
  /** Visited ground: packed 4 m tile keys, most recent last (at most `navLimits.tiles`). */
  tiles: number[];
  /** Its own positions every `navLimits.sample` ticks while pursuing a need (at most `navLimits.trail`). */
  trail: [number, number, number][];
  /** Wall-following side: 1 keeps the obstacle on the right (turns left), -1 mirrored. */
  side: 1 | -1;
  /** Ticks of boundary following left. */
  follow: number;
  /** Ticks of an escape left (towards `goal`). */
  escape: number;
  /** The point it decided to walk to when escaping (own path integration). */
  goal: [number, number, number] | null;
  /** Loops detected in a row (reset by a drink or a harvest). */
  loops: number;
  /** Ticks spent pursuing the current need without relief. */
  pursuit: number;
};
export const navLimits = Object.freeze({
  places: 16,
  tiles: 96,
  trail: 16,
  /** Trail sampling period (ticks): 16 samples span 160 ticks. */
  sample: 10,
  /** Less net displacement than this over the last 80 ticks is a loop (m); twice as much over 160 ticks. */
  loopMetres: 1.5,
  /** Ground tile size (m) of the visited memory. */
  tile: 4,
  /** Places closer than this merge (m). */
  merge: 3,
  maxLoops: 8,
  /** Loops in a row after which heard water is no longer followed (explores instead). */
  deaf: 3,
  /** Thirst at which it starts looking for water while it knows no drinking place (instead of survival-1's need threshold). */
  scout: 0.15,
  /** A remembered barrier closer than band 1 (< 5 m) within this angle of the target blocks that direction (rad). */
  cone: 0.6,
  maxFollow: 120,
  maxEscape: 320,
});
export const emptyMap = (): CognitiveMap => ({ places: [], tiles: [], trail: [], side: 1, follow: 0, escape: 0, goal: null, loops: 0, pursuit: 0 });

/** What the decision may know of its own memory: bearings and bands, never coordinates. */
export type NavView = Readonly<{
  /** Remembered drinking places, nearest first (at most 3). */
  water: readonly (Recall & { uses: number })[];
  /** Remembered harvest places, nearest first (at most 3). */
  food: readonly (Recall & { uses: number })[];
  /** Remembered barriers within 20 m, nearest first (at most 3). */
  barriers: readonly Recall[];
  /** Its escape goal, when escaping. */
  goal: Recall | null;
  /** Its own body sense: barely moved for the whole trail span while pursuing a need. */
  stuck: boolean;
  /** Bearing of the least-walked of eight directions (relative to its heading). */
  novel: number;
}>;

/** Packed key of the 4 m ground tile holding a unit vector on a planet of radius `R`. */
export function tileOf(v: readonly number[], R: number) {
  const q = (x: number) => Math.floor((x * R) / navLimits.tile) + 4096;
  return (q(v[0]) * 8192 + q(v[1])) * 8192 + q(v[2]);
}

export type NavGoal = "food" | "water";
export type NavResult = {
  proposal: Choice;
  /** Set when this tick detected a loop: the host records a barrier at the body. */
  loop?: boolean;
  /** Set when an escape starts: its bearing (relative to the heading); the host anchors it as a point. */
  escape?: number;
};
/** Is the way towards `bearing` one where it already got stuck nearby (a remembered barrier within 5 m, inside the cone)? */
export const barred = (view: NavView, bearing: number) =>
  view.barriers.some((b) => b.distanceBand <= 1 && Math.abs(Math.atan2(Math.sin(b.bearing - bearing), Math.cos(b.bearing - bearing))) < navLimits.cone);
const steer = (angle: number): Choice => (Math.abs(angle) < 0.4 ? "move" : angle > 0 ? "left" : "right");
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Boundary following length after the n-th loop in a row (30, 60, 120). */
export const followOf = (loops: number) => Math.min(navLimits.maxFollow, 30 * 2 ** Math.min(2, loops));
/** Escape length after the n-th loop in a row (40, 80, 160, 320). */
export const escapeOf = (loops: number) => Math.min(navLimits.maxEscape, 40 * 2 ** Math.min(3, Math.max(0, loops - 1)));

/**
 * forage-2 movement towards a need, from a target bearing chosen by the
 * caller (seen, remembered or heard; null when nothing is known), its own
 * touch and its own memory. Mutates only the decision fields of `m`
 * (side, follow, escape, loops); the host anchors escapes and records
 * barriers from the returned flags.
 */
export function navigate(m: CognitiveMap, view: NavView, target: number | null, blocked: boolean, sideHint?: number): NavResult {
  const turn = (left: boolean): Choice => (left ? "left" : "right");
  if (view.stuck) {
    // Its own body says it has been going round in circles: remember the
    // spot, switch the side it keeps the wall on, and walk somewhere it has
    // not been (or along the water it can see) for a while.
    m.loops = Math.min(navLimits.maxLoops, m.loops + 1);
    m.side = m.side > 0 ? -1 : 1;
    m.follow = 0;
    m.escape = escapeOf(m.loops);
    const bearing = sideHint !== undefined ? wrap(sideHint + (m.side * Math.PI) / 2) : view.novel;
    return { proposal: steer(bearing), loop: true, escape: bearing };
  }
  // While escaping, the escape goal replaces the target; otherwise a
  // target behind a barrier it got stuck at is not tried again from here
  // (it explores instead).
  if (m.escape > 0) {
    m.escape--;
    if (view.goal && view.goal.distanceBand > 0) target = view.goal.bearing;
    else m.escape = 0;
  }
  if (m.escape === 0 && target !== null && barred(view, target)) target = null;
  const left = m.side > 0;
  const budget = followOf(m.loops);
  if (blocked) {
    // Touching an obstacle: keep it on the same side (a fixed budget per
    // episode, not renewed by every touch).
    m.follow = m.follow === 0 ? budget : m.follow - 1;
    return { proposal: turn(left) };
  }
  if (m.follow > 0) {
    const elapsed = budget - m.follow;
    m.follow--;
    // Leave the wall once the target no longer lies on the wall's side.
    if (elapsed >= 6 && target !== null && m.side * target > -0.3) {
      m.follow = 0;
      return { proposal: steer(target) };
    }
    // Hug the wall: every 4th tick lean back towards it.
    return { proposal: elapsed % 4 === 3 ? turn(!left) : "move" };
  }
  return { proposal: steer(target ?? view.novel) };
}
