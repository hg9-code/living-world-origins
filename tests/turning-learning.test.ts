import { expect, test } from 'vitest';
import type { ExperimentInput, ExperimentOutcome } from '../src/survival/experiment';
import { turningTask } from '../src/training/turning';

const physiology = { energy: 0.8 } as ExperimentInput['observation']['physiology'];
const local = (slope = 0): ExperimentInput => ({
  observation: { physiology } as ExperimentInput['observation'],
  baseline: 'move', q1: 'move', recovering: false,
  locomotion: { slope, blocked: [false, false, false] },
});
function actual(headingDelta: number, movedMetres: number, accepted = true): ExperimentOutcome {
  const motor = headingDelta > 0 ? 'left' : headingDelta < 0 ? 'right' : 'move';
  return {
    proposal: motor, accepted, blocked: !accepted, loop: false, physiology,
    diagnostic: { motor, reason: accepted ? null : 'rock', headingDelta, proposedMetres: movedMetres,
      movedMetres, validationMs: 0 },
  };
}

test.each([-1, 1])('turn conditioning generalizes across local slope bins in direction %d', (sign) => {
  const task = turningTask(2 * sign);
  expect(task.key(local())).toEqual(task.key(local(0.32)));
  expect(task.key(local())).not.toEqual(turningTask(-2 * sign).key(local()));
  const delta = sign * Math.PI / 4;
  expect(task.record(local(), actual(delta, 0))).toBeLessThan(0);
  expect(task.metrics().headingError).toBeCloseTo(Math.PI / 4);
  expect(task.record(local(), actual(delta, 0))).toBeLessThan(0);
  expect(task.record(local(), actual(0, 0.1))).toBeGreaterThan(0);
  expect(task.record(local(0.32), actual(0, 0.1))).toBeGreaterThan(0);
  expect(task.metrics()).toMatchObject({ headingError: 0, postTurnMetres: 0.2 });
});

test('blocked attempts add no displacement; a successful detour does', () => {
  const task = turningTask(null);
  const first = task.record(local(), actual(0, 0, false));
  expect(task.record(local(), actual(0, 0, false))).toBeLessThan(first);
  expect(task.metrics().lateralMetres).toBe(0);
  task.record(local(), actual(Math.PI / 4, 0));
  for (let tick = 0; tick < 4; tick++)
    expect(task.record(local(), actual(0, 0.1))).toBeGreaterThan(0);
  expect(task.metrics().lateralMetres).toBeGreaterThan(0.15);
  expect(task.metrics().postTurnMetres).toBeCloseTo(0.4);
});

test('opposing stationary turns cannot collect reward', () => {
  const task = turningTask(1);
  for (let tick = 0; tick < 8; tick++)
    expect(task.record(local(), actual((tick % 2 ? -1 : 1) * Math.PI / 4, 0))).toBeLessThan(0);
  expect(task.metrics().postTurnMetres).toBe(0);
});
