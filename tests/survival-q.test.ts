import { expect, test } from 'vitest';
import {
  actions,
  encode,
  learner,
  type Table,
} from '../src/training/survival-q';
import type { ExperimentInput } from '../src/survival/experiment';
import { factoredPolicy, features, rewardSession } from "../src/training/factored-q";
const input: ExperimentInput = {
  baseline: 'move',
  q1: 'rest',
  recovering: false,
  observation: {
    version: 2,
    tick: 1,
    sampledAt: 1,
    vision: [],
    hearing: [],
    touch: [],
    proprioception: { orientation: 0, direction: 0, speed: 0, balanced: true },
    physiology: {
      hunger: 0.2,
      thirst: 0.8,
      energy: 0.7,
      fatigue: 0.2,
      temperature: 37,
      health: 1,
    },
    carry: { food: 0, kg: 0 },
    recall: { food: null, water: null },
  },
};

test('residual Q updates from outcomes and frozen evaluation cannot change it', () => {
  const table: Table = {};
  const q = learner(table, 5, 0.001);
  q.choose(input);
  q.record(-1);
  q.finish(true);
  expect(q.updates).toBe(1);
  expect(table[encode(input)]).toHaveLength(actions.length);
  expect(table[encode(input)].some((value) => value !== 0)).toBe(true);
  const frozen = learner(table, 5, 0);
  const before = structuredClone(table);
  frozen.choose(input);
  frozen.record(100);
  frozen.finish(true);
  expect(table).toEqual(before);
});

test('recall, local obstruction and loop feedback change encoding without global coordinates', () => {
  const key = encode(input);
  expect(encode({ ...input, recovering: true })).not.toBe(key);
  expect(
    encode({
      ...input,
      observation: {
        ...input.observation,
        recall: { water: { bearing: 0.4, distanceBand: 1 }, food: null },
      },
    }),
  ).not.toBe(key);
  expect(
    encode({
      ...input,
      observation: { ...input.observation, tick: 89, sampledAt: 99 },
    }),
  ).toBe(key);
});

test('factored residual shares local features and frozen inference cannot update the model', () => {
  const table: Table = {};
  const p = factoredPolicy(table, 5, 0, 0.3);
  expect(p.choose(input)).toBe(input.baseline);
  p.record(-1);
  p.finish(true);
  expect(p.updates).toBe(1);
  expect(Object.keys(table)).toHaveLength(7);
  expect(table.bias[0]).toBeLessThan(0);
  const frozen = factoredPolicy(table, 5);
  const before = structuredClone(table);
  const extended = { ...input, unrelatedWorld: { coordinates: [1, 2, 3] } };
  expect(features(extended)).toEqual(features(input));
  expect(features({ ...input, personalReserve: [1, 0, 1] })).not.toEqual(features(input));
  expect(frozen.choose(input)).toBe(factoredPolicy(structuredClone(table), 5).choose(input));
  frozen.record(1);
  frozen.finish(true);
  expect(table).toEqual(before);
});

test('natural outcomes earn credit and emergency reserve depletion does not', () => {
  const score = rewardSession();
  const neutral = { proposal: 'rest', accepted: true, blocked: false, loop: false, physiology: input.observation.physiology } as const;
  expect(score(input, neutral)).toBe(0);
  expect(score(input, { ...neutral, reserve: { water: 0, food: 0, energy: 0 }, physiology: { ...neutral.physiology, thirst: 0.3 } })).toBe(0);
  expect(score(input, { ...neutral, proposal: 'drink', drinking: { natural: true, result: 'drink', movedMetres: 0, proposedMetres: 0, thirstBefore: 0.8 } })).toBeGreaterThan(0);
  expect(score(input, { ...neutral, proposal: 'eat' })).toBeGreaterThan(0);
  expect(score(input, { ...neutral, proposal: 'move', accepted: false, blocked: true })).toBeLessThan(0);
});
