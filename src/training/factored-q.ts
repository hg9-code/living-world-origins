import { cues, cueOf, type Proposal } from '../survival/forage';
import type { ExperimentInput, ExperimentOutcome } from '../survival/experiment';
import { random } from '../rl/policy';
import { actions, type Table } from './survival-q';

export const schemas = {
  policy: 'factored-residual-q-1',
  observation: 'local-bins-1',
  action: 'planet-residual-1',
  reward: 'natural-outcomes-1',
} as const;

const sector = (bearing: number) => bearing < -0.35 ? -1 : bearing > 0.35 ? 1 : 0;
const need = (value: number) => value >= 0.75 ? 2 : value >= 0.35 ? 1 : 0;

export function features(input: ExperimentInput): string[] {
  const { observation: o, recovering, personalReserve = [0, 0, 0] } = input;
  const { thirst, hunger, energy } = o.physiology;
  const water = o.vision.find((f) => cueOf(f.hue) === cueOf(cues.water));
  const plant = o.vision.find((f) => [cueOf(cues.ripe), cueOf(cues.nuts)].includes(cueOf(f.hue)));
  const cue = (value?: { bearing: number; distanceBand: number } | null) =>
    value == null ? 'none' : `${sector(value.bearing)}:${value.distanceBand}`;
  const blocked = Number(o.touch.includes('blocked'));
  return [
    'bias',
    `water:${need(thirst)}:${Number(!!o.waterAtHand)}:${cue(water)}`,
    `food:${need(hunger)}:${Number(o.carry.food > 0)}:${cue(plant)}`,
    `recall:${cue(o.recall.water)}:${cue(o.recall.food)}`,
    `sound:${o.hearing.length ? sector(o.hearing[0].bearing) : 'none'}:${blocked}`,
    `movement:${blocked}:${Number(recovering)}:${o.proprioception.direction}`,
    `energy:${need(1 - energy)}:${personalReserve.join(':')}`,
  ];
}

/** Episode-local novelty budget. All positive event credit requires real local feedback. */
export function rewardSession() {
  const discoveries = new Set<string>();
  let moved = false;
  return (input: ExperimentInput, outcome: ExperimentOutcome) => {
    const o = input.observation;
    const natural = Boolean(outcome.drinking?.natural);
    const accepted = outcome.accepted;
    const walked = (outcome.drinking?.movedMetres ?? 0) > 0;
    const key = features(input).slice(1, 5).join('|');
    const novelty = walked && discoveries.size < 16 && !discoveries.has(key);
    if (novelty) discoveries.add(key);
    const reward =
      1.5 * Number(natural) + 0.3 * Number(natural && !!o.recall.water && moved) +
      0.35 * Number(accepted && (outcome.proposal === 'harvest' || outcome.proposal === 'consume')) +
      0.8 * Number(accepted && outcome.proposal === 'eat') +
      0.02 * Number(novelty) + 0.02 * Number(input.recovering && walked && !outcome.loop) -
      0.2 * Number(!accepted) - 0.1 * Number(outcome.blocked) - 0.15 * Number(outcome.loop) -
      2 * Math.max(0, o.physiology.health - outcome.physiology.health) -
      0.1 * Math.max(0, o.physiology.energy - outcome.physiology.energy);
    moved ||= walked;
    return Math.max(-1, Math.min(1, reward / 2));
  };
}

export function factoredPolicy(table: Table, seed: number, epsilon = 0, alpha = 0, gamma = 0.92) {
  const rng = random(seed);
  let previous: { keys: string[]; index: number; reward: number } | undefined;
  let pending: { keys: string[]; index: number } | undefined;
  let updates = 0;
  const values = (keys: string[]) => actions.map((_, i) =>
    keys.reduce((sum, key) => sum + (table[key]?.[i] ?? 0), 0));
  function update(next: number) {
    if (!previous || alpha === 0) return;
    const { keys, index, reward } = previous;
    const delta = alpha * (reward + gamma * next - values(keys)[index]) / keys.length;
    for (const key of keys) {
      const row = table[key] ??= actions.map(() => 0);
      row[index] += delta;
    }
    if (delta !== 0) updates++;
    previous = undefined;
  }
  return {
    choose(input: ExperimentInput): Proposal {
      const keys = features(input);
      update(Math.max(...values(keys)));
      const scores = values(keys);
      const index = epsilon > 0 && rng() < epsilon
        ? Math.floor(rng() * actions.length)
        : scores.indexOf(Math.max(...scores));
      pending = { keys, index };
      const action = actions[index];
      return action === 'delegate' ? input.baseline : action;
    },
    record(reward: number) {
      if (pending && alpha > 0) previous = { ...pending, reward };
      pending = undefined;
    },
    finish(terminated: boolean) {
      if (terminated) update(0);
      previous = undefined;
      pending = undefined;
    },
    get updates() { return updates; },
  };
}
