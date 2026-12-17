import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import ts from 'typescript';
import { Survival } from '../src/simulation/survival';
import {
  choices,
  Encoder,
  RLPolicy,
  random,
  type Choice,
} from '../src/rl/policy';
import { ExperienceCollector, ExperienceBuffer } from '../src/rl/experience';
import { RewardCalculator, weights } from '../src/rl/reward';
import { EpisodeManager, seedFor } from '../src/rl/episode';
import { PolicyEvaluator, controller } from '../src/rl/evaluator';
import { PolicyValidator, save, checkpoint } from '../src/rl/checkpoint';
import { PolicyRegistry } from '../src/rl/registry';
import { RLTrainer, settings } from '../src/rl/trainer';
import { validateAction } from '../src/safety';

const packaged = () =>
  PolicyValidator.load(readFileSync('public/models/q1.json', 'utf8'));

test('encoder is observation-only and remembers one previous bearing privately', () => {
  const o = new Survival(1, 'both').observe();
  const visible = {
    ...o,
    vision: [
      { bearing: -0.6, hue: 0.32, distanceBand: 1 as const, angularSize: 0.4 },
    ],
  };
  const hidden = { ...visible, vision: [] };
  const a = new Encoder(),
    b = new Encoder();
  const extra = {
    ...visible,
    x: 34,
    seed: 0,
    vision: [{ ...visible.vision[0], nutrition: 99 }],
  };
  expect(a.encode(visible)).toBe('310003');
  expect(new Encoder().encode(extra)).toBe(new Encoder().encode(visible));
  expect(a.encode(hidden)).not.toBe(b.encode(hidden));
  expect(a.encode(hidden)).toBe(b.encode(hidden));
});
test('learning inference module has no imports except observation types', () => {
  const code = readFileSync('src/rl/policy.ts', 'utf8');
  expect(
    ts.preProcessFile(code, true, true).importedFiles.map((f) => f.fileName),
  ).toEqual(['../agent/protocol']);
  expect(code).not.toMatch(/\b(require|import|eval)\s*\(/);
});
test('greedy selection responds to learned parameters and all actions are legal choices', () => {
  const o = new Survival(1, 'food').observe();
  for (let i = 0; i < choices.length; i++) {
    const policy = new RLPolicy(
      { [new Encoder().encode(o)]: choices.map((_, j) => Number(j === i)) },
      random(1),
    );
    expect(policy.act(o)).toBe(choices[i]);
  }
});
test('reward sums sensed changes and penalizes waiting and blocked movement', () => {
  const o = new Survival(1, 'water').observe(),
    calc = new RewardCalculator();
  const better = {
    ...o,
    physiology: { ...o.physiology, thirst: o.physiology.thirst - 0.5 },
  };
  expect(calc.calculate(o, better).reward).toBeCloseTo(
    weights.recovery * 0.5 - weights.time,
  );
  expect(calc.calculate(o, o).reward).toBeLessThan(0);
  expect(calc.calculate(o, { ...o, touch: ['blocked'] }).reward).toBeLessThan(
    calc.calculate(o, o).reward,
  );
  expect(
    new RewardCalculator({ ...weights, recovery: 0 }).calculate(o, better)
      .reward,
  ).toBe(-weights.time);
});
test('buffer wraps chronologically and rejects malformed frames', () => {
  const collector = new ExperienceCollector(new ExperienceBuffer(2));
  const env = new Survival(1, 'water');
  for (let i = 0; i < 4; i++) collector.record(env.step('stop'), 1, 'q1');
  const rows = collector.buffer.entries();
  expect(rows.map((t) => t.tick)).toEqual([10, 15]);
  const t = rows[0];
  expect(() => collector.buffer.push({ ...t, reward: NaN })).toThrow();
  expect(() =>
    collector.buffer.push({
      ...t,
      observation: { ...t.observation, hearing: Array(9).fill({}) },
    }),
  ).toThrow();
  expect(() => new ExperienceBuffer(0)).toThrow();
});
test('failure, truncation and last transition survive episode boundaries', () => {
  const env = new Survival(3, 'food', { horizon: 1 });
  expect(env.step('stop')).toMatchObject({
    terminated: false,
    truncated: true,
    outcome: 'limit',
  });
  expect(() => env.step('move')).toThrow();
  const m = new EpisodeManager();
  for (let i = 0; i < 2; i++) {
    const result = m.run(3, 'food', { act: () => 'stop' }, 'test', i);
    expect(result.outcome).toBe('failure');
    const rows = m.collector.buffer.entries().filter((t) => t.episode === i);
    expect(rows[0].tick).toBe(0);
    expect(rows.at(-1)).toMatchObject({
      terminated: true,
      truncated: false,
      outcome: 'failure',
    });
  }
});
test('resource tasks succeed only after physiological restoration', async () => {
  const model = await packaged();
  for (const task of ['water', 'food'] as const) {
    const m = new EpisodeManager();
    const r = m.run(
      100000000,
      task,
      controller('trained', model.table, 100000000),
      'demo',
    );
    expect(r.outcome).toBe('success');
    const t = m.collector.buffer.entries().at(-1)!;
    expect(t.action).toBe(task === 'food' ? 'consume' : 'drink');
    expect(t.components.recovery).toBeGreaterThan(0);
    expect(t.terminated).toBe(true);
    expect(t.truncated).toBe(false);
  }
});
test('unsafe commands and animal-derived resources are rejected independently of reward', () => {
  const env = new Survival(3, 'both');
  const o = env.observe();
  for (const illegal of ['hunt', 'attack', 'kill', null, {}, 'consume-meat']) {
    expect(() => env.step(illegal as Choice)).toThrow();
    expect(env.observe()).toBe(o);
  }
  expect(env.violations).toBe(6);
  expect(env.audit().every((e) => e.outcome === 'rejected')).toBe(true);
  for (const kind of ['drink', 'consume'] as const) {
    expect(
      validateAction(
        { kind },
        {
          entityClass: 'fauna',
          material: 'animal',
          wouldIntentionallyHarm: false,
        },
      ).allowed,
    ).toBe(false);
    expect(
      validateAction(
        { kind },
        {
          entityClass: 'flora',
          material: 'plant',
          wouldIntentionallyHarm: true,
        },
      ).allowed,
    ).toBe(false);
  }
  expect(JSON.stringify(o)).not.toMatch(/violations|reason|nutrition|seed/);
});
test('empty interaction does not feed or reveal the nearest target', () => {
  for (const a of ['drink', 'consume'] as const) {
    const env = new Survival(0, 'both');
    expect(env.step(a).nextObservation).toEqual(
      new Survival(0, 'both').step('stop').nextObservation,
    );
  }
});
test('seed partitions are disjoint and bounded', () => {
  const seeds = new Set<number>();
  for (const split of ['train', 'validation', 'test'] as const)
    for (let i = 0; i < 12000; i++) seeds.add(seedFor(split, i));
  expect(seeds.size).toBe(36000);
  expect(() => seedFor('train', 1e8)).toThrow();
});
test('evaluation is deterministic and leaves the table unchanged', async () => {
  const { table } = await packaged();
  const before = JSON.stringify(table);
  const run = () =>
    new PolicyEvaluator().evaluate(table, 'trained', 'validation', 10).results;
  expect(run()).toEqual(run());
  expect(JSON.stringify(table)).toEqual(before);
});
test('small CPU training cycle survives interruption and restores exact parameters', async () => {
  const config = { ...settings, episodes: 40 };
  const full = new RLTrainer(config),
    partial = new RLTrainer(config);
  for (let i = 0; i < 40; i++) full.trainOne();
  for (let i = 0; i < 17; i++) partial.trainOne();
  const validate = (t: RLTrainer) =>
    new PolicyEvaluator()
      .evaluate(t.table, 'trained', 'validation', 5)
      .results.map((r) => r.success);
  const text = await save(checkpoint(partial, validate(partial)));
  const m = await PolicyValidator.load(text);
  const resumed = new RLTrainer(m.config, m.table, m.episode, m.steps);
  while (resumed.episode < 40) resumed.trainOne();
  expect(
    Object.values(resumed.table)
      .flat()
      .some((x) => x !== 0),
  ).toBe(true);
  expect(await save(checkpoint(resumed, validate(resumed)))).toEqual(
    await save(checkpoint(full, validate(full))),
  );
});
test('incompatible, corrupt and oversized checkpoints fail closed', async () => {
  const m = await packaged();
  for (const field of [
    'modelVersion',
    'algorithm',
    'observationVersion',
    'actionVersion',
  ]) {
    await expect(
      PolicyValidator.load(await save({ ...m, [field]: 2 })),
    ).rejects.toThrow();
  }
  await expect(
    PolicyValidator.load((await save(m)).replace('"seed":713', '"seed":714')),
  ).rejects.toThrow();
  await expect(PolicyValidator.load('x'.repeat(1000001))).rejects.toThrow();
  expect(() => PolicyValidator.check({ ...m, table: { bad: [1] } })).toThrow();
});
test('explicit promotion re-evaluates, isolates copies and supports rollback', async () => {
  const registry = new PolicyRegistry(),
    m = await packaged();
  expect(() => registry.rollback()).toThrow();
  registry.promote(m);
  const other = structuredClone(m);
  other.config.seed++;
  registry.promote(other);
  expect(registry.current()?.config.seed).toBe(714);
  expect(registry.rollback()).toEqual(m);
  const weak = structuredClone(m);
  Object.values(weak.table).forEach((row) => row.fill(0));
  expect(() => registry.promote(weak)).toThrow();
  expect(registry.current()).toEqual(m);
});
