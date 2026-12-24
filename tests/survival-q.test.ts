import { expect, test } from 'vitest';
import {
  actions,
  encode,
  learner,
  type Table,
} from '../src/training/survival-q';
import type { ExperimentInput } from '../src/survival/experiment';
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
