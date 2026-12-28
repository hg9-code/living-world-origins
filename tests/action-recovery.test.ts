import { expect, test } from 'vitest';
import { actionEntropy, alignmentReward, balancedReplay, explorationRate, normalizeRecoveryReward } from '../src/training/action-recovery';
import { createDQN, doubleTarget, trainBatch, type BatchDiagnostics, type Transition } from '../src/training/double-dqn';
import { newArm } from '../src/training/belief-navigation';
import { movementActions, decodeMovement } from '../src/training/movement';
import { random } from '../src/rl/policy';

const transition = (action: number): Transition => ({ x: [1, -1], next: [0, 0], done: true, reward: 1,
  action, seed: 11, episode: 0, policy: 'h1r11-v1' });

test('motor indices keep their authoritative proposals', () => {
  expect(movementActions.map(decodeMovement)).toEqual(['move', 'left', 'right', 'stop', 'rest']);
});

test('exploration factors independently change the matching epsilon schedule', () => {
  expect(explorationRate(0, {})).toBe(0.45);
  expect(explorationRate(48, { slow: true })).toBeGreaterThan(explorationRate(48, {}));
  expect(explorationRate(1000, { floor: true })).toBe(0.2);
  expect(explorationRate(1000, {})).toBe(0.1);
  expect(actionEntropy([0, 0, 40, 0, 0])).toBeCloseTo(0);
  expect(actionEntropy([8, 8, 8, 8, 8])).toBeCloseTo(Math.log(5));
});

test('stratified replay retains deterministic sampling and inverse probabilities', () => {
  const entries = [transition(0), transition(0), transition(0), transition(2)];
  const result = balancedReplay(entries, 4, random(97));
  expect(result).toEqual(balancedReplay(entries, 4, random(97)));
  for (const sample of result) {
    expect(sample.probability).toBe(sample.row.action === 0 ? 1 / 6 : 1 / 2);
    expect(sample.weight * sample.probability * entries.length).toBeCloseTo(1);
  }
  expect(balancedReplay([], 16, random(1))).toEqual([]);
});

test('progress shaping prefers necessary turns and normalization preserves reward ordering', () => {
  const cue = { status: 'VISIBLE_GOAL', bearing: Math.PI / 4, metres: 0.3, confidence: 1, age: 0 } as const;
  expect(alignmentReward(cue, Math.PI / 4, 0, 3)).toBeGreaterThan(0);
  expect(alignmentReward(cue, -Math.PI / 4, 0, 3)).toBeLessThan(0);
  expect(alignmentReward({ status: 'UNKNOWN_GOAL' }, Math.PI / 4, 0, 1)).toBe(0);
  expect(normalizeRecoveryReward(0.75)).toBe(0.5);
  expect(normalizeRecoveryReward(-100)).toBe(-1);
});

test('weighted clipping and target copy preserve Double DQN semantics', () => {
  expect(doubleTarget(2, false, 0.5, [4, 3], [2, 8])).toBe(3);
  expect(doubleTarget(2, true, 0.5, [4, 3], [2, 8])).toBe(2);
  const network = createDQN(2, 4, 32, random(997));
  const previous = network.target.slice();
  let measured: BatchDiagnostics | undefined;
  trainBatch(network, [transition(2)], 0.94, { weights: [100], targetInterval: 2, record: value => { measured = value; } });
  expect(measured!.clip).toBeLessThan(1);
  expect(measured!.synchronized).toBe(false);
  expect(network.target).toEqual(previous);
  trainBatch(network, [transition(2)], 0.94, { targetInterval: 2 });
  expect(network.target).toEqual(network.online);
  const centered = newArm(8, random(997), true).network;
  const outputStart = (centered.input + 1) * centered.width;
  for (let action = 0; action < 5; action++)
    expect(centered.online[outputStart + action * (centered.width + 1) + centered.width]).toBe(0);
  expect(centered.target).toEqual(centered.online);
});
