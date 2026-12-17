import { it, expect } from 'vitest';
import { Vector3 } from 'three';
import { readFileSync } from 'node:fs';
import {
  SphericalWorld,
  dot,
  normal,
  gravity,
  region,
  neighbours,
  faces,
  axes,
  orbit,
  type Pose,
} from '../src/planet/geometry';
import { frameOf } from '../src/planet/render';
import {
  WorldRegionManager,
  RegionAuthorityManager as Authority,
  RegionSnapshotManager,
  migrate,
  validateWorld,
  type Snapshot,
  type Planet,
} from '../src/planet/state';
import { simulate, borders, publicView } from '../src/planet/simulation';
import {
  message,
  packet,
  delta,
  Replica,
  unpackMessage,
} from '../src/planet/protocol';
import { id } from '../src/peer/wire';
const w = new SphericalWorld(),
  table = JSON.parse(readFileSync('public/models/q1.json', 'utf8')).model.table;
function setup() {
  let record: Snapshot;
  const store = {
    save: async (s: Snapshot) => {
      record = s;
    },
    load: async () => record,
  };
  const world = new WorldRegionManager(id(), id(), store);
  return { store, world };
}
function advance(p: Planet) {
  p.regions = p.regions.map((r) => simulate(r, table, borders(p.regions, r)));
  migrate(p);
}
it('round trips altitude, longitude and terrain at both sides of the seam', () => {
  const c = w.coords(w.at(-33, 541, 7));
  expect(c.latitude).toBeCloseTo(-33);
  expect(c.longitude).toBeCloseTo(-179);
  expect(c.altitude).toBeCloseTo(7);
  expect(w.terrain(w.at(3, -180))).toEqual(w.terrain(w.at(3, 180)));
  expect(w.distance(w.at(0, 179), w.at(0, -179))).toBeCloseTo(
    (w.radius * Math.PI) / 90,
  );
  expect(() => new SphericalWorld(NaN)).toThrow();
});
it('transports a stable camera and tangent across both poles', () => {
  let p: Pose = { up: [1, 0, 0], forward: [0, 1, 0] };
  for (let i = 1; i <= 360; i++) {
    p = w.travel(p, (Math.PI * w.radius) / 180);
    if (i === 90 || i === 270)
      expect(w.coords(p.up).latitude).toBeCloseTo(i === 90 ? 90 : -90);
    expect(dot(p.up, p.forward)).toBeCloseTo(0, 12);
    expect(dot(normal(w.surface(p.up)), gravity(p.up))).toBeCloseTo(-1, 12);
    const q = frameOf(p.up, p.forward);
    expect(
      new Vector3(0, 1, 0).applyQuaternion(q).dot(new Vector3(...p.up)),
    ).toBeCloseTo(1);
    expect(
      new Vector3(0, 0, -1).applyQuaternion(q).dot(new Vector3(...p.forward)),
    ).toBeCloseTo(1);
  }
});
it('closes geodesics over long runs and assigns exactly one face', () => {
  expect(orbit(32, 100000).passed).toBe(true);
  expect(orbit(1e7, 240, 1e-5).passed).toBe(true);
  for (const f of faces) {
    expect(region(axes[f])).toBe(f);
    expect(neighbours(f)).toHaveLength(4);
  }
  expect(region(normal([1, 1, 1]))).toBe('E');
  const start: Pose = { up: [1, 0, 0], forward: [0, 0, 1] };
  const n = w.navigate(start, axes.F, 1, false, false);
  expect(w.distance(start.up, n.up)).toBeCloseTo(1);
});
it('replays a complete circuit through four owners of space, with one active Nova', async () => {
  const { world } = setup();
  const copy = world.state;
  for (let i = 0; i < 120; i++) {
    await world.transact(advance);
    advance(copy);
  }
  const p = world.state;
  expect(p.regions).toEqual(copy.regions);
  expect(p.events.map((m) => m.to)).toEqual(['F', 'W', 'B', 'E']);
  const nova = p.regions[0].actors.find((a) => a.id === 'Nova')!;
  expect(nova.age).toBe(120);
  expect(nova.distance).toBeCloseTo(64 * Math.PI);
  expect(w.distance(nova.up, axes.E)).toBeLessThan(1e-8);
  expect(nova.memory).toHaveLength(8);
  expect(migrate(p)).toEqual([]);
});
it('moves private Q state intact and refuses duplicates, clock skew and unsafe activity', () => {
  const p = setup().world.state,
    r = p.regions[0],
    fern = r.actors[1];
  Object.assign(fern, w.travel({ up: axes.E, forward: axes.F }, 26));
  fern.previous = 0.9;
  fern.memory.push('private');
  const before = structuredClone(fern);
  migrate(p);
  const f = p.regions[4];
  expect(f.actors.at(-1)).toEqual(before);
  expect(JSON.stringify(publicView(f))).not.toContain('private');
  f.tick++;
  expect(() => validateWorld(p)).toThrow();
  f.tick--;
  f.actors.push(before);
  expect(() => validateWorld(p)).toThrow();
  f.actors.pop();
  Object.assign(fern, { action: 'hunt' });
  expect(() => validateWorld(p)).toThrow();
});
it('aborts interrupted preparation and delayed migration before durable commit', async () => {
  const { world } = setup();
  await expect(
    world.assign(id(), async () => {
      throw Error('timeout');
    }),
  ).rejects.toThrow();
  for (let i = 0; i < 15; i++) await world.transact(advance);
  const old = world.state;
  await expect(
    world.transact(async (p) => {
      advance(p);
      await Promise.resolve();
      world.invalidate();
    }),
  ).rejects.toThrow();
  expect(world.state).toEqual(old);
  await world.transact(advance);
  expect(world.state.events).toHaveLength(1);
});
it('fences the isolated worker after recovery and on reconnect', async () => {
  const { world } = setup(),
    peer = id();
  await world.assign(peer);
  const old = world.state.regions[4],
    proposal = simulate(old, table);
  Authority.fence(old, proposal, peer);
  await world.recover();
  expect(world.state.regions[4].owner).toBe(world.coordinator);
  await world.assign(peer);
  expect(() =>
    Authority.fence(world.state.regions[4], proposal, peer),
  ).toThrow();
  expect(() => Authority.fence(old, proposal, id())).toThrow();
});
it('requires explicit consent and rejects lagging assignments', () => {
  const o = { consent: true, slots: 1, budget: 12000, ms: 1, rtt: 100, lag: 0 };
  expect(Authority.eligible(o, 3)).toBe(true);
  expect(Authority.eligible({ ...o, consent: false }, 3)).toBe(false);
  expect(Authority.eligible({ ...o, lag: 4 }, 3)).toBe(false);
});
it('fails closed on quota, corruption and obsolete journal records', async () => {
  const { world, store } = setup();
  await world.assign(id());
  const s = await store.load();
  await world.transact(advance);
  await store.save(s);
  await expect(world.recover()).rejects.toThrow();
  await expect(
    new RegionSnapshotManager().restore({ ...s, data: s.data + ' ' }),
  ).rejects.toThrow();
  store.save = async () => {
    throw Error('quota');
  };
  await expect(world.transact(advance)).rejects.toThrow('quota');
  expect(world.tick).toBe(1);
  const restored = setup().world;
  await restored.restoreAsNew(store);
  expect(restored.state.regions[4].owner).toBe(restored.coordinator);
  expect(restored.state.regions[4].epoch).toBe(3);
});
it('handles replica gaps, replay, delay, tampering and resync without modifying authority', async () => {
  const { world } = setup(),
    rep = new Replica(),
    v = publicView(world.state.regions[4]);
  const m = await message(world.session, 'REGION_SNAPSHOT', v, v);
  expect(rep.apply(m, await unpackMessage(m))).toBe(true);
  expect(rep.apply(m, v)).toBe(true);
  expect(packet({ ...m, body: 'x'.repeat(9600) })).toBe(false);
  await expect(unpackMessage({ ...m, tick: 7 })).rejects.toThrow();
  expect(rep.apply({ ...m, op: 'REGION_STATE', tick: 2 }, delta(v))).toBe(
    false,
  );
  expect(rep.apply({ ...m, op: 'REGION_STATE', tick: 1 }, delta(v))).toBe(true);
  expect(() => rep.apply(m, v)).toThrow();
  expect(
    rep.apply({ ...m, op: 'REGION_RECOVERY', tick: 5 }, { ...v, tick: 5 }),
  ).toBe(true);
  rep.view!.actors.length = 0;
  expect(rep.view!.actors.length).toBeGreaterThan(0);
  expect(world.tick).toBe(0);
});

import { WorldClock } from '../src/planet/clock';
import type { RegionWorker } from '../src/planet/lane';
import type { RegionLink } from '../src/planet/link';
import type { Region, Border } from '../src/planet/simulation';

for (const fault of [
  'timeout',
  'forged proposal',
  'disconnect during prepare',
  'disconnect after decision',
]) {
  it('keeps exactly one durable entity on ' + fault, async () => {
    const { world } = setup();
    for (let i = 0; i < 15; i++) await world.transact(advance);
    const peer = id();
    await world.assign(peer);
    const worker = {
      run: async (items: { r: Region; border: Border }[]) =>
        items.map(({ r, border }) => simulate(r, table, border)),
    } as unknown as RegionWorker;
    const clock = new WorldClock(world, worker, () => {});
    const link = {
      slot: 'worker',
      peer,
      ready: true,
      net: { close() {} },
      abort: async () => {},
      request: async (op: string) => {
        if (fault === 'timeout') throw Error('deadline');
        if (op === 'ENTITY_TRANSFER_REQUEST') {
          if (fault === 'disconnect during prepare') clock.lost(link);
          return true;
        }
        const next = simulate(clock.f, table);
        if (fault === 'forged proposal') next.ambient += 1;
        return { next, ms: 1 };
      },
      commit: async () => {
        throw Error('lost acknowledgement');
      },
    } as unknown as RegionLink;
    clock.links.set('worker', link);
    await expect(clock.step()).rejects.toThrow();
    expect(clock.health).toBe('UNAVAILABLE');
    clock.links.clear();
    await clock.recover();
    expect(world.tick).toBe(fault === 'disconnect after decision' ? 16 : 15);
    if (world.tick === 15) await clock.step();
    expect(world.state.events).toHaveLength(1);
    expect(clock.f.actors.filter((a) => a.id === 'Nova')).toHaveLength(1);
  });
}
it('selects supplied biome waypoints and keeps elevated feet tangent', () => {
  const pose: Pose = { up: axes.E, forward: axes.F };
  const basis = w.ground(pose);
  expect(dot(basis.up, basis.forward)).toBeCloseTo(0);
  expect(dot(basis.up, pose.up)).toBeGreaterThan(0.9);
  expect(w.waypoint(pose, [axes.F], w.terrain(axes.F).biome)).toEqual(axes.F);
  expect(w.waypoint(pose, [], 'forest')).toBeUndefined();
});
