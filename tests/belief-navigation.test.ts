import { expect, test } from 'vitest';
import { estimateHMM, filterBelief, newHMM, uniformBelief, validateHMM } from '../src/training/navigation-hmm';
import { actionValues, createDQN, doubleTarget, remember, sampleReplay, trainBatch, validateDQN } from '../src/training/double-dqn';
import { beliefNavigator, encodeObservation, newArm } from '../src/training/belief-navigation';
import { random } from '../src/rl/policy';

test('action-conditioned filtering normalizes missing and conflicting observations', () => {
  const model = newHMM();
  const seen = filterBelief(model, uniformBelief(), null, { symbol: 0, confidence: 1 }).posterior;
  expect(seen[0]).toBeGreaterThan(seen[3]);
  const missingWalk = filterBelief(model, seen, 0, null).posterior;
  const missingTurn = filterBelief(model, seen, 1, null).posterior;
  expect(missingWalk).not.toEqual(missingTurn);
  const occlusion = { symbol: 1, confidence: 0.75 };
  const result = filterBelief(model, seen, 1, occlusion);
  expect(result.posterior[1]).toBeGreaterThan(result.posterior[3]);
  expect(result.posterior.reduce((a, b) => a + b)).toBeCloseTo(1);
  const fit = estimateHMM(model);
  fit.record(1, occlusion, result);
  const estimated = fit.finish();
  expect(estimated).not.toEqual(model);
  validateHMM(estimated);
  expect(() => filterBelief(model, [0, 0, 0, 0], 0, null)).toThrow();
  expect(() => filterBelief(model, seen, 0, { symbol: 0, confidence: -1 })).toThrow();
});

test('Double DQN selects with online weights and evaluates with target weights', () => {
  expect(doubleTarget(2, false, 0.5, [3, 5], [8, 4])).toBe(4);
  expect(doubleTarget(2, true, 0.5, [3, 5], [8, 4])).toBe(2);
  const network = createDQN(2, 4, 2, random(9));
  const example = { x: [1, -1], next: [0, 0], action: 3, reward: 2, done: true,
    policy: 'h1r10-v1', episode: 0, seed: 11 };
  for (let i = 0; i < 3; i++) remember(network.replay, { ...example, episode: i });
  expect(network.replay.entries).toHaveLength(2);
  expect(network.replay.entries.map(row => row.episode)).toEqual([2, 1]);
  expect(sampleReplay(network.replay, 4, random(61))).toEqual(sampleReplay(network.replay, 4, random(61)));
  const before = actionValues(network, example.x);
  const target = network.target.slice();
  trainBatch(network, network.replay.entries);
  expect(actionValues(network, example.x)).not.toEqual(before);
  expect(network.target).toEqual(target);
  const restored = JSON.parse(JSON.stringify(network));
  validateDQN(restored, 2, 4, 2, [11]);
  trainBatch(restored, restored.replay.entries);
  trainBatch(network, network.replay.entries);
  expect(restored).toEqual(network);
  expect(() => validateDQN(restored, 2, 4, 2, [73])).toThrow();
});

test('frozen belief controller uses only local inputs and does not mutate its model', () => {
  const o = { cue: { status: 'REMEMBERED_GOAL', bearing: 1, metres: 0.8, confidence: 0.5, age: 8 } as const,
    blocked: [false, false, false], slope: 0.1, energy: 1, failed: true, revisited: true };
  const withAudit = { ...o, world: { latitude: 12, goal: [1, 2, 3] } };
  expect(encodeObservation(o, true, false, 0, null, uniformBelief(), true)).toEqual(
    encodeObservation(withAudit, true, false, 0, null, uniformBelief(), true));
  const hidden = encodeObservation(o, false, false, 0, null, uniformBelief(), true);
  expect(hidden.slice(0, 7)).toEqual(Array(7).fill(0));
  expect(hidden).toHaveLength(26);
  const model = newArm(8, random(11));
  const before = structuredClone(model);
  const run = () => {
    const frozen = beliefNavigator('hmm-ddqn', model, { train: false, rng: random(5), episode: 0, seed: 67, epsilon: 1 });
    frozen.pick(o);
    frozen.record(o, { blocked: false, diagnostic: { blocked: false, movedMetres: 0, headingDelta: 0 } }, 0, {});
    frozen.finish({ status: 'UNKNOWN_GOAL' });
    return frozen.metrics().trace;
  };
  expect(run()).toEqual(run());
  expect(model).toEqual(before);
});
