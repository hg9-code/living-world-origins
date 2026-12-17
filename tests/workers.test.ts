import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { nodePort } from '../scripts/node-port.mjs';
import { WorkerManager, WorkerPool } from '../src/workers/pool';
import { TrainingSession, simulate } from '../src/workers/runtime';
import { LiveSession } from '../src/workers/live';
import {
  ComputePerformanceMonitor,
  AdaptiveTrainingScheduler,
} from '../src/workers/scheduler';
import { envelope, validate, pinned } from '../src/workers/protocol';
import { Replay, stride, width, unpack } from '../src/workers/codec';
import { ModelRegistry, passes, evaluate } from '../src/workers/models';
import { seal, recover } from '../src/workers/storage';
import { save } from '../src/rl/checkpoint';

const base = readFileSync('public/models/q1.json', 'utf8');
const scheduler = () =>
  new AdaptiveTrainingScheduler(new ComputePerformanceMonitor(), true);
it('runs three real workers, transfers ownership and reproduces independent decisions', async () => {
  const pool = new WorkerPool(nodePort, 3);
  try {
    const live = new LiveSession(pool, scheduler(), base, () => {});
    const w = pool.create('training');
    expect(() => pool.create('simulation')).toThrow();
    await Promise.all([live.open(), w.ready()]);
    const row = new Float64Array([1, 2]);
    const probe = w.run('probe', row);
    expect(row.byteLength).toBe(0);
    expect(Array.from(await probe)).toEqual([1, 2]);
    await w.run('start', 7);
    await Promise.all([
      live.advance(),
      w.run('train', { episodes: 2, ms: 25 }),
    ]);
    await w.run('pause', null);
    const text = await w.run('checkpoint', null);
    expect(w.state).toBe('paused');
    await expect(w.run('train', { episodes: 1, ms: 5 })).rejects.toThrow();
    await w.run('stop', null);
    await w.run('restore', text);
    await w.run('resume', null);
    const step = await w.run('train', { episodes: 1, ms: 1 });
    expect(step.episode).toBe(JSON.parse(text).model.episode + 1);
    const initial = await live.simulation.run('batch', 4);
    expect(initial.length).toBe(4 * stride);
    expect(initial[7 + 8]).not.toBe(initial[stride + 7 + 8]);
    await live.reset();
    await live.advance();
    expect(Array.from(await live.simulation.run('batch', 4))).toEqual(
      Array.from(initial).map((x, i) => (i % stride === 1 ? 2 : x)),
    );
    expect(await live.simulation.run('simulate', { seed: 17, rounds: 8 })).toBe(
      simulate(17, 8),
    );
    await expect(
      live.inference.run('load', { checkpoint: text, approval: pinned }),
    ).rejects.toThrow();
  } finally {
    pool.terminate();
  }
  expect(pool.list()).toHaveLength(0);
}, 30000);
it('times out a silent port, rejects overflow and ignores obsolete replies on recovery', async () => {
  let generation = 0;
  const w = new WorkerManager(
    1,
    'training',
    (_, receive) => {
      const n = ++generation;
      return {
        close() {},
        post(p) {
          if (n > 1) receive({ ...p, type: 'result', payload: true });
        },
      };
    },
    1,
  );
  const failed = expect(w.run('ping', null, 1, 15)).rejects.toThrow(/timeout/);
  await expect(w.ready()).rejects.toThrow(/Backpressure/);
  await failed;
  await w.recover();
  expect(w.generation).toBe(2);
  w.terminate();
  await expect(w.ready()).rejects.toThrow();
});
it('cancels in flight and queued jobs', async () => {
  const w = new WorkerManager(1, 'simulation', () => ({
    post() {},
    close() {},
  }));
  const both = [w.ready(), w.ready()].map((p) =>
    expect(p).rejects.toThrow(/Cancelled/),
  );
  w.cancel(1);
  await Promise.all(both);
  expect(w.depth).toBe(0);
});
it('rejects side channels, incompatible versions, malformed rows and unsafe actions', () => {
  const senses = new Float64Array(width);
  const p = envelope(1, 1, 1, 'infer', { ids: [0], senses });
  validate(p, 'inference', true);
  for (const bad of [
    { ...p, protocol: 2 },
    { ...p, payload: { ids: [0], senses, memory: [] } },
    { ...p, payload: { ids: [0], senses: new Float64Array(1) } },
  ])
    expect(() => validate(bad, 'inference', true)).toThrow();
  senses[70] = 2;
  expect(() => validate(p, 'inference', true)).toThrow();
  for (const unsafe of ['kill', 'hunt', 'eatAnimal'])
    expect(() =>
      validate(
        envelope(1, 1, 1, 'step', {
          round: 0,
          epoch: 1,
          actions: [unsafe, null, null, null],
        }),
        'simulation',
        true,
      ),
    ).toThrow();
});
it('bounds replay and preserves sampled terminal transitions in order', () => {
  const r = new Replay(2, 2),
    o = unpack(new Float64Array(width));
  for (let i = 0; i < 5; i++)
    r.append(
      0,
      1,
      { ...o, tick: i * 5 },
      'stop',
      i,
      { ...o, tick: i * 5 + 5 },
      i === 3,
      false,
    );
  expect(r.stats()).toMatchObject({ count: 2, evicted: 2, sampledOut: 1 });
  expect(r.batch(2)[5]).toBe(1);
  expect(r.batch(2)[stride + 4]).toBe(4);
});
it('reproduces uninterrupted training byte for byte and falls back on corruption', async () => {
  const a = new TrainingSession(),
    b = new TrainingSession();
  a.start(713);
  for (let i = 0; i < 10; i++) a.train({ episodes: 1, ms: 5 });
  const text = await a.save(),
    r = await seal('candidate', text);
  await expect(
    recover([{ ...r, checksum: 'x' }, r], 'candidate'),
  ).resolves.toBe(text);
  await expect(recover([r], 'approved')).rejects.toThrow();
  await expect(
    b.restore(await save({ ...JSON.parse(text).model, modelVersion: 2 })),
  ).rejects.toThrow();
  await b.restore(text);
  b.control('resume');
  for (const t of [a, b])
    for (let i = 0; i < 20; i++) t.train({ episodes: 1, ms: 1 });
  expect(await a.save()).toBe(await b.save());
});
it('rejects equal scores, never auto-promotes and can undo a fixture approval', async () => {
  const registry = new ModelRegistry();
  await registry.bootstrap(base);
  const t = new TrainingSession();
  t.start(10);
  t.train({ episodes: 1, ms: 1 });
  const id = await registry.submit(await t.save());
  expect(() => registry.approve(id)).toThrow();
  const report = await evaluate(base, base);
  expect(report.passed).toBe(false);
  const incumbent = { ...report.incumbent, success: [0, 0, 0, 0] };
  const candidate = { ...incumbent, success: [1, 0, 0, 0], latency: 1 };
  expect(passes({ ...candidate, violations: 1 }, incumbent)).toBe(false);
  await registry.review(id, {
    evaluate: async () => ({
      ...report,
      hash: id,
      passed: true,
      candidate,
      incumbent,
    }),
  });
  expect(registry.active?.id).toBe(pinned);
  registry.approve(id);
  expect(registry.active?.id).toBe(id);
  registry.rollback();
  expect(registry.active?.id).toBe(pinned);
}, 15000);
it('limits mobile work and suspends for visibility, memory, frame or latency pressure', () => {
  const s = scheduler();
  expect(s.allowance(0)).toBe(0);
  s.mode = 'auto';
  s.frameMs = 18;
  expect(s.allowance(0)).toBe(3);
  s.charge(40);
  expect(s.allowance(500)).toBe(0);
  expect(s.allowance(1000)).toBe(3);
  for (const key of ['hidden', 'pressure'] as const) {
    s[key] = true;
    expect(s.allowance(1000)).toBe(0);
    s[key] = false;
  }
  s.frameMs = 55;
  expect(s.allowance(1000)).toBe(0);
  s.frameMs = 17;
  s.monitor.add('simulation', 50);
  expect(s.allowance(1000)).toBe(0);
});

it('rejects uncorrelated results and malformed replay metadata', async () => {
  const w = new WorkerManager(2, 'simulation', (_, receive) => ({
    post(p) {
      receive({ ...p, id: p.id + 1, type: 'result', payload: true });
    },
    close() {},
  }));
  await expect(w.ready()).rejects.toThrow(/Correlation/);
  expect(w.state).toBe('failed');
  const row = new Float64Array(stride);
  expect(() =>
    validate(
      { ...envelope(1, 1, 1, 'batch', row), type: 'result' },
      'simulation',
      false,
    ),
  ).toThrow();
});

it('ignores stale live latency only while the scene is paused', () => {
  const s = scheduler();
  s.mode = 'manual';
  s.monitor.add('inference', 60);
  expect(s.allowance(0)).toBe(0);
  s.scenePaused = true;
  expect(s.allowance(1)).toBeGreaterThan(0);
  s.frameMs = 60;
  expect(s.allowance(2)).toBe(0);
});
