import { expect, test } from 'vitest';
import { affordanceSchema, assessAffordance, lossHead, newAffordance, observedOutcome, predictOutcome, predictiveFeatures,
  trainAffordance, validateAffordance, validateLabel, type TransitionLabel } from '../src/training/affordance-model';
import { beliefNavigator, newArm } from '../src/training/belief-navigation';
import { random } from '../src/rl/policy';

const x = Array<number>(26).fill(0);
const cue = { status: 'VISIBLE_GOAL', bearing: 0.4, metres: 0.4, age: 0, confidence: 1 } as const;
const motion = { accepted: true, blocked: false, moved: 0.1, heading: 0, energy: 0.002 };
const label: TransitionLabel = { x, next: x, action: 0, reward: 0.1, done: true, seed: 73, episode: 0,
  outcome: observedOutcome(cue, motion) };

test('committed labels contain local progress and mask unavailable progress', () => {
  expect(label.outcome).toEqual([1, 0, 0.1, 0, 0.002, 0.1 * Math.cos(0.4)]);
  expect(observedOutcome({ status: 'UNKNOWN_GOAL' }, motion)[5]).toBeNull();
  validateLabel(label, [73]);
  expect(() => validateLabel(label, [53])).toThrow();
  expect(() => validateLabel({ ...label, x: [...x, 123] }, [73])).toThrow();
});

test('head losses cover logits, circular wrap and normalized regression', () => {
  expect(lossHead(0, 0, 1)).toEqual([Math.log(2), -0.5]);
  expect(lossHead(2, 0, 0.1)).toEqual([0.5, -1]);
  expect(lossHead(3, Math.PI, -Math.PI)[0]).toBeCloseTo(0);
  const model = newAffordance(8, random(5));
  const missing: TransitionLabel = { ...label, outcome: observedOutcome({ status: 'UNKNOWN_GOAL' }, motion) };
  expect(trainAffordance(model, [missing], [1, 1, 1, 1, 1, 1])[5]).toBeNull();
});

test('predictor evaluation and feature ordering are frozen and model updates resume exactly', () => {
  const model = newAffordance(8, random(5)), weights = [1, 1, 1, 2, 0.35, 1];
  trainAffordance(model, [label], weights);
  const saved = JSON.parse(JSON.stringify(model));
  expect(saved.schema).toBe(affordanceSchema);
  validateAffordance(saved);
  trainAffordance(model, [label], weights);
  trainAffordance(saved, [label], weights);
  expect(model).toEqual(saved);
  expect(() => validateAffordance({ ...model, weights: [NaN] })).toThrow();
  const report = assessAffordance(model, [label]);
  expect(report.samples).toBe(1);
  expect(report.binary[0].bins.reduce((n, bin) => n + bin.count, 0)).toBe(1);
  expect(model).toEqual(saved);
  expect(predictiveFeatures(model, x, 'acceptance').slice(26)).toEqual(
    [0,1,2,3,4].map(action => predictOutcome(model, x, action)[0]));
  expect(predictiveFeatures(model, x, 'combined')).toHaveLength(56);
});

test('HMM runner collects after execution and can train DDQN on frozen predictive features', () => {
  const predictor = newAffordance(8, random(5)), saved = structuredClone(predictor);
  const o = { cue, blocked: [false, false, false], slope: 0, energy: 1, failed: false, revisited: false };
  const config = { train: true, rng: random(19), episode: 0, seed: 73, epsilon: 0.3,
    collect: true, predictive: (input: number[]) => predictiveFeatures(predictor, input, 'combined') };
  const arm = newArm(8, random(19), false, 56);
  const navigator = beliefNavigator('hmm-ddqn', arm, config);
  for (let i = 0; i < 18; i++) {
    navigator.pick(o);
    expect(navigator.metrics().labels?.length).toBe(i);
    navigator.record(o, { blocked: false, diagnostic: { blocked: false, movedMetres: 0.1, headingDelta: 0 } },
      0.1, {}, { accepted: true, energy: 0.002 });
  }
  navigator.finish(cue);
  expect(navigator.metrics().labels?.at(-1)?.done).toBe(true);
  expect(arm.network.steps).toBeGreaterThan(0);
  expect(arm.network.replay.entries[0].x).toHaveLength(56);
  expect(predictor).toEqual(saved);
});
