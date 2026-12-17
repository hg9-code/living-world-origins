import { expect, test } from 'vitest';
import { NPCBrain, WorkingMemory } from '../src/agent/brain';
import { actions, type Action } from '../src/agent/protocol';
import { Environment } from '../src/simulation/environment';
import { generate } from '../src/simulation/world';

test('working memory wraps and expires by tick', () => {
  const m = new WorkingMemory(2, 4),
    env = new Environment();
  m.remember(env.observe());
  for (let i = 0; i < 2; i++) m.remember(env.step('stop').nextObservation);
  expect(m.entries().map((o) => o.tick)).toEqual([1, 2]);
  for (let i = 0; i < 4; i++) env.step('rest');
  m.remember(env.observe());
  expect(JSON.parse(JSON.stringify(m))).toEqual([env.observe()]);
});
test('episodes are selective, bounded and private', () => {
  const a = new NPCBrain(4, 4, 2),
    b = new NPCBrain();
  const env = new Environment();
  b.receive(env.observe());
  const original = b.serialize();
  for (let tick = 0; tick < 5; tick++) {
    const o = env.step('observe').nextObservation;
    a.receive({ ...o, touch: tick === 4 ? ['ground'] : ['ground', 'blocked'] });
  }
  expect(
    JSON.parse(a.serialize()).episodes.map((o: { tick: number }) => o.tick),
  ).toEqual([3, 4]);
  expect(b.serialize()).toBe(original);
  expect(a).not.toHaveProperty('world');
  // @ts-expect-error a raw world is not a sensory DTO
  if (false) a.receive(generate(0));
});
test('sensor refresh cadence leaves body and contacts live', () => {
  const env = new Environment(3, { period: 3 });
  const first = env.observe();
  const next = env.step('left').nextObservation;
  expect(next.vision).toBe(first.vision);
  expect(next.proprioception.orientation).not.toBe(
    first.proprioception.orientation,
  );
  env.step('stop');
  expect(env.step('stop').nextObservation.sampledAt).toBe(3);
});
test('seeds reproduce full trajectories, reset clears history', () => {
  const env = new Environment();
  const seeds = new Set<string>();
  for (let seed = 0; seed < 12; seed++) {
    const run = () => {
      env.reset(seed);
      const transitions = [];
      for (let i = 0; i < 100; i++) transitions.push(env.step(env.propose()));
      return JSON.stringify(transitions);
    };
    const first = run();
    expect(run()).toBe(first);
    seeds.add(first);
  }
  expect(seeds.size).toBe(12);
});
test('seeded environments always contain each resource and obstacle', () => {
  for (let i = 0; i < 50; i++)
    expect(new Set(generate(i).objects.map((o) => o.kind))).toEqual(
      new Set(['rock', 'water', 'plant']),
    );
});
test('snapshot restores observations, noise, cached sensors, memory and future transitions', () => {
  const a = new Environment(9, { noise: 0.2, period: 4 });
  for (let i = 0; i < 103; i++) a.step(actions[i % actions.length]);
  const b = new Environment();
  expect(b.restoreState(a.serializeState())).toEqual(a.observe());
  expect(b.memorySnapshot()).toEqual(a.memorySnapshot());
  for (let i = 0; i < 50; i++)
    expect(b.step(b.propose())).toEqual(a.step(a.propose()));
  expect(a.serializeState()).toBe(b.serializeState());
});
test('corrupt snapshots fail atomically', () => {
  const env = new Environment(2);
  env.step('move');
  const original = env.serializeState();
  for (const bad of [
    '{',
    original.replace('move', 'hunt'),
    original.replace('move', 'left'),
    original.replace('Version":1', 'Version":2'),
    ' '.repeat(150001),
  ]) {
    expect(() => env.restoreState(bad)).toThrow();
    expect(env.serializeState()).toBe(original);
  }
});
test('unsafe and malformed actions cannot advance or alter policy state', () => {
  const env = new Environment();
  const before = env.memorySnapshot();
  for (const a of [
    'attack',
    'hunt',
    'consume',
    'kill',
    'teleport',
    {},
    null,
    undefined,
  ]) {
    expect(() => env.step(a as Action)).toThrow('Invalid action');
    expect(env.tick).toBe(0);
    expect(env.memorySnapshot()).toBe(before);
  }
  expect(env.audit()).toHaveLength(8);
  expect(JSON.stringify(env.observe())).not.toContain('rejected');
});
test('episode limits, reward and physiological termination are distinct', () => {
  const env = new Environment(4, { horizon: 1 });
  expect(env.step('observe')).toMatchObject({
    terminated: false,
    truncated: true,
  });
  expect(() => env.step('move')).toThrow();
  const exhausted = new Environment(4, { thirstRate: 20, damage: 20 });
  const transition = exhausted.step('rest');
  expect(transition).toMatchObject({
    reward: -1,
    terminated: true,
    truncated: false,
  });
  expect(exhausted.getReward()).toBe(-1);
  expect(exhausted.reset(4).tick).toBe(0);
  expect(exhausted.getReward()).toBe(0);
});
test('rejects invalid limits and seeds', () => {
  for (const bad of [
    { period: 0 },
    { noise: 2 },
    { sight: NaN },
    { horizon: 10001 },
  ])
    expect(() => new Environment(1, bad)).toThrow();
  expect(() => new Environment(-1)).toThrow();
});

test('supervisor diagnostics are bounded, detached and absent from transitions', () => {
  const env = new Environment();
  expect(env.step('interact').nextObservation.touch).toEqual(['ground']);
  expect(env.audit()[0].outcome).toBe('miss');
  for (let i = 0; i < 80; i++) env.step('stop');
  const log = env.audit();
  expect(log).toHaveLength(64);
  log[0].outcome = 'forged';
  expect(env.audit()[0].outcome).toBe('accepted');
  expect(Object.keys(env.step('warn')).sort()).toEqual([
    'action',
    'nextObservation',
    'observation',
    'reward',
    'terminated',
    'truncated',
    'version',
  ]);
});
