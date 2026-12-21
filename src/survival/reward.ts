// survival-1 rewards for future embodied learning (Phase 12A-S2).
// Computed only from the actor's own consecutive observations and from the
// authoritative outcome of its own proposal (accepted / refused, with the
// refusal's class). No world truth reaches the policy: no stocks, routes,
// coordinates or other entities. The legacy RewardCalculator (src/rl/
// reward.ts) and its weights are unchanged; this is a separate, versioned
// table that only natural8 episodes use. No training is run in S2.
import type { SurvivalObservation } from "./forage";
import type { Proposal } from "./forage";

export const survivalRewardRules = ["survival-reward-1"] as const;
export const survivalWeights = Object.freeze({
  /** Accepted harvest of one unit. */
  harvest: 0.05,
  /** Accepted drink at fresh water (never the sea: refused). */
  drink: 0.08,
  /** Eating carried plant food while hungry (scaled by hunger relief). */
  eat: 2,
  /** Per tick alive with no critical need. */
  alive: 0.002,
  /** A refused proposal (out of reach, empty, not plant food, full carry, wrong region). */
  invalid: 0.03,
  /** Eating while not hungry (food wasted). */
  waste: 0.05,
  /** Movement refused as unsafe (deep water, cliff, obstacle). */
  unsafe: 0.05,
  /** Energy spent beyond the cost of the motion itself. */
  effort: 0.06,
  /** Death. */
  death: 1,
});
export type Outcome = Readonly<{ proposal: Proposal; accepted: boolean; unsafe: boolean }>;
export function survivalReward(a: SurvivalObservation, b: SurvivalObservation, o: Outcome, w = survivalWeights) {
  const p = a.physiology,
    q = b.physiology;
  const ate = o.accepted && o.proposal === "eat";
  const components = {
    harvest: o.accepted && o.proposal === "harvest" ? w.harvest : 0,
    drink: o.accepted && o.proposal === "drink" ? w.drink : 0,
    eat: ate ? w.eat * Math.max(0, p.hunger - q.hunger) : 0,
    alive: q.health > 0 && Math.max(q.hunger, q.thirst) < 0.85 ? w.alive : 0,
    invalid: o.accepted || o.proposal === "stop" || o.proposal === "rest" ? 0 : -w.invalid,
    waste: ate && p.hunger < 0.1 ? -w.waste : 0,
    unsafe: o.unsafe ? -w.unsafe : 0,
    effort: -w.effort * Math.max(0, p.energy - q.energy),
    death: p.health > 0 && q.health <= 0 ? -w.death : 0,
  };
  return { components, reward: Object.values(components).reduce((x, y) => x + y, 0) };
}

/**
 * A reproducible survival episode descriptor: the same seed, world rules,
 * start tick, actor and length give the same trajectory (the engine is
 * deterministic; see tests/s2-survival.test.ts replay). No training.
 */
export type SurvivalEpisode = Readonly<{
  format: "survival-episode-1";
  /** natural8 (forage-1) or natural9 (forage-2, S2R); the same reward table. */
  world: "natural8" | "natural9" | "natural10" | "natural11";
  seed: number;
  radius: number;
  actor: string;
  ticks: number;
  rewards: typeof survivalRewardRules[number];
}>;
export const survivalEpisode = (actor: string, ticks: number, seed = 73, radius = 128, world: SurvivalEpisode["world"] = "natural8"): SurvivalEpisode =>
  Object.freeze({ format: "survival-episode-1", world, seed, radius, actor, ticks, rewards: "survival-reward-1" });
