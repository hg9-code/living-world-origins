import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as T from 'three';
import { terrainNodePort } from '../scripts/terrain-port.mjs';
import { buildPatch, linearColour, palette, patchEdge, type PatchArrays } from '../src/biosphere/patch-build';
import { PatchScheduler, type PatchJob } from '../src/biosphere/patch-scheduler';
import { terrainRuntime } from '../src/biosphere/terrain-runtime';
import { terrainTiles } from '../src/biosphere/mesh';
import { terrainProfiler } from '../src/biosphere/terrain-profiler';
import { relief } from '../src/biosphere/relief';
import { legacyModel, naturalModel, worldOf } from '../src/biosphere/authority';
import { cell, point } from '../src/biosphere/terrain';
import { faces } from '../src/planet/geometry';
import type { Factory } from '../src/workers/pool';
import { envelope, transfers, validate, type Envelope, type PatchReply } from '../src/workers/protocol';
import { MessageChannel } from 'node:worker_threads';

// Phase 12A.1R.2-OPT.2: worker generation, scheduling and the byte gate.
type Rec = Record<string, unknown> & {
  face: string;
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  depth: number;
  water?: Record<string, string>;
};
const reference: { seed: number; worlds: Record<string, Record<string, Rec>> } =
  JSON.parse(
    gunzipSync(readFileSync('tests/fixtures/terrain-reference.json.gz')).toString('utf8'),
  );
const digest = (a: ArrayBufferView) =>
  createHash('sha256')
    .update(Buffer.from(a.buffer, a.byteOffset, a.byteLength))
    .digest('hex')
    .slice(0, 16);
function digests(p: PatchArrays) {
  const out: Record<string, unknown> = {
    position: digest(p.position),
    normal: digest(p.normal),
    color: digest(p.color),
    splatA: digest(p.splatA),
    splatB: digest(p.splatB),
    index: digest(p.index),
  };
  if (p.water)
    out.water = Object.fromEntries(
      (['position', 'normal', 'color', 'info', 'index'] as const).map((k) => [k, digest(p.water![k])]),
    );
  return out;
}
function expected(rec: Rec) {
  const out: Record<string, unknown> = {};
  for (const k of ['position', 'normal', 'color', 'splatA', 'splatB', 'index']) out[k] = rec[k];
  if (rec.water) {
    const { indices: _, ...w } = rec.water;
    out.water = w;
  }
  return out;
}
const models = { legacy: legacyModel, natural: naturalModel };
const worldId = (id: string) => {
  const [name, radius, res] = id.split(':');
  return { model: models[name as keyof typeof models], radius: Number(radius), res: Number(res.slice(1)) };
};
// A deterministic sample covering every world, radius, resolution, face and
// depth present in the reference (plus every 40th patch).
function sample() {
  const out: { id: string; key: string; rec: Rec }[] = [];
  for (const [id, patches] of Object.entries(reference.worlds)) {
    const seen = new Set<string>();
    Object.entries(patches).forEach(([key, rec], i) => {
      const kind = rec.face + rec.depth + (rec.water ? 'w' : '');
      if (!seen.has(kind) || i % 40 === 0) out.push({ id, key, rec });
      seen.add(kind);
    });
  }
  return out;
}
const inputOf = (id: string, key: string, rec: Rec) => ({
  face: rec.face as 'E',
  a0: rec.a0,
  a1: rec.a1,
  b0: rec.b0,
  b1: rec.b1,
  res: Number(key.split(':').at(-1)),
  radius: worldId(id).radius,
});

describe('pure patch builder', () => {
  it('matches the OPT.1 reference bytes for every world, radius, face and depth sampled', () => {
    const cases = sample();
    expect(cases.length).toBeGreaterThan(400);
    const faces = new Set(cases.map((c) => c.rec.face));
    const depths = new Set(cases.map((c) => c.rec.depth));
    expect(faces.size).toBe(6);
    expect([...depths].sort()).toEqual([0, 1, 2, 3, 4]);
    expect(cases.some((c) => c.rec.water)).toBe(true);
    for (const { id, key, rec } of cases) {
      const ground = relief(reference.seed, worldId(id).model.geography);
      expect(digests(buildPatch(ground, inputOf(id, key, rec))), id + ' ' + key).toEqual(expected(rec));
    }
  });

  it('reproduces the Three.js palette and patch edge exactly', () => {
    for (const hex of Object.values(palette)) {
      const c = new T.Color(hex);
      expect(linearColour(hex)).toEqual({ r: c.r, g: c.g, b: c.b });
    }
    const edge = new T.Vector3(1, 0.25, -0.5)
      .normalize()
      .distanceTo(new T.Vector3(1, 0.5, -0.5).normalize());
    expect(patchEdge('E', 0.25, 0.5, -0.5)).toBeCloseTo(edge, 12);
  });

  it('allocates exactly sized buffers (no oversized backing store)', () => {
    const p = buildPatch(relief(73, 'continents-1'), { face: 'F', a0: -1, a1: 0, b0: -1, b1: 0, res: 24, radius: 128 });
    for (const a of [p.position, p.normal, p.color, p.splatA, p.splatB, p.index])
      expect(a.buffer.byteLength).toBe(a.byteLength);
  });
});

// ------------------------------------------------------- fake workers ----
type FakePort = {
  sent: Envelope[];
  closed: boolean;
  receive: (p: unknown) => void;
  failed: (e: Error) => void;
};
/** Ports answered by the real terrain runtime, on demand or automatically. */
function fakeWorkers(auto = true) {
  const ports: FakePort[] = [];
  const handle = terrainRuntime();
  const factory: Factory = (role, receive, failed) => {
    expect(role).toBe('terrain');
    const port: FakePort = { sent: [], closed: false, receive, failed };
    ports.push(port);
    return {
      post(packet) {
        port.sent.push(packet);
        // Readiness is always answered; patches only when `auto`.
        if (packet.kind === 'ping' || auto) queueMicrotask(() => !port.closed && receive(handle(packet)));
      },
      close() {
        port.closed = true;
      },
    };
  };
  const done = new WeakSet<Envelope>();
  const answer = (port: FakePort, n = Infinity) => {
    const pending = port.sent.filter((p) => p.kind === 'patch' && !done.has(p));
    for (const p of pending.slice(0, n)) {
      done.add(p);
      port.receive(handle(p));
    }
  };
  return { ports, factory, answer };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const world = { seed: 73, geography: 'continents-1', radius: 32 };
const ground = relief(73, 'continents-1');
const job = (key: string, priority: 0 | 1 | 2 | 3, distance: number, a0 = -1): PatchJob => ({
  key,
  priority,
  distance,
  input: { face: 'F', a0, a1: a0 + 0.25, b0: -1, b1: -0.75, res: 4, radius: 32 },
});
const patchKeys = (port: FakePort) => port.sent.filter((p) => p.kind === 'patch').map((p) => (p.payload as { key: string }).key);

describe('patch transfer', () => {
  it('transfers every geometry buffer without copying (sender buffers detach)', async () => {
    const reply = terrainRuntime()(envelope(1, 1, 1, 'patch', {
      key: 'k', epoch: 1, seed: 73, geography: 'fixture-1', terrain: 'relief-1', render: 'full', face: 'E',
      a0: 0, a1: 0.25, b0: 0, b1: 0.25, res: 16, radius: 32,
    }));
    const payload = reply.payload as PatchReply;
    expect(payload.water).not.toBeNull();
    const before = digests({ ...payload, water: payload.water ?? undefined, material: undefined });
    const list = transfers(payload);
    expect(list).toHaveLength(14); // 6 patch + 5 water + 3 (empty in 'full' mode) OPT.3 morph arrays
    const { port1, port2 } = new MessageChannel();
    const received = new Promise<PatchReply>((r) => port2.once('message', (m) => r((m as Envelope).payload as PatchReply)));
    port1.postMessage(reply, list);
    const got = await received;
    port1.close();
    port2.close();
    // Zero-copy: the sender no longer owns the buffers.
    for (const a of [payload.position, payload.normal, payload.color, payload.splatA, payload.splatB, payload.index, payload.water!.index, payload.shadeNormal, payload.morph, payload.morphNormal])
      expect(a.byteLength).toBe(0);
    expect(() => validate({ ...reply, payload: got }, 'terrain', false)).not.toThrow();
    expect(digests({ ...got, water: got.water ?? undefined, material: undefined })).toEqual(before);
  });
});

describe('patch scheduler', () => {
  let scheduler: PatchScheduler | undefined;
  afterEach(() => scheduler?.dispose());

  it('dispatches by priority, distance and arrival, one job per worker, event-driven', async () => {
    const w = fakeWorkers(false);
    scheduler = new PatchScheduler({ world, build: (i) => buildPatch(ground, i), factory: w.factory, workers: 1 });
    expect(scheduler.mode).toBe('workers');
    await tick();
    scheduler.update([job('far', 2, 5), job('near', 1, 3), job('sib', 0, 9), job('pre', 3, 0), job('near2', 1, 3, -0.5)]);
    // Bounded concurrency: one job in flight on one worker.
    expect(patchKeys(w.ports[0])).toEqual(['sib']);
    expect(scheduler.inflight).toBe(1);
    // No render frame (no update) is needed for the next dispatch: the
    // completion event itself starts it.
    for (const next of ['near', 'near2', 'far', 'pre']) {
      w.answer(w.ports[0], 1);
      await tick();
      expect(patchKeys(w.ports[0]).at(-1)).toBe(next);
    }
    w.answer(w.ports[0]);
    await tick();
    expect(scheduler.ready().map((r) => r.key)).toEqual(['sib', 'near', 'near2', 'far', 'pre']);
    expect(scheduler.stats).toMatchObject({ requested: 5, dispatched: 5, completed: 5, stale: 0 });
  });

  it('never requests a patch twice and updates priorities of queued work', async () => {
    const w = fakeWorkers(false);
    scheduler = new PatchScheduler({ world, build: (i) => buildPatch(ground, i), factory: w.factory, workers: 1 });
    await tick();
    scheduler.update([job('a', 1, 1), job('b', 2, 2), job('c', 2, 3)]);
    scheduler.update([job('a', 1, 1), job('b', 2, 2), job('c', 0, 3), job('c', 0, 3)]);
    expect(scheduler.stats.duplicates).toBe(1);
    w.answer(w.ports[0], 1);
    await tick();
    // 'c' was promoted to P0 while queued; 'a' (in flight) was not resent.
    expect(patchKeys(w.ports[0])).toEqual(['a', 'c']);
    expect(scheduler.stats.requested).toBe(3);
  });

  it('ages waiting requests so lower priorities are not starved', async () => {
    let now = 0;
    const w = fakeWorkers(false);
    scheduler = new PatchScheduler({ world, build: (i) => buildPatch(ground, i), factory: w.factory, workers: 1, agingMs: 100, now: () => now });
    await tick();
    scheduler.update([job('busy', 0, 0), job('old', 3, 9)]);
    now = 350; // 'old' has aged three classes: now level with fresh P0 work
    scheduler.update([job('busy', 0, 0), job('old', 3, 9), job('fresh', 0, 1)]);
    w.answer(w.ports[0], 1);
    await tick();
    expect(patchKeys(w.ports[0])).toEqual(['busy', 'fresh']);
    now = 450; // 'old' keeps its arrival order among equal ranks
    w.answer(w.ports[0], 1);
    await tick();
    expect(patchKeys(w.ports[0])).toEqual(['busy', 'fresh', 'old']);
  });

  it('rejects stale results after camera movement and world switches, and bounds the queue', async () => {
    const w = fakeWorkers(false);
    scheduler = new PatchScheduler({ world, build: (i) => buildPatch(ground, i), factory: w.factory, workers: 2, capacity: 3 });
    await tick();
    scheduler.update([job('a', 1, 1), job('b', 1, 2), job('c', 2, 3), job('d', 2, 4), job('e', 2, 5), job('f', 2, 6)]);
    // 2 in flight, capacity 3 queued: the lowest-ranked request is dropped.
    expect(scheduler.inflight).toBe(2);
    expect(scheduler.queued).toBe(3);
    expect(scheduler.stats.overflow).toBe(1);
    // The camera moves on: 'a' is no longer wanted, queued work is dropped.
    expect(scheduler.update([job('b', 1, 2), job('x', 1, 1)])).toBe(3);
    w.answer(w.ports[0], 1);
    w.answer(w.ports[1], 1);
    await tick();
    expect(scheduler.ready().map((r) => r.key)).toEqual(['b']);
    expect(scheduler.stats.stale).toBe(1);
    // World switch: everything in flight belongs to the old epoch.
    scheduler.reset();
    scheduler.update([job('x', 1, 1)]);
    for (const p of w.ports) w.answer(p);
    await tick();
    expect(scheduler.ready().map((r) => r.key)).toEqual(['x']);
    expect(scheduler.stats.stale).toBe(2);
  });

  it('restarts a crashed worker, retries its patch and falls back after repeated failure', async () => {
    const w = fakeWorkers(false);
    const fallbacks: string[] = [];
    scheduler = new PatchScheduler({
      world,
      build: (i) => buildPatch(ground, i),
      factory: w.factory,
      workers: 1,
      maxFailures: 2,
      onFallback: (r) => fallbacks.push(r),
    });
    await tick();
    scheduler.update([job('a', 1, 1), job('b', 1, 2)]);
    w.ports[0].failed(Error('crash'));
    await tick();
    await tick();
    // A new worker generation took over and the patch was retried first.
    expect(w.ports).toHaveLength(2);
    expect(w.ports[0].closed).toBe(true);
    expect(scheduler.stats).toMatchObject({ failures: 1, retries: 1, restarts: 1 });
    expect(patchKeys(w.ports[1])).toEqual(['a']);
    w.answer(w.ports[1], 1);
    await tick();
    expect(scheduler.ready().map((r) => r.key)).toEqual(['a']);
    // Two consecutive crashes: the main thread takes over, same builder.
    w.ports[1].failed(Error('crash'));
    await tick();
    await tick();
    w.ports[2].failed(Error('crash'));
    await tick();
    await tick();
    expect(scheduler.mode).toBe('main');
    expect(fallbacks).toHaveLength(1);
    // The next frame's wanted set is built by the main thread.
    scheduler.update([job('a', 1, 1), job('b', 1, 2)]);
    expect(scheduler.queued).toBe(1);
    const done = scheduler.drain(Infinity, performance.now(), 0);
    expect(done).toBeGreaterThan(0);
    expect(scheduler.ready().map((r) => r.via)).toContain('main');
  });

  it('uses the main thread without a worker factory and says why', () => {
    const s = new PatchScheduler({ world, build: (i) => buildPatch(ground, i), workers: 2 });
    expect(s.mode).toBe('main');
    expect(s.fallbackReason).toBe('no worker support');
    s.update([job('a', 1, 1), job('b', 1, 2), job('c', 1, 3)]);
    // Bounded synchronous work: budget 0 builds exactly one per call.
    expect(s.drain(0, performance.now(), 0)).toBe(1);
    expect(s.ready()).toHaveLength(1);
    s.dispose();
  });

  it('validates patch replies before use', () => {
    const handle = terrainRuntime();
    const request = envelope(1, 1, 1, 'patch', {
      key: 'k', epoch: 1, seed: 73, geography: 'continents-1', terrain: 'relief-1', render: 'full', face: 'F',
      a0: -1, a1: 0, b0: -1, b1: 0, res: 8, radius: 32,
    });
    const reply = handle(request);
    expect(reply.type).toBe('result');
    expect(() => validate(reply, 'terrain', false)).not.toThrow();
    const bad = structuredClone(reply) as Envelope & { payload: { normal: Float32Array } };
    bad.payload.normal[5] = NaN;
    expect(() => validate(bad, 'terrain', false)).toThrow();
    // Unknown world versions and other roles are refused.
    const wrong = envelope(1, 2, 2, 'patch', { ...(request.payload as object), geography: 'nope-9' });
    expect(handle(wrong).type).toBe('error');
    // OPT.4 geomorph replies: packed material, no builder normal/colour/splats.
    const g = handle(envelope(1, 3, 3, 'patch', { ...(request.payload as object), render: 'geomorph' }));
    expect(() => validate(g, 'terrain', false)).not.toThrow();
    const gp = g.payload as PatchReply;
    expect(gp.normal.length).toBe(0);
    expect(gp.material!.color).toBeInstanceOf(Uint16Array);
    expect(transfers(gp)).toHaveLength(20);
    const badM = structuredClone(g) as Envelope & { payload: PatchReply };
    badM.payload.material!.splatA = new Uint8Array(3);
    expect(() => validate(badM, 'terrain', false)).toThrow();
    const badR = envelope(1, 4, 4, 'patch', { ...(request.payload as object), render: 'fast' });
    expect(() => validate(badR, 'terrain', true)).toThrow();
    expect(() => validate(request, 'simulation', true)).toThrow();
  });
});

// ----------------------------------------------- real worker threads ----
const coverage = (group: T.Group) => {
  const area = new Map<string, number>();
  for (const m of group.children) {
    const p = m.userData as Rec;
    area.set(p.face, (area.get(p.face) ?? 0) + (p.a1 - p.a0) * (p.b1 - p.b0));
  }
  return faces.map((f) => area.get(f) ?? 0);
};
const shownDigests = (group: T.Group) =>
  (group.children as T.Mesh[])
    .map((m) => {
      const g = m.geometry;
      return JSON.stringify(m.userData) + ['position', 'normal', 'color', 'splatA', 'splatB'].map((k) => digest(g.getAttribute(k).array as Float32Array)).join() + digest(g.index!.array as Uint16Array);
    })
    .sort();
/** Test clock: each call advances 1 s, so every LOD morph completes in one select. */
function steps() {
  let t = 0;
  return () => (t += 1000);
}
async function converge(tiles: ReturnType<typeof terrainTiles>, camera: T.Vector3, depth: number, frames = 2000) {
  for (let f = 0; f < frames; f++) {
    tiles.select(camera, 0, depth);
    for (const area of coverage(tiles.group)) expect(area).toBeCloseTo(4, 9);
    const s = tiles.stats();
    if (s.pending === 0 && s.morphing === 0 && s.streaming.inflight === 0 && s.streaming.ready === 0) return f;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw Error('did not converge ' + JSON.stringify(tiles.stats()));
}

describe('terrain tiles with worker threads', () => {
  it('builds byte-identical patches off the main thread without holes, through camera moves and a world switch', async () => {
    terrainProfiler.reset(true);
    terrainProfiler.enable();
    const w32 = worldOf(32, 73, naturalModel);
    const inline = terrainTiles(w32, { resolution: 16, budget: Infinity, cache: 16, now: steps() });
    terrainProfiler.reset();
    const workers = terrainTiles(w32, { resolution: 16, budget: 8, cache: 16, workers: { count: 2, factory: terrainNodePort }, now: steps() });
    try {
      expect(workers.stats().streaming.mode).toBe('workers');
      const near = new T.Vector3(...point(cell(1, 1))).multiplyScalar(1.03);
      const far = new T.Vector3(...point(cell(-8, 6))).multiplyScalar(1.03);
      // Move away mid-stream: obsolete in-flight results must be rejected.
      for (let f = 0; f < 3; f++) workers.select(near, 0, 3);
      await new Promise((r) => setTimeout(r, 1500));
      await converge(workers, far, 3);
      await converge(workers, near, 3);
      // No terrain patch was built on the main thread after the 6 roots.
      const summary = terrainProfiler.summary();
      expect(summary.stages['build.total'].count).toBe(6);
      expect(summary.counters['worker.results']).toBe(workers.stats().builds - 6);
      // OPT.3 hysteresis: the shown set depends on the camera history, so
      // the inline reference follows the same path (near, far, near).
      for (const c of [near, far, near]) for (let f = 0; f < 4; f++) inline.select(c, 0, 3);
      expect(shownDigests(workers.group)).toEqual(shownDigests(inline.group));
      const s = workers.stats();
      expect(s.streaming.completed).toBeGreaterThan(0);
      expect(s.streaming.stale + s.stale + s.streaming.cancelled).toBeGreaterThan(0);
      expect(s.cached).toBeLessThanOrEqual(16);
      expect(s.predicted).toBeLessThanOrEqual(16);
    } finally {
      workers.dispose();
      inline.dispose();
      terrainProfiler.disable();
    }
    expect(terrainProfiler.liveBytes).toBe(0);
    // A new world (different radius and geography) gets its own epoch and
    // workers; nothing of the old world can be committed into it.
    // geomorph off: the uploaded normal is then the builder's own normal,
    // so the unmorphed geometry is compared byte for byte (OPT.3 seam
    // normals are covered in terrain-geomorph.test.ts).
    const next = terrainTiles(worldOf(128, 73, legacyModel), { resolution: 16, budget: 8, cache: 16, geomorph: false, workers: { count: 1, factory: terrainNodePort } });
    try {
      const camera = new T.Vector3(0.12, 0.31, 0.94).normalize().multiplyScalar(1.03);
      await converge(next, camera, 3);
      const ref = reference.worlds['legacy:128:r16'];
      let checked = 0;
      for (const m of next.group.children as T.Mesh[]) {
        const u = m.userData as Rec;
        const rec = ref[[u.face, u.depth, u.a0, u.a1, u.b0, u.b1, 16].join(':')];
        if (!rec) continue;
        checked++;
        expect(digest(m.geometry.getAttribute('position').array as Float32Array)).toBe(rec.position);
        expect(digest(m.geometry.getAttribute('normal').array as Float32Array)).toBe(rec.normal);
      }
      expect(checked).toBeGreaterThan(10);
    } finally {
      next.dispose();
    }
  }, 60000);

  it('reproduces reference bytes from real worker threads with transferred buffers', async () => {
    const cases = sample().filter((_, i) => i % 6 === 0);
    const results = new Map<string, PatchArrays>();
    const byWorld = new Map<string, typeof cases>();
    for (const c of cases) byWorld.set(c.id, [...(byWorld.get(c.id) ?? []), c]);
    for (const [id, list] of byWorld) {
      const { model, radius } = worldId(id);
      const s = new PatchScheduler({
        world: { seed: reference.seed, geography: model.geography, radius },
        render: 'full',
        build: () => {
          throw Error('main thread must not build');
        },
        factory: terrainNodePort,
        workers: 2,
      });
      try {
        const jobs = list.map(({ key, rec }) => ({ key, input: inputOf(id, key, rec), priority: 2 as const, distance: 0 }));
        s.update(jobs);
        for (let i = 0; i < 3000 && s.readyCount < jobs.length; i++) await new Promise((r) => setTimeout(r, 5));
        expect(s.mode).toBe('workers');
        for (const r of s.ready()) results.set(id + ' ' + r.key, r.arrays);
      } finally {
        s.dispose();
      }
    }
    expect(results.size).toBe(cases.length);
    for (const { id, key, rec } of cases) expect(digests(results.get(id + ' ' + key)!), id + ' ' + key).toEqual(expected(rec));
  }, 60000);
});
