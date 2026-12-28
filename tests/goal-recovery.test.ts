import { expect, test } from 'vitest';
import { activeOption, availableSkills, goalInReach, recoveryKey, recoveryMemory, recoveryReward, skillMotors } from '../src/training/goal-recovery';
import { goalMemory } from '../src/training/goal-memory';
import type { RecoveryObservation } from '../src/training/goal-recovery';

const clear: RecoveryObservation = { cue: { status: 'UNKNOWN_GOAL' }, blocked: [false, false, false],
  lowEnergy: false, failedBearing: false };
const atGoal: RecoveryObservation = { ...clear,
  cue: { status: 'VISIBLE_GOAL', bearing: 0, metres: 0.1, age: 0, confidence: 1 } };
const blocked = { blocked: true, movedMetres: 0, headingDelta: 0 };

test('recovery phases use current cues and bounded private action history', () => {
  const memory = recoveryMemory();
  expect(memory.state(clear)).toBe('EXPLORING');
  expect(memory.state({ ...clear, blocked: [false, true, false] })).toBe('OBSTACLE_DETECTED');
  memory.record(blocked);
  expect(memory.state(clear)).toBe('DETOUR_IN_PROGRESS');
  for (let i = 0; i < 5; i++) memory.record({ ...blocked, blocked: false, movedMetres: 0.1 });
  expect(memory.state(clear)).toBe('EXPLORING');
  expect(memory.state(atGoal)).toBe('GOAL_REACHED');
  const external = { ...clear, audit: { target: [1, 2, 3], obstacle: true } };
  expect(recoveryKey(external)).toBe(recoveryKey(clear));
});

test('remembered cues guide reorientation and expire without refreshing', () => {
  const memory = goalMemory('actor');
  memory.observe({ bearing: 0.8, metres: 0.1 }, true);
  memory.record(0, 0, false);
  let cue = memory.observe(null, true);
  expect(cue.status === 'REMEMBERED_GOAL' && cue.confidence).toBe(15 / 16);
  expect(availableSkills({ ...clear, cue })).toContain('REORIENT');
  expect(goalInReach(cue)).toBe(false);
  for (let i = 0; i < 15; i++) memory.record(0, 0, false);
  cue = memory.observe(null, true);
  expect(cue.status).toBe('UNKNOWN_GOAL');
  expect(availableSkills({ ...clear, cue })).not.toContain('REORIENT');
  expect(memory.observe({ bearing: 0.2, metres: 0.4 }, true).status).toBe('VISIBLE_GOAL');
});

test('temporal skills accumulate discount, terminate on failures and yield at the goal', () => {
  const skill = activeOption('EXPLORE');
  skill.record(1, false, 0.5);
  expect(skill.done(clear)).toBe(false);
  skill.record(2, false, 0.5);
  expect(skill.done(clear)).toBe(false);
  expect(skill.done(atGoal)).toBe(true);
  skill.record(4, false, 0.5);
  expect(skill.done(clear)).toBe(true);
  expect(skill.result()).toEqual({ elapsed: 3, cumulative: 3, factor: 0.125, failed: false });
  const avoidance = activeOption('AVOID');
  avoidance.record(-1, true, 0.5);
  expect(avoidance.done({ ...clear, blocked: [false, true, false] })).toBe(true);
});

test('terminal reward requires an accepted stop near a visible goal', () => {
  expect(availableSkills(clear)).not.toContain('STOP');
  expect(availableSkills(atGoal)).toContain('STOP');
  expect(skillMotors('STOP')).toEqual([3]);
  const stopped = { ...blocked, blocked: false };
  expect(recoveryReward(atGoal, stopped, 3).arrival).toBe(2);
  expect(recoveryReward(atGoal, blocked, 3).arrival).toBe(0);
  expect(recoveryReward(clear, stopped, 3).stall).toBeLessThan(0);
  expect(recoveryReward(atGoal, { ...stopped, movedMetres: 0.1 }, 0).overshoot).toBeLessThan(0);
});
