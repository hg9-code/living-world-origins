import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { goalKey, goalMemory, goalReward } from '../src/training/goal-memory';
import { environment } from '../src/training/environment';
import { senseMarker } from '../src/training/goal-sensor';
import { worldOf, models } from '../src/biosphere/authority';

test('private cue follows signed yaw and accepted movement, decays and remains owner-bound', () => {
  const memory = goalMemory('actor-a');
  const sensed = memory.observe({ metres: 1, bearing: Math.PI / 4 }, true);
  expect(goalKey(sensed)).toContain('VISIBLE_GOAL:1');
  memory.record(Math.PI / 4, 0.1, false);
  const recalled = memory.observe(null, true);
  expect(recalled).toMatchObject({ status: 'REMEMBERED_GOAL', age: 1, metres: 0.9 });
  expect(memory.observe(null, false)).toEqual({ status: 'UNKNOWN_GOAL' });
  expect(goalReward(recalled, 0, Math.PI / 4)).toBe(0);
  expect(goalReward(recalled, 0.1, 0)).toBeGreaterThan(0);
  expect(goalReward(recalled, 0.1, Math.PI)).toBeLessThan(0);
  const serialized = JSON.parse(JSON.stringify(memory.snapshot()));
  expect(() => goalMemory('actor-b', serialized)).toThrow('Incompatible');
  expect(goalMemory('actor-a', serialized).observe(null, true)).toEqual(recalled);
  for (let i = 0; i < 100; i++) memory.record(0, 0.2, false);
  expect(memory.observe(null, true).status).toBe('UNKNOWN_GOAL');
  expect(memory.snapshot().visits).toHaveLength(64);
});

test('restore the sandbox episode together with its private memory and replay identical motion', async () => {
  const env = await environment(readFileSync('public/models/q1.json', 'utf8'));
  const actor = await env.reset({ world: 'natural11', seed: 73, founder: 1,
    ticks: 8, reserve: true, movement: 'flat', walkwayMetres: 0.8 });
  const w = worldOf(128, 73, models.natural11);
  const pose = await env.pose();
  const marker = w.travel(pose, 0.6).up;
  const sensed = senseMarker(w, pose, marker);
  expect(sensed).toMatchObject({ bearing: 0, metres: 0.6 });
  expect(senseMarker(w, pose, marker, 0.4)).toBeNull();
  expect(senseMarker(w, pose, w.travel(pose, -0.6).up)).toBeNull();
  let memory = goalMemory(actor);
  memory.observe(sensed, true);
  const advance = async (move: 'left' | 'right' | 'move') => {
    const event = await env.step(() => move);
    memory.record(event.diagnostic!.headingDelta, event.diagnostic!.movedMetres, event.blocked);
  };
  await advance('left');
  const saved = JSON.parse(JSON.stringify({ episode: env.episodeCheckpoint(), memory: memory.snapshot() }));
  await advance('right');
  await advance('move');
  const expected = { snapshot: await env.checkpoint(), memory: memory.snapshot() };
  await expect(env.resumeEpisode(saved.episode, 'other')).rejects.toThrow('Incompatible');
  await env.resumeEpisode(saved.episode, actor);
  memory = goalMemory(actor, saved.memory);
  await advance('right');
  await advance('move');
  expect({ snapshot: await env.checkpoint(), memory: memory.snapshot() }).toEqual(expected);
}, 180_000);
