import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { MessageChannel } from 'node:worker_threads';
import * as T from 'three';
import { terrainNodePort } from '../scripts/terrain-port.mjs';
import { buildProps, type PropArrays, type PropInput } from '../src/biosphere/prop-build';
import { buildPatch } from '../src/biosphere/patch-build';
import { relief } from '../src/biosphere/relief';
import { PatchScheduler, type PatchJob } from '../src/biosphere/patch-scheduler';
import { terrainRuntime } from '../src/biosphere/terrain-runtime';
import { terrainTiles } from '../src/biosphere/mesh';
import { terrainProfiler } from '../src/biosphere/terrain-profiler';
import { sharedFlora, type AssetId, type LayerName } from '../src/biosphere/flora';
import { legacyModel, naturalModel, worldOf } from '../src/biosphere/authority';
import { cell, point } from '../src/biosphere/terrain';
import type { Library } from '../src/biosphere/library';
import type { Lod } from '../src/assets/catalog';
import type { Face } from '../src/planet/geometry';
import { envelope, transfers, validate, type Envelope, type PropsReply } from '../src/workers/protocol';

// Phase 12A.1R.2-OPT.2R: prop instances built off the main thread.
// Reference rows: [part name "asset:lod:part", count, matrix digest, sphere, shadow flags].
type Row = [string, number, string, string, number];
const reference: { seed: number; worlds: Record<string, Record<string, Row[]>> } = JSON.parse(
  gunzipSync(readFileSync('tests/fixtures/props-reference.json.gz')).toString('utf8'),
);
const digest = (a: ArrayBufferView) =>
  createHash('sha256').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex').slice(0, 16);
const models = { legacy: legacyModel, natural: naturalModel };
const worldOfId = (id: string) => {
  const [name, radius] = id.split(':');
  return { model: models[name as keyof typeof models], radius: Number(radius) };
};
function inputOf(id: string, key: string): PropInput {
  const [where, propsKey] = key.split('|');
  const [face, , a0, a1, b0, b1] = where.split(':');
  const [layers, lod] = propsKey.split(':');
  return {
    face: face as Face,
    a0: +a0,
    a1: +a1,
    b0: +b0,
    b1: +b1,
    layers: layers.split(',') as LayerName[],
    lod: lod as Lod,
    radius: worldOfId(id).radius,
  };
}
/** Groups of a built prop set as reference rows (part 0 of each asset). */
function groupsOf(p: PropArrays) {
  return p.groups.map((g) => [
    g.asset + ':' + g.lod,
    g.count,
    digest(p.matrices.subarray(g.offset * 16, (g.offset + g.count) * 16)),
  ]);
}
const expected = (rows: Row[]) =>
  rows.filter((r) => r[0].endsWith(':0')).map((r) => [r[0].slice(0, -2), r[1], r[2]]);
// Deterministic sample: every world/profile, every face, depth and key kind.
function sample(every = 25) {
  const out: { id: string; key: string; rows: Row[] }[] = [];
  for (const [id, entries] of Object.entries(reference.worlds)) {
    const seen = new Set<string>();
    Object.entries(entries).forEach(([key, rows], i) => {
      const kind = key[0] + key.split(':')[1] + key.split('|')[1];
      if (!seen.has(kind) || i % every === 0) out.push({ id, key, rows });
      seen.add(kind);
    });
  }
  return out;
}

// Stand-in GLB library: the same deterministic parts as the reference script.
const assets = ['pine-01', 'pine-02', 'oak-01', 'oak-02', 'stone-01', 'boulder-01', 'talus-01', 'cliff-01', 'grass-01', 'grass-02', 'shrub-01', 'broadleaf-01', 'berry-01', 'log-01', 'branch-01'];
function stubLibrary() {
  const material = new T.MeshBasicMaterial();
  const parts = new Map<string, { geometry: T.BufferGeometry; material: T.Material }[]>();
  for (const [k, id] of assets.entries())
    for (const lod of ['high', 'medium', 'low']) {
      const n = /pine|oak|broadleaf/.test(id) ? 2 : 1;
      const list = [];
      for (let p = 0; p < n; p++) {
        const g = new T.BoxGeometry(0.5 + k * 0.1, 1 + p, 0.4 + p * 0.2);
        g.name = id + ':' + lod + ':' + p;
        g.computeBoundingSphere();
        list.push({ geometry: g, material });
      }
      parts.set(id + ':' + lod, list);
    }
  return { parts: (id: AssetId, lod: Lod) => parts.get(id + ':' + lod) ?? [] } as unknown as Library;
}
/** Shown props per patch: [name, count, matrix digest, sphere, flags]. */
function shownProps(group: T.Group) {
  const out = new Map<string, Row[]>();
  for (const m of group.children as T.Mesh[]) {
    const props = m.children.find((c) => (c as T.Group).isGroup);
    if (!props?.children.length) continue;
    const u = m.userData;
    out.set(
      [u.face, u.depth, u.a0, u.a1, u.b0, u.b1].join(':'),
      (props.children as T.InstancedMesh[]).map((im) => {
        const s = im.boundingSphere!;
        return [im.geometry.name, im.count, digest(im.instanceMatrix.array as Float32Array), [s.center.x, s.center.y, s.center.z, s.radius].join(','), (im.castShadow ? 1 : 0) + (im.receiveShadow ? 2 : 0)];
      }),
    );
  }
  return out;
}

describe('pure prop builder', () => {
  it('reproduces the OPT.2 prop reference bytes (asset order, counts, matrices)', () => {
    const cases = sample();
    expect(cases.length).toBeGreaterThan(200);
    for (const { id, key, rows } of cases) {
      const { model, radius } = worldOfId(id);
      const flora = sharedFlora(reference.seed, radius, model.geography);
      expect(groupsOf(buildProps(flora, inputOf(id, key))), id + ' ' + key).toEqual(expected(rows));
    }
  });

  it('allocates an exactly sized matrix buffer', () => {
    const flora = sharedFlora(73, 32, 'continents-1');
    const p = buildProps(flora, { face: 'F', a0: -0.25, a1: 0, b0: -0.25, b1: 0, layers: ['tree', 'rock', 'grass'], lod: 'high', radius: 32 });
    expect(p.instances).toBeGreaterThan(0);
    expect(p.matrices.length).toBe(p.instances * 16);
    expect(p.matrices.buffer.byteLength).toBe(p.matrices.byteLength);
  });
});

describe('prop protocol', () => {
  const request = { key: 'props:k', epoch: 1, seed: 73, geography: 'continents-1', terrain: 'relief-1', collision: 'trunks-1', face: 'F', a0: -0.25, a1: 0, b0: -0.25, b1: 0, layers: ['tree', 'rock'], lod: 'medium', radius: 32 };
  it('validates requests and replies and transfers the matrices without copying', async () => {
    const reply = terrainRuntime()(envelope(1, 1, 1, 'props', request));
    expect(reply.type).toBe('result');
    const payload = reply.payload as PropsReply;
    const before = digest(payload.matrices);
    expect(transfers(payload)).toHaveLength(1);
    const { port1, port2 } = new MessageChannel();
    const got = new Promise<PropsReply>((r) => port2.once('message', (m) => r((m as Envelope).payload as PropsReply)));
    port1.postMessage(reply, transfers(payload));
    const received = await got;
    port1.close();
    port2.close();
    expect(payload.matrices.byteLength).toBe(0);
    expect(digest(received.matrices)).toBe(before);
    expect(() => validate({ ...reply, payload: received }, 'terrain', false)).not.toThrow();
  });
  it('rejects malformed prop requests and replies', () => {
    for (const bad of [
      { ...request, layers: ['tree', 'tree'] },
      { ...request, layers: ['lava'] },
      { ...request, lod: 'ultra' },
      { ...request, a0: 0.5 },
      { ...request, extra: 1 },
    ])
      expect(() => validate(envelope(1, 1, 1, 'props', bad as never), 'terrain', true)).toThrow();
    const ok = terrainRuntime()(envelope(1, 1, 1, 'props', request));
    const p = ok.payload as PropsReply;
    for (const bad of [
      { ...p, counts: p.counts.map((c, i) => (i ? c : c + 1)) },
      { ...p, lods: p.lods.map(() => 'ultra') },
      { ...p, matrices: new Float32Array(16) },
      { ...p, assets: p.assets.map(() => 'X!') },
    ])
      expect(() => validate({ ...ok, payload: bad }, 'terrain', false)).toThrow();
    const nan = new Float32Array(p.matrices);
    nan[3] = NaN;
    expect(() => validate({ ...ok, payload: { ...p, matrices: nan } }, 'terrain', false)).toThrow();
  });
});

describe('prop scheduling', () => {
  let s: PatchScheduler | undefined;
  afterEach(() => s?.dispose());
  const world = { seed: 73, geography: 'continents-1', radius: 32 };
  const terrain = (key: string, priority: 0 | 1 | 2 | 3, a0: number): PatchJob => ({
    key,
    priority,
    distance: 1,
    input: { face: 'F', a0, a1: a0 + 0.25, b0: -1, b1: -0.75, res: 4, radius: 32 },
  });
  const props = (key: string, priority: 2 | 3, distance = 0): PatchJob => ({
    key,
    kind: 'props',
    priority,
    distance,
    input: { face: 'F', a0: -0.25, a1: 0, b0: -0.25, b1: 0, layers: ['tree', 'rock'], lod: 'low', radius: 32 },
  });

  it('builds props through the main-thread fallback with the same pure builder', () => {
    const flora = sharedFlora(73, 32, 'continents-1');
    s = new PatchScheduler({ world, build: () => { throw Error('no terrain'); }, buildProps: (i) => buildProps(flora, i) });
    s.update([props('p', 2)]);
    s.drain(Infinity, performance.now(), 0);
    const r = s.ready()[0];
    expect(r.kind).toBe('props');
    expect(r.via).toBe('main');
    expect(groupsOf(r.props!)).toEqual(groupsOf(buildProps(flora, props('p', 2).input as PropInput)));
    expect(s.stats.props).toBe(1);
    expect(s.stats.mainBuilds).toBe(0);
  });

  it('builds queued terrain before props on the main thread (OPT.2 order)', () => {
    const flora = sharedFlora(73, 32, 'continents-1');
    const order: string[] = [];
    s = new PatchScheduler({
      world,
      build: (i) => (order.push('t' + i.a0), buildPatch(relief(73, 'continents-1'), i)),
      buildProps: (i) => (order.push('p'), buildProps(flora, i)),
    });
    // The props job is nearer and outranks the far terrain P2 in worker mode.
    s.update([props('near', 2, 0), terrain('t2', 2, -1), terrain('t1', 1, -0.75)]);
    s.drain(Infinity, performance.now(), 0);
    expect(order).toEqual(['t-0.75', 't-1', 'p']);
  });

  it('dispatches refinement terrain before props, then props by priority and distance', async () => {
    const order: string[] = [];
    const handle = terrainRuntime();
    s = new PatchScheduler({
      world,
      build: () => { throw Error('main'); },
      workers: 1,
      factory: (_role, receive) => ({
        post(packet) {
          if (packet.kind !== 'ping') order.push((packet.payload as { key: string }).key);
          queueMicrotask(() => receive(handle(packet)));
        },
        close() {},
      }),
    });
    await new Promise((r) => setTimeout(r, 0));
    s.update([props('far', 3, 0.1), props('near', 2, 0.5), terrain('t2', 2, -1), terrain('t1', 1, -0.75), terrain('t0', 0, -0.5)]);
    for (let i = 0; i < 200 && s.readyCount < 5; i++) await new Promise((r) => setTimeout(r, 1));
    // Terrain P0/P1 first; props P2 ties with terrain P2 by distance.
    expect(order).toEqual(['t0', 't1', 'near', 't2', 'far']);
    expect(s.ready().filter((r) => r.kind === 'props').every((r) => r.props!.matrices.length === r.props!.instances * 16)).toBe(true);
  });

  it('recovers a crashed worker and retries the prop job, then falls back after repeated crashes', async () => {
    const handle = terrainRuntime();
    let spawns = 0;
    s = new PatchScheduler({
      world,
      build: () => { throw Error('main'); },
      buildProps: (i) => buildProps(sharedFlora(73, 32, 'continents-1'), i),
      workers: 1,
      maxFailures: 3,
      factory: (_role, receive, failed) => {
        const generation = ++spawns;
        return {
          post(packet) {
            if (packet.kind !== 'ping' && generation === 1) queueMicrotask(() => failed(Error('crash')));
            else queueMicrotask(() => receive(handle(packet)));
          },
          close() {},
        };
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    s.update([props('a', 2)]);
    for (let i = 0; i < 200 && !s.isReady('a'); i++) await new Promise((r) => setTimeout(r, 1));
    expect(s.isReady('a')).toBe(true);
    expect(s.mode).toBe('workers');
    expect(s.stats.restarts).toBe(1);
    expect(s.stats.retries).toBe(1);
    expect(s.ready()[0].via).toBe('worker');
    // A worker that always crashes: the scheduler falls back to the main thread.
    s.dispose();
    s = new PatchScheduler({
      world,
      build: () => { throw Error('main'); },
      buildProps: (i) => buildProps(sharedFlora(73, 32, 'continents-1'), i),
      workers: 1,
      maxFailures: 2,
      factory: (_role, receive, failed) => ({
        post(packet) {
          if (packet.kind !== 'ping') queueMicrotask(() => failed(Error('crash')));
          else queueMicrotask(() => receive(handle(packet)));
        },
        close() {},
      }),
    });
    await new Promise((r) => setTimeout(r, 0));
    s.update([props('b', 2)]);
    for (let i = 0; i < 200 && s.mode === 'workers'; i++) await new Promise((r) => setTimeout(r, 1));
    expect(s.mode).toBe('main');
    s.update([props('b', 2)]);
    s.drain(Infinity, performance.now(), 0);
    expect(s.isReady('b')).toBe(true);
    expect(s.ready()[0].via).toBe('main');
  });

  it('drops props results that are no longer wanted or belong to an old epoch', async () => {
    const handle = terrainRuntime();
    const held: (() => void)[] = [];
    s = new PatchScheduler({
      world,
      build: () => { throw Error('main'); },
      workers: 1,
      factory: (_role, receive) => ({
        post(packet) {
          const answer = () => receive(handle(packet));
          if (packet.kind === 'ping') queueMicrotask(answer);
          else held.push(answer);
        },
        close() {},
      }),
    });
    await new Promise((r) => setTimeout(r, 0));
    s.update([props('a', 2)]);
    expect(s.inflight).toBe(1);
    s.update([]); // camera moved: no longer wanted
    held.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.readyCount).toBe(0);
    expect(s.stats.stale).toBe(1);
    s.update([props('b', 2)]);
    s.reset(); // world switch
    s.update([props('b', 2)]);
    held.shift()!(); // old epoch reply for 'b'
    await new Promise((r) => setTimeout(r, 0));
    expect(s.isReady('b')).toBe(false);
    expect(s.stats.stale).toBe(2);
  });
});

/** Test clock: each call advances 1 s, so every LOD morph completes in one select. */
function steps() {
  let t = 0;
  return () => (t += 1000);
}
async function converge(tiles: ReturnType<typeof terrainTiles>, camera: T.Vector3, depth: number, frames = 3000) {
  for (let f = 0; f < frames; f++) {
    tiles.select(camera, 0, depth);
    const s = tiles.stats();
    if (s.pending === 0 && s.morphing === 0 && s.propsPending === 0 && s.streaming.queued === 0 && s.streaming.inflight === 0 && s.streaming.ready === 0) {
      tiles.select(camera, 0, depth);
      if (tiles.stats().propsPending === 0 && tiles.stats().streaming.queued === 0) return f;
    }
    await new Promise((r) => setTimeout(r, 2));
  }
  throw Error('did not converge ' + JSON.stringify(tiles.stats()));
}

describe('props with real worker threads', () => {
  it('places byte-identical props off the main thread through camera moves, eviction and a world switch', async () => {
    terrainProfiler.reset(true);
    terrainProfiler.enable();
    const library = stubLibrary();
    const w = worldOf(32, 73, naturalModel);
    const inline = terrainTiles(w, { resolution: 16, budget: Infinity, cache: 16, library, now: steps() });
    terrainProfiler.reset();
    const workers = terrainTiles(w, { resolution: 16, budget: 8, cache: 16, library, workers: { count: 2, factory: terrainNodePort }, now: steps() });
    try {
      const near = new T.Vector3(...point(cell(1, 1))).multiplyScalar(1 + 2 / 32);
      const far = new T.Vector3(...point(cell(-8, 6))).multiplyScalar(1 + 2 / 32);
      for (let f = 0; f < 3; f++) workers.select(near, 0, 3);
      await new Promise((r) => setTimeout(r, 1000));
      await converge(workers, far, 3);
      await converge(workers, near, 3);
      const summary = terrainProfiler.summary();
      // No placement query or matrix packing ran on the main thread.
      expect(summary.stages['props.query']).toBeUndefined();
      expect(summary.stages['props.worker'].count).toBeGreaterThan(0);
      expect(summary.stages['props.commit'].count).toBe(summary.stages['props.worker'].count);
      // OPT.3 hysteresis: the shown set depends on the camera history, so
      // the inline reference follows the same path (near, far, near).
      for (const c of [near, far, near]) for (let f = 0; f < 4; f++) inline.select(c, 0, 3);
      const got = shownProps(workers.group);
      const want = shownProps(inline.group);
      expect(got.size).toBeGreaterThan(4);
      expect([...got.keys()].sort()).toEqual([...want.keys()].sort());
      for (const [k, v] of want) expect(got.get(k), k).toEqual(v);
      const s = workers.stats();
      expect(s.instances).toBeGreaterThan(0);
      expect(s.streaming.props).toBeGreaterThan(0);
      expect(s.cached).toBeLessThanOrEqual(16);
      // No patch shows two prop groups (no duplicated props).
      for (const m of workers.group.children) expect(m.children.filter((c) => (c as T.Group).isGroup).length).toBeLessThanOrEqual(1);
    } finally {
      workers.dispose();
      inline.dispose();
      terrainProfiler.disable();
    }
    expect(terrainProfiler.liveBytes).toBe(0);
    // A new world: its props match the reference written from OPT.2.
    const next = terrainTiles(worldOf(128, 73, legacyModel), { resolution: 24, budget: 8, cache: 16, library, workers: { count: 1, factory: terrainNodePort } });
    try {
      const u = new T.Vector3(0.12, 0.31, 0.94).normalize();
      // 60 m above ground: the reference's last capture in this direction.
      // From there every finest patch is > 18 m away, so its layer set is
      // decided by depth alone; compare exact reference keys only.
      const camera = u.multiplyScalar(1 + (next.heightAt(u.toArray() as [number, number, number]) + 60) / 128);
      await converge(next, camera, 4);
      const ref = reference.worlds['legacy:128:dense'];
      let checked = 0;
      for (const [k, rows] of shownProps(next.group)) {
        const depth = Number(k.split(':')[1]);
        const layers = depth === 4 ? 'tree,rock,wood,shrub' : 'tree,rock';
        const lod = rows.map((r) => r[0].split(':')).find(([id]) => !/^grass|^stone-01/.test(id))?.[1] ?? 'low';
        const want = ref[k + '|' + layers + ':' + lod];
        if (!want) continue;
        checked++;
        expect(rows, k).toEqual(want);
      }
      expect(checked).toBeGreaterThan(5);
    } finally {
      next.dispose();
    }
  }, 90000);

  it('reproduces reference prop bytes from real worker threads', async () => {
    const cases = sample(40).filter((_, i) => i % 3 === 0);
    const results = new Map<string, PropArrays>();
    const byWorld = new Map<string, typeof cases>();
    for (const c of cases) byWorld.set(c.id.split(':').slice(0, 2).join(':'), [...(byWorld.get(c.id.split(':').slice(0, 2).join(':')) ?? []), c]);
    for (const [wid, list] of byWorld) {
      const { model, radius } = worldOfId(wid);
      const s = new PatchScheduler({
        world: { seed: reference.seed, geography: model.geography, radius },
        build: () => { throw Error('main thread must not build'); },
        buildProps: () => { throw Error('main thread must not build'); },
        factory: terrainNodePort,
        workers: 2,
      });
      try {
        const jobs: PatchJob[] = list.map(({ id, key }) => ({ key: id + ' ' + key, kind: 'props', input: inputOf(id, key), priority: 2, distance: 0 }));
        s.update(jobs);
        for (let i = 0; i < 4000 && s.readyCount < jobs.length; i++) await new Promise((r) => setTimeout(r, 5));
        expect(s.mode).toBe('workers');
        for (const r of s.ready()) results.set(r.key, r.props!);
      } finally {
        s.dispose();
      }
    }
    expect(results.size).toBe(cases.length);
    for (const { id, key, rows } of cases) expect(groupsOf(results.get(id + ' ' + key)!), id + ' ' + key).toEqual(expected(rows));
  }, 90000);
});
