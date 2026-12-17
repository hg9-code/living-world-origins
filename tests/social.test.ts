import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { MultiAgentEnvironment as Env } from '../src/social/environment';
import {
  SocialExperienceEvaluator,
  design,
  fieldTrial,
  conditions,
} from '../src/social/experiments';
import { ObservationalLearner } from '../src/social/learner';
import { calls, type Act } from '../src/social/protocol';
import { PolicyValidator } from '../src/rl/checkpoint';
import { harvest, patch, regrow } from '../src/social/ecology';
import { validateAction } from '../src/safety';

const teacher = async () =>
  (await PolicyValidator.load(readFileSync('public/models/q1.json', 'utf8')))
    .table;
const lesson = { humans: 2, scene: 'lesson' } as const;
const grove = { humans: 2, scene: 'grove' } as const;
test('identities, memory, experience, physiology and updates are private', () => {
  const e = new Env(5, {
    ...grove,
    profiles: [{ policy: 'individual' }, { policy: 'individual' }],
  });
  e.step({ a0: 'consume', a1: 'rest' });
  expect(e.getActiveAgents()).toEqual(['a0', 'a1']);
  expect(e.observe('a0').physiology.hunger).toBeLessThan(
    e.observe('a1').physiology.hunger,
  );
  expect(e.getAgentReward('a0')).toBeGreaterThan(e.getAgentReward('a1'));
  const a = e.inspect('a0'),
    b = e.inspect('a1');
  expect(a.adaptation).not.toEqual(b.adaptation);
  expect(a.history[0].action).toBe('consume');
  a.memory.recent.length = 0;
  expect(e.inspect('a0').memory.recent.length).toBe(2);
  expect(b.history[0].action).toBe('rest');
  expect(Object.isFrozen(a.history[0].after.witness)).toBe(true);
});
test('real contact records private episodes only', () => {
  const e = new Env(4, grove);
  e.step({ a0: 'interact', a1: 'stop' });
  expect(e.inspect('a0').memory.episodes).toHaveLength(1);
  expect(e.inspect('a1').memory.episodes).toHaveLength(0);
});
test('social vision respects range, orientation, occlusion and sampling cadence', () => {
  const e = new Env(2, { ...lesson, period: 10 });
  expect(e.observe('a1').neighbors).toHaveLength(1);
  e.step({ a0: 'move' });
  expect(e.observe('a1').witness.actors[0].gesture).toBe('move');
  expect(e.observe('a0').witness.actors).toHaveLength(0);
  e.step({ a0: 'rest' });
  expect(e.observe('a1').witness.tick).toBe(0);
  e.step({ a0: 'left' });
  expect(e.observe('a1').witness.tick).toBe(10);
  for (const env of [
    new Env(2, { ...lesson, profiles: [{}, { sight: 1 }] }),
    new Env(2, { ...lesson, scene: 'blocked' }),
  ]) {
    env.step({ a0: 'move' });
    expect(env.observe('a1').witness.actors).toEqual([]);
  }
});
test('hidden actions and private capabilities cannot affect the occluded observer', () => {
  const run = (action: Act, effort: number) => {
    const e = new Env(8, {
      ...lesson,
      scene: 'blocked',
      profiles: [{ effort }, { policy: 'social' }],
    });
    e.step({ a0: action, a1: 'rest' });
    return [e.observe('a1'), e.inspect('a1'), e.getAgentReward('a1')];
  };
  expect(run('move', 0.07)).toEqual(run('rest', 0.3));
});
test('sound is physical, quantized, limited and attenuated through a barrier', () => {
  function hear(action: Act, blocked = false, hearing = 9) {
    const e = new Env(1, {
      ...lesson,
      scene: blocked ? 'blocked' : 'lesson',
      profiles: [{}, { hearing }],
    });
    e.step({ a0: action });
    return e.observe('a1').witness.pulses;
  }
  const pulses = calls.map((a) => hear(a)[0]);
  expect(new Set(pulses.map((p) => p.tone)).size).toBe(5);
  expect(Object.keys(pulses[0]).sort()).toEqual([
    'bearing',
    'intensity',
    'tone',
  ]);
  expect(hear('warn', true)[0].intensity).toBeLessThan(pulses[0].intensity);
  expect(hear('warn', false, 2)).toHaveLength(0);
  expect(hear('stop')).toHaveLength(0);
});
test('only visible action-stimulus pairs produce one demonstration per sample', () => {
  const e = new Env(1, lesson);
  e.step({ a0: 'move' });
  const witness = e.observe('a1').witness;
  const learner = new ObservationalLearner();
  expect(learner.witness(witness)).toBe(1);
  expect(learner.witness(witness)).toBe(0);
  expect(learner.demos.entries()[0].action).toBe('move');
  expect(learner.witness({ ...witness, tick: 5, shapes: [] })).toBe(0);
  expect(JSON.stringify(witness)).not.toMatch(
    /health|reward|memory|policy|seed|nutrition|intention|agentId/,
  );
});
test('learner and animal controllers cannot import the simulator', () => {
  for (const file of ['learner', 'wildlife', 'exchange']) {
    const source = readFileSync('src/social/' + file + '.ts', 'utf8');
    for (const dep of ts.preProcessFile(source, true, true).importedFiles)
      expect(['../agent/protocol', '../rl/policy', './protocol']).toContain(
        dep.fileName,
      );
  }
});
test('contention rotates deterministically and action object order cannot choose a winner', () => {
  const a = new Env(1, grove),
    b = new Env(1, grove);
  a.step({ a1: 'consume', a0: 'consume' });
  b.step({ a0: 'consume', a1: 'consume' });
  expect(a.serializeState()).toEqual(b.serializeState());
  expect(a.metrics()).toMatchObject({ contests: 1, plants: 1 });
  expect(a.getAgentReward('a0')).toBeGreaterThan(0);
  const c = new Env(1, grove);
  c.step();
  c.step({ a0: 'consume', a1: 'consume' });
  expect(c.getAgentReward('a1')).toBeGreaterThan(0);
});
test('finite plant stock regenerates without agent action and never exceeds capacity', () => {
  const e = new Env(3, grove);
  e.step({ a0: 'consume' });
  expect(e.view().patches[0].stock).toBe(0);
  e.step({ a1: 'consume' });
  expect(e.metrics().plants).toBe(1);
  e.step();
  e.step();
  expect(e.view().patches[0].stock).toBe(1);
  const p = patch('plant', 0, 0, 1, 1);
  expect(harvest(p, 0)).toBe(true);
  expect(harvest(p, 0)).toBe(false);
  for (let t = 0; t < 20; t++) regrow(p, t);
  expect(p.stock).toBe(1);
});
test('shared access is counted separately from standing near a plant or yielding', () => {
  const e = new Env(4, { ...grove, scene: 'pool' });
  e.step({ a0: 'drink', a1: 'drink' });
  expect(e.metrics()).toMatchObject({ drinks: 2, shared: 1 });
  const p = new Env(5, grove);
  p.step({ a0: 'yield', a1: 'consume' });
  expect(p.metrics()).toMatchObject({ plants: 1, yielded: 1, shared: 0 });
  expect(p.getAgentReward('a0')).toBeLessThan(0);
});
test('simultaneous movement does not overlap bodies', () => {
  const e = new Env(2, { ...grove, scene: 'pool' });
  for (let i = 0; i < 4; i++) e.step({ a0: 'move', a1: 'move' });
  const [a, b] = e.view().bodies;
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(0.5);
});
test('scripted herbivores use real stock and a depleted plant cannot feed a human', () => {
  const e = new Env(3, { ...grove, humans: 1, animals: 2 });
  e.step();
  expect(e.metrics()).toMatchObject({ grazed: 1, plants: 1, contests: 1 });
  e.step({ a0: 'consume' });
  expect(e.getAgentReward('a0')).toBeLessThan(0);
  expect(e.view().bodies.map((a) => a.species)).toEqual([
    'human',
    'hare',
    'deer',
  ]);
});
test('invalid simultaneous actions reject the whole batch before any movement or feeding', () => {
  const e = new Env(42, grove);
  const before = e.view();
  for (const action of [
    'attack',
    'hunt',
    'kill',
    'eat-meat',
    null,
    { kind: 'move' },
  ]) {
    expect(() => e.step({ a0: 'consume', a1: action as Act })).toThrow();
    expect(e.round).toBe(0);
    expect(e.view()).toEqual(before);
  }
  expect(e.metrics().violations).toBe(6);
  for (const entityClass of ['humanoid', 'fauna'] as const)
    expect(
      validateAction(
        { kind: 'consume' },
        { material: 'animal', entityClass, wouldIntentionallyHarm: false },
      ).allowed,
    ).toBe(false);
});
test('same seed reproduces mixed learning, ecology, wildlife and future decisions after restore', () => {
  const e = new Env(123, {
    humans: 2,
    animals: 2,
    profiles: [{ policy: 'social' }, { policy: 'individual' }],
    noise: 0.1,
  });
  for (let i = 0; i < 18; i++) e.step();
  const b = new Env(2);
  b.restoreState(e.serializeState());
  expect(b.inspect('a0')).toEqual(e.inspect('a0'));
  for (let i = 0; i < 10; i++) {
    e.step();
    b.step();
  }
  expect(b.serializeState()).toEqual(e.serializeState());
  expect(b.view()).toEqual(e.view());
  expect(b.metrics()).toEqual(e.metrics());
  expect(b.inspect('a1')).toEqual(e.inspect('a1'));
});
test('corrupt snapshots fail atomically', () => {
  const e = new Env(2, lesson);
  e.step({ a0: 'left' });
  const s = e.serializeState();
  expect(() => e.restoreState(s.replace('left', 'rest'))).toThrow();
  expect(e.serializeState()).toBe(s);
});
test('agent lifecycle, reset and capacity limits', () => {
  const e = new Env(2, { ...lesson, horizon: 2 });
  e.step();
  e.step();
  expect(e.getActiveAgents()).toEqual([]);
  expect(() => e.step()).toThrow();
  e.reset(3);
  expect(e.round).toBe(0);
  expect(e.inspect('a0').history).toHaveLength(0);
  expect(() => new Env(2, { humans: 17 })).toThrow();
  const starve = new Env(1, grove);
  while (starve.getActiveAgents().length) starve.step();
  expect(starve.getAgentStatus('a0').health).toBe(0);
});
test('five matched conditions start privately and test without teachers', async () => {
  const model = await teacher();
  const evaluator = new SocialExperienceEvaluator();
  const students = conditions.map((c) => evaluator.train(model, c, 0));
  const [alone, visible, random, blocked] = students;
  expect(blocked.examples).toBe(0);
  expect(blocked.table).toEqual(alone.table);
  expect(visible.examples).toBeGreaterThan(0);
  expect(visible.table).not.toEqual(model);
  expect(random.table).not.toEqual(visible.table);
  const before = JSON.stringify(visible);
  expect(evaluator.evaluate(visible, true, 6)).toEqual(
    evaluator.evaluate(visible, true, 6),
  );
  expect(JSON.stringify(visible)).toBe(before);
  expect(fieldTrial(students, 0).metrics.violations).toBe(0);
  expect(new Set(Object.values(design.seeds)).size).toBe(4);
  const demo = JSON.parse(readFileSync('src/social/demo.json', 'utf8'));
  expect(demo.tables).toEqual([visible.table, alone.table]);
});
test('optional personal exchange policies can signal without sharing their parameters', () => {
  const env = new Env(450002000, {
    humans: 2,
    profiles: [
      { policy: 'individual', exchange: true },
      { policy: 'social', exchange: true },
    ],
  });
  for (let i = 0; i < 20; i++) env.step();
  expect(env.metrics().signals).toBeGreaterThan(0);
  expect(env.inspect('a0').exchange).not.toEqual(env.inspect('a1').exchange);
  const other = new Env(0);
  other.restoreState(env.serializeState());
  expect(other.inspect('a1').exchange).toEqual(env.inspect('a1').exchange);
});
test('social table loading checks dimensions and does not alias previous parameters', () => {
  const table = { scan: Array(9).fill(0) };
  const learner = new ObservationalLearner(table);
  table.scan[0] = 100;
  expect(learner.parameters().scan[0]).toBe(0);
  expect(() => new ObservationalLearner({ scan: [1] })).toThrow();
  expect(
    () => new ObservationalLearner({ scan: Array(9).fill(NaN) }),
  ).toThrow();
});
