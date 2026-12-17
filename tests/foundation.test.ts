import { test, expect } from 'vitest';
import { travel, limit } from '../src/motion';
import { makeObservation } from '../src/observation';
import type { Policy, ProposedAction } from '../src/contracts';
import type { TargetInfo } from '../src/world';
import { validateAction } from '../src/safety';

test('policy input excludes private fields and freezes nested arrays', () => {
  const shape = {
    bearingRadians: 0,
    relativeDistanceBand: 1 as const,
    movement: 0,
    colourFeatures: [1],
    speciesId: 5,
    toxicity: 1,
  };
  const observe = () => makeObservation(0, 0, 0, [shape]);
  const first = observe();
  shape.toxicity = 0;
  expect(observe()).toEqual(first);
  expect(first.visual[0]).not.toHaveProperty('speciesId');
  for (const value of [
    first,
    first.visual,
    first.visual[0],
    first.visual[0].colourFeatures,
    first.soundLevels,
  ])
    expect(Object.isFrozen(value)).toBe(true);
});

test('policy cannot require world data', () => {
  // @ts-expect-error privileged input is incompatible with a policy
  const invalid: Policy = (target: TargetInfo) => ({ kind: 'rest' });
  expect(typeof invalid).toBe('function');
});

test('gate fails closed for unsupported actions and contradictory targets', () => {
  expect(
    validateAction({ kind: 'strike' } as unknown as ProposedAction).allowed,
  ).toBe(false);
  for (const entityClass of ['humanoid', 'fauna', 'inanimate'] as const)
    expect(
      validateAction(
        { kind: 'consume' },
        { material: 'plant', entityClass, wouldIntentionallyHarm: false },
      ).allowed,
    ).toBe(false);
});

test('camera-relative travel is bounded and diagonal speed is normalized', () => {
  const { x, z } = travel(0, 0, 1, 1, 0, 1);
  expect(Math.hypot(x, z)).toBeCloseTo(5);
  expect(travel(0, 0, 0, -1, Math.PI / 2, 1).x).toBeCloseTo(-5);
  expect(travel(limit, -limit, 1, -1, 0, 1)).toEqual({ x: limit, z: -limit });
});
