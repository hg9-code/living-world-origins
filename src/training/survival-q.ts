import { cueOf, cues, type Proposal } from '../survival/forage';
import type {
  ExperimentInput,
  ExperimentOutcome,
} from '../survival/experiment';
import { survivalReward } from '../survival/reward';
import { random } from '../rl/policy';

/** Residual policy: 0 delegates to forage-2; alternatives remain proposals. */
export const actions = [
  'delegate',
  'move',
  'left',
  'right',
  'rest',
  'harvest',
  'eat',
  'drink',
  'stop',
] as const;
export type Table = Record<string, number[]>;

export function encode(input: ExperimentInput) {
  const o = input.observation;
  const { hunger, thirst, energy, health } = o.physiology;
  const band = (x: number) => (x < 0.35 ? 0 : x < 0.75 ? 1 : 2);
  const food = o.vision.find((v) =>
    [cues.ripe, cues.nuts].some((c) => cueOf(c) === cueOf(v.hue)),
  );
  const water = o.vision.find((v) => cueOf(v.hue) === cueOf(cues.water));
  const bearing = (x: number) => (x < -0.35 ? -1 : x > 0.35 ? 1 : 0);
  const cue = (
    v: { bearing: number; distanceBand: number } | null | undefined,
  ) => (v ? v.distanceBand * 3 + bearing(v.bearing) + 1 : 12);
  return [
    band(hunger),
    band(thirst),
    band(1 - energy),
    band(1 - health),
    Number(o.carry.food > 0),
    Number(o.touch.includes('blocked')),
    cue(food),
    cue(water),
    cue(o.recall.food),
    cue(o.recall.water),
    Number(o.hearing.length > 0),
    Number(input.recovering),
  ].join(',');
}

export function feedback(input: ExperimentInput, outcome: ExperimentOutcome) {
  const current = input.observation;
  const after = { ...current, physiology: outcome.physiology };
  const score = survivalReward(current, after, {
    ...outcome,
    unsafe: outcome.blocked,
  });
  return (
    score.reward +
    Math.max(0, current.physiology.thirst - after.physiology.thirst) -
    Math.max(0, current.physiology.health - after.physiology.health) -
    0.01 * Number(outcome.loop)
  );
}

export function learner(table: Table, seed: number, epsilon: number) {
  const rng = random(seed);
  let previous: { key: string; index: number; reward: number } | undefined;
  let pending: { key: string; index: number } | undefined;
  let updates = 0;
  const row = (key: string) =>
    table[key] ?? (table[key] = actions.map(() => 0));
  function update(next?: string) {
    if (!previous || !epsilon) return;
    const current = row(previous.key);
    const target =
      previous.reward + (next ? 0.92 * Math.max(...(table[next] ?? [0])) : 0);
    current[previous.index] += 0.18 * (target - current[previous.index]);
    previous = undefined;
    updates++;
  }
  return {
    choose(input: ExperimentInput): Proposal {
      const key = encode(input);
      update(key);
      const values = table[key] ?? [0];
      let index = values.indexOf(Math.max(...values));
      if (epsilon && rng() < epsilon)
        index = Math.floor(rng() * actions.length);
      pending = { key, index };
      const action = actions[index];
      return action === 'delegate' ? input.baseline : action;
    },
    record(reward: number) {
      if (pending) {
        previous = { ...pending, reward };
        pending = undefined;
      }
    },
    finish(terminated: boolean) {
      if (terminated) update();
      previous = undefined;
      pending = undefined;
    },
    get updates() {
      return updates;
    },
  };
}
