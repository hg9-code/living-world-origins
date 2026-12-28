import { test, expect } from 'vitest';
import { compactNavigationKey, detourMemory, detourReward } from '../src/training/multistep';
import type { ExperimentOutcome } from '../src/survival/experiment';

test('coarse local state shares angle bins and keeps obstacle distinctions', () => {
  const goal = { status: 'VISIBLE_GOAL', bearing: 0.1, metres: 0.5, age: 0, confidence: 1 } as const;
  expect(compactNavigationKey(goal, [false,true,false], false)).toBe(
    compactNavigationKey({ ...goal, bearing: 0.2, metres: 2 }, [false,true,false], false));
  expect(compactNavigationKey(goal, [false,true,false], false)).not.toBe(
    compactNavigationKey(goal, [true,false,false], false));
});

test('recent detour context is isolated, bounded and round-trips', () => {
  const first = detourMemory(), second = detourMemory();
  const outcome = { blocked: true, diagnostic: { headingDelta: Math.PI / 4, movedMetres: 0 } } as ExperimentOutcome;
  for (let i = 0; i < 9; i++) first.record(outcome);
  expect(first.snapshot()).toHaveLength(6);
  expect(first.key()).not.toBe(second.key());
  expect(detourMemory(JSON.parse(JSON.stringify(first.snapshot()))).key()).toEqual(first.key());
  expect(() => detourMemory([...first.snapshot(), ...first.snapshot()])).toThrow('Invalid');
});

test('detour reward reduces blind novelty and discounts a temporary retreat penalty', () => {
  const reward = detourReward({ novelty: 0.35, goal: -0.8, step: -0.02, blocked: -0.45 }, { status: 'UNKNOWN_GOAL' }, false);
  expect(reward.novelty).toBeCloseTo(0.0525);
  expect(reward.goal).toBeCloseTo(-0.2);
  expect(reward.blocked).toBe(-0.45);
});
