import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { environment } from '../src/training/environment';
import { learner, type Table } from '../src/training/survival-q';

test('a real planetary episode trains, truncates and resets deterministically', async () => {
  const env = await environment(readFileSync('public/models/q1.json', 'utf8'));
  const config = { seed: 713, ticks: 2, reserve: true };
  const table: Table = {};
  const policy = learner(table, config.seed, 0.2);
  const actor = await env.reset(config);
  const opening = await env.checkpoint();
  const first = await env.step((observation) => policy.choose(observation));
  expect(env.observe()?.carry?.food).toBe(2);
  expect(first.actor).toBe(actor);
  expect(first.truncated).toBe(false);
  policy.record(first.reward);
  const last = await env.step((observation) => policy.choose(observation));
  expect(last.truncated).toBe(true);
  expect(last.terminated).toBe(false);
  expect(policy.updates).toBe(1);
  expect(await env.checkpoint()).not.toEqual(opening);
  await expect(env.step(() => 'stop')).rejects.toThrow('Reset before stepping');
  expect(await env.reset(config)).toBe(actor);
  const restored = JSON.parse((await env.checkpoint()).data);
  const original = JSON.parse(opening.data);
  expect(restored.session).not.toBe(original.session);
  delete restored.session;
  delete original.session;
  expect(restored).toEqual(original);
  expect(env.observe()).toBeUndefined();
  expect(env.done()).toBe(false);
}, 60_000);

test('natural11 reserve variants preserve the spawn and keep reserve accounting out of policy input', async () => {
  const env = await environment(readFileSync('public/models/q1.json', 'utf8'));
  const config = { world: 'natural11', seed: 73, ticks: 1 } as const;
  const select = (snapshot: Awaited<ReturnType<typeof env.checkpoint>>, id: string) =>
    JSON.parse(snapshot.data).regions.flatMap((region: { actors: { id: string }[] }) => region.actors)
      .find((actor: { id: string }) => actor.id === id);
  const id = await env.reset({ ...config, reserve: true });
  const supplied = await env.checkpoint();
  const use = await env.step((input) => {
    expect(input.observation).not.toHaveProperty('reserve');
    expect(input.observation).not.toHaveProperty('world');
    return 'stop';
  });
  expect(use.reserveUsed?.water).toBeGreaterThan(0);
  expect(await env.reset({ ...config, reserve: false })).toBe(id);
  const empty = await env.checkpoint();
  expect(select(empty, id)).toEqual({
    ...select(supplied, id),
    reserve: { food: 0, water: 0, energy: 0 },
  });
  expect((await env.step(() => 'stop')).reserveUsed?.water).toBe(0);
}, 240_000);

test('natural11 drinks from an accessible bank outside its view and records natural relief', async () => {
  const env = await environment(readFileSync('public/models/q1.json', 'utf8'));
  const config = { world: 'natural11', seed: 73, ticks: 1, reserve: false, focus: 'water', waterCase: 'W6' } as const;
  const actor = await env.reset(config);
  expect(env.fixture()?.source.distance).toBeLessThanOrEqual(1.2);
  const first = await env.step(({ observation, baseline }) => {
    expect(observation.waterAtHand).toBe(true);
    expect(observation).not.toHaveProperty('source');
    expect(observation).not.toHaveProperty('routeMetres');
    return baseline;
  });
  expect(first.actor).toBe(actor);
  expect(first.drinking?.natural).toBe(true);
  expect(first.drinking?.source?.position).toHaveLength(3);
  expect(first.physiology.thirst).toBeLessThan(first.drinking!.thirstBefore);
  expect(first.reserveUsed?.water).toBe(0);
}, 150_000);
