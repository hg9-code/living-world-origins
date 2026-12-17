import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { id } from '../src/peer/wire';
import {
  WorldRegionManager,
  migrate,
  type Snapshot,
} from '../src/planet/state';
import { message, unpackMessage, Replica } from '../src/planet/protocol';
import { simulate, publicView, initial } from '../src/planet/simulation';
import { faces, SphericalWorld, axes, region } from '../src/planet/geometry';
import { WorkerResultVerificationManager } from '../src/planet/verification';
import { SphericalPathPlanner } from '../src/planet/navigation';
import { activity, quality } from '../src/planet/art';
import { iceConfig } from '../src/planet/service';
const table = JSON.parse(readFileSync('public/models/q1.json', 'utf8')).model
  .table;
const w = new SphericalWorld();
for (const face of faces)
  it('transfers, validates, replicates and recovers ' + face, async () => {
    let saved: Snapshot;
    const world = new WorldRegionManager(
      id(),
      id(),
      {
        save: async (s) => {
          saved = s;
        },
        load: async () => saved,
      },
      w,
      face,
    );
    const peer = id(),
      i = faces.indexOf(face);
    const before = world.state.regions[i];
    await world.assign(peer);
    expect(world.state.regions[i]).toEqual({
      ...before,
      owner: peer,
      epoch: 2,
    });
    const rep = new Replica(),
      verifier = new WorkerResultVerificationManager();
    for (let n = 0; n < 40; n++) {
      await world.transact(async (p) => {
        const r = p.regions[i];
        p.regions = p.regions.map((r) => simulate(r, table));
        await verifier.verify(r, p.regions[i], peer, async () =>
          simulate(r, table),
        );
        migrate(p);
      });
      const view = publicView(world.state.regions[i]);
      const packet = await message(
        world.session,
        'REGION_SNAPSHOT',
        view,
        view,
        id(),
        face,
      );
      expect(rep.apply(packet, await unpackMessage(packet))).toBe(true);
    }
    expect(verifier.replays).toBeLessThan(40);
    await world.recover();
    expect(world.state.regions[i].epoch).toBe(3);
    expect(world.tick).toBe(40);
  });
it('enforces strict and local trust boundaries and replays critical actions', async () => {
  const peer = id(),
    r = initial(w, 'E', peer),
    n = simulate(r, table);
  const strict = new WorkerResultVerificationManager('STRICT');
  const replay = async () => simulate(r, table);
  await strict.verify(r, n, peer, replay);
  expect(strict.replays).toBe(1);
  await expect(
    new WorkerResultVerificationManager('TRUSTED_LOCAL').verify(
      r,
      n,
      peer,
      replay,
    ),
  ).rejects.toThrow();
  const v = new WorkerResultVerificationManager();
  n.actors[1].action = 'consume';
  await expect(v.verify(r, n, peer, replay)).rejects.toThrow();
  expect(v.failures).toBe(1);
});
it('uses only supplied edges across the seam and invalidates blocked or flooded routes', () => {
  const g = new SphericalPathPlanner(32);
  const point = (lon: number) => ({
    up: w.at(0, lon),
    height: 0,
    water: false,
    biome: 'grass',
  });
  g.observe(point(90));
  g.observe(point(175), 0);
  g.observe({ ...point(-90), resource: 'water' }, 1);
  g.observe({ ...point(-165), height: 10 }, 0);
  g.connect(3, 2);
  expect(g.route(0, g.seek('water'))).toEqual([0, 1, 2]);
  g.update(1, { ...point(175), blocked: true });
  expect(g.route(0, 2)).toEqual([0, 3, 2]);
  g.update(3, { ...point(-165), water: true });
  expect(g.route(0, 2)).toEqual([]);
  expect(g.route(0, 2, false)).toEqual([0, 3, 2]);
  expect(g.route(0, 88)).toEqual([]);
});
it('preserves private survey history and returns using observed travel', async () => {
  const world = new WorldRegionManager(id(), id(), {
    save: async () => {},
    load: async () => {
      throw Error();
    },
  });
  await world.spawn(true);
  const start = world.state.regions[0].actors.at(-1)!;
  const p = world.state;
  let crossed = false;
  for (let i = 0; i < 66; i++) {
    p.regions = p.regions.map((r) => simulate(r, table));
    if (migrate(p).some((e) => e.entity === start.id)) crossed = true;
  }
  const a = p.regions.flatMap((r) => r.actors).find((a) => a.id === start.id)!;
  expect(crossed).toBe(true);
  expect(a.distance).toBeGreaterThan(0);
  expect(w.distance(start.up, a.up)).toBeLessThan(0.05);
  expect(a.trail?.points).toEqual([]);
  expect(JSON.stringify(p.regions.map(publicView))).not.toContain('trail');
});
it('bounds ICE configuration and requires TURN credentials for relay-only', () => {
  expect(() => iceConfig('{"servers":[{"urls":"turn:relay"}]}')).toThrow();
  expect(() => iceConfig('{"servers":[],"relay":true}')).toThrow();
  expect(() => iceConfig('{"servers":[{"urls":"https://bad"}]}')).toThrow();
  expect(
    iceConfig(
      '{"servers":[{"urls":"turns:relay:443?transport=tcp","username":"u","credential":"test"}],"relay":true}',
    ).iceTransportPolicy,
  ).toBe('relay');
});
it('maps action states to animation and applies mobile budgets', () => {
  expect(activity('drink', false)).toBe('drink');
  expect(activity('move', true)).toBe('run');
  expect(activity('consume', false)).toBe('eat');
  expect(quality('LOW_MOBILE', false).detail).toBeLessThan(
    quality('DESKTOP_HIGH', false).detail,
  );
  expect(quality('AUTO', true).shadow).toBe(0);
});
