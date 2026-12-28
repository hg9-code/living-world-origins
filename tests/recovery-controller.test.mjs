import { expect, test } from 'vitest';
import { recoveryController } from '../scripts/recovery-controller.mjs';
import * as api from '../src/training/goal-recovery.ts';

test('controller learns motor and option values and preserves its frozen table', () => {
  const table = {};
  const context = { arm: 'recovery-hierarchy', table, rng: () => 0.999, epsilon: 1,
    alpha: 0.5, gamma: 0.9 };
  const observation = { cue: { status: 'VISIBLE_GOAL', bearing: 0, metres: 0.1, confidence: 1, age: 0 },
    lowEnergy: false, failedBearing: false, blocked: [false, false, false] };
  const stopped = { blocked: false, diagnostic: { movedMetres: 0, headingDelta: 0 } };
  const training = recoveryController(api, { ...context, training: true });
  for (let i = 0; i < 2; i++) {
    expect(training.pick(observation, [0, 0, 0, 0, 0])).toBe(3);
    const reward = training.record(observation, stopped, 0, {});
    expect(reward.reward).toBe(i === 0 ? 2 : 0);
  }
  training.finish();
  expect(training.metrics().skillUpdates).toBeGreaterThan(0);
  expect(training.metrics().motorUpdates).toBeGreaterThan(0);
  expect(training.metrics().durations).toEqual({ 'STOP:1': 2 });

  const before = structuredClone(table);
  const frozen = recoveryController(api, { ...context, training: false });
  expect(frozen.pick(observation, [0, 0, 0, 0, 0])).toBe(3);
  frozen.record(observation, stopped, 0, {});
  frozen.finish();
  expect(table).toEqual(before);
});
