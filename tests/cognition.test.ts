import { it, expect } from 'vitest';
import {
  createMind,
  record,
  forget,
  integrate,
  confidence,
} from '../src/cognition/memory';
import { SphericalWorld } from '../src/planet/geometry';
const event = { skill: 'consume' as const, cue: 32, tick: 1, reward: 0.5 };
it('isolates owners, consolidates only repeated benefits, ages details before knowledge', () => {
  const m = createMind('A', 'full', 2);
  expect(() => record(m, 'B', event)).toThrow();
  record(m, 'A', event);
  expect(m.links[0].kind).toBe('BELIEF');
  record(m, 'A', { ...event, tick: 2 });
  expect(m.links[0].kind).toBe('FACT');
  expect(m.episodes).toHaveLength(1);
  integrate(m, 32, 0, 1);
  expect(m.links[0].place![1]).toBeLessThan(0);
  forget(m, 330);
  expect(m.episodes).toHaveLength(0);
  expect(confidence(m.links[0], 330)).toBeLessThan(0.5);
  forget(m, 700);
  expect(m.links).toHaveLength(0);
  expect(createMind('B').episodes).toEqual([]);
});
import { think } from '../src/cognition/brain';
import { configure, generate } from '../src/simulation/world';
import { SensoryManager } from '../src/simulation/sensors';
function hungry() {
  const w = generate(1);
  w.objects = [];
  w.physiology = { ...w.physiology, hunger: 0.8 };
  w.tick = 4;
  return new SensoryManager().read(w, configure({}));
}
it('rejects hidden fields and plans a return from local motion', () => {
  const m = createMind('A');
  expect(() =>
    think(m, 'A', Object.assign({}, hungry(), { map: [] }), 'stop'),
  ).toThrow();
  record(m, 'A', event);
  integrate(m, 32, 0, -1);
  expect(think(m, 'A', hungry(), 'stop')).toBe('move');
  expect([m.goal, m.strategy]).toEqual(['food', 'return']);
});
import { learn, exploration } from '../src/cognition/learning';
it('changes personal values and exploration only on feedback', () => {
  const m = createMind('A'),
    p = hungry().physiology;
  m.cue = 32;
  const before = exploration(m);
  learn(m, 'A', 4, 'consume', p, { ...p, hunger: 0.2 });
  expect(m.values[0].q).toBeGreaterThan(0);
  expect(exploration(m)).toBeLessThan(before);
  expect(createMind('B').values).toEqual([]);
});
import { receive, witnessed, candidate } from '../src/cognition/social';
import { select } from '../src/cognition/learning';
it('tries visible actions and rejects failures', () => {
  const m = createMind('B', 'observation'),
    p = hungry().physiology;
  m.cue = 32;
  const h = witnessed('A', 'drink', 32, 3, 0);
  receive(m, 'B', h, 4);
  expect(select(m, 4, 'stop')).toBe('drink');
  learn(m, 'B', 4, 'drink', p, p);
  receive(m, 'B', h, 5);
  expect(candidate(m)).toBeUndefined();
  expect(m.adoptions).toEqual([]);
});
import { broadcast, prevalence } from '../src/cognition/social';
it('hears reports without inheriting facts and tracks first successful use', () => {
  const a = createMind('A'),
    b = createMind('B'),
    p = hungry().physiology;
  record(a, 'A', event);
  expect(broadcast(a, 'A', 1, 0)).toBeUndefined();
  record(a, 'A', { ...event, tick: 2 });
  receive(b, 'B', broadcast(a, 'A', 3, 0)!, 3);
  expect(b.links[0].kind).toBe('REPORT');
  expect(b.links[0].place).toBeNull();
  b.cue = 32;
  learn(b, 'B', 3, 'consume', p, { ...p, hunger: 0.2 });
  expect(prevalence([a, b], 32, 'consume').ratio).toBe(1);
  expect(b.adoptions[0].method).toBe('heard');
  expect(b.links[0].kind).toBe('BELIEF');
});
import {
  WorldRegionManager,
  RegionSnapshotManager,
  migrate,
  upgradeMinds,
  type Snapshot,
  type Planet,
} from '../src/planet/state';
import { publicView, simulate, initial } from '../src/planet/simulation';
import { readFileSync } from 'node:fs';
import { id } from '../src/peer/wire';
import { pinned } from '../src/workers/protocol';
const table = JSON.parse(readFileSync('public/models/q1.json', 'utf8')).model
  .table;
it('upgrades old snapshots, migrates around the globe, aborts failed commits and restores private state', async () => {
  let saved: Snapshot,
    fail = false;
  const w = new SphericalWorld(),
    journal = {
      save: async (s: Snapshot) => {
        if (fail) throw Error('quota');
        saved = s;
      },
      load: async () => saved,
    };
  const world = new WorldRegionManager(id(), id(), journal, w);
  const find = (p: Planet) =>
    p.regions.flatMap((r) => r.actors).find((a) => a.id === 'Fern-E')!;
  await world.transact((p) => {
    upgradeMinds(p);
    const a = find(p);
    record(a.brain!, a.id, { ...event, tick: 0 });
    a.brain!.goal = 'food';
  });
  const original = find(world.state);
  const move = (p: Planet) => {
    for (const r of p.regions) r.tick++;
    const a = find(p);
    Object.assign(a, w.travel(a, (w.radius * Math.PI) / 2));
    migrate(p);
  };
  fail = true;
  await expect(world.transact(move)).rejects.toThrow('quota');
  expect(find(world.state)).toEqual(original);
  fail = false;
  for (let j = 0; j < 4; j++) await world.transact(move);
  const snapshot = new RegionSnapshotManager(),
    p = await snapshot.restore(await journal.load());
  expect(p.events).toHaveLength(4);
  expect(find(p).brain).toEqual(original.brain);
  expect(find(p).policy).toBe(pinned);
  expect(JSON.stringify(publicView(p.regions[0]))).not.toContain('brain');
  const other = new WorldRegionManager(id(), id(), journal, w);
  await other.restoreAsNew(journal);
  expect(find(other.state).brain).toEqual(original.brain);
  await expect(snapshot.restore({ ...saved!, data: '{' })).rejects.toThrow();
  Object.assign(find(p).brain!, { schema: 2 });
  await expect(snapshot.seal(p)).rejects.toThrow();
});
import { perceive } from '../src/planet/social';
import { validateMind } from '../src/cognition/checkpoint';
it('limits plans at stable input and bounds storage', () => {
  const m = createMind('B', 'full', 3, 10);
  for (let tick = 0; tick < 100; tick++)
    think(m, 'B', { ...hungry(), tick, sampledAt: tick }, 'move');
  expect(m.plans).toBe(10);
  for (let cue = 0; cue < 80; cue++) record(m, 'B', { ...event, cue });
  expect(m.episodes.length).toBe(3);
  expect(m.links.length).toBe(3);
  expect(() => validateMind(m, 'C', 100)).toThrow();
  expect(() => createMind('A', 'full', 100)).toThrow();
});
it('uses actual sight and hearing limits, never transfers a peer database', () => {
  const w = new SphericalWorld(),
    r = initial(w, 'E', id()),
    a = r.actors[1],
    b = structuredClone(a);
  b.id = 'Fern-F';
  b.brain = createMind(b.id);
  a.brain = createMind(a.id);
  a.action = 'consume';
  record(a.brain, a.id, event);
  record(a.brain, a.id, { ...event, tick: 2 });
  const local = generate(1);
  local.x = local.y = 0;
  local.objects = [];
  local.tick = 3;
  const c = configure({});
  Object.assign(a, w.travel(b, 20));
  perceive(b, [a], w, local, c, 0.32);
  expect(b.brain.observations).toBe(0);
  Object.assign(a, w.travel(b, -1));
  perceive(b, [a], w, local, c, 0.32);
  expect(b.brain.observations).toBe(1);
  expect(b.brain.hints[0].method).toBe('heard');
  expect(b.brain.episodes).toEqual([]);
  Object.assign(a, w.travel(b, 1));
  perceive(b, [a], w, local, c, 0.32);
  expect(b.brain.hints[0].method).toBe('seen');
});
it('keeps the authoritative gate on learned actions at a plant', () => {
  const w = new SphericalWorld(),
    r = initial(w, 'E', id()),
    a = r.actors[1];
  r.actors = [a];
  a.brain = createMind(a.id, 'semantic');
  Object.assign(a, w.travel(a, 1.2));
  a.vitals = { ...a.vitals, thirst: 0.9 };
  record(a.brain, a.id, { ...event, skill: 'drink', tick: 0 });
  const n = simulate(r, table);
  expect(n.actors[0].action).toBe('stop');
  expect(n.patches[0].stock).toBe(3);
  expect(n.actors[0].brain!.links[0].reward).toBeLessThan(0);
});
import { study, lifetime } from '../src/cognition/study';
import { recoverManual } from '../src/cognition/demo';
import { WorkerResultVerificationManager } from '../src/planet/verification';
it('repeats paired trials, tests retention, restart and depleted-site replanning', () => {
  const results = study(table, 4);
  expect(results).toEqual(study(table, 4));
  expect(results.length).toBe(8);
  expect(results[4].mean.signals).toBe(0);
  expect(results[5].mean.transferred).toBeGreaterThan(0);
  expect(results[6].mean.retained).toBeGreaterThan(0);
  expect(lifetime(table)).toMatchObject({
    identical: true,
    revisited: 2,
    invalidated: true,
    expired: 0,
  });
});
it('recovers the prior sealed checkpoint after incomplete storage', async () => {
  const journal = {
    save: async () => {},
    load: async () => ({ data: '{', hash: '' }),
  };
  const world = new WorldRegionManager(id(), id(), journal);
  await world.transact((upgrade) => upgradeMinds(upgrade));
  const s = await new RegionSnapshotManager().seal(world.state);
  expect(
    await recoverManual(journal, { ...journal, load: async () => s }),
  ).toEqual({ s, previous: true });
  await expect(recoverManual(journal, journal)).rejects.toThrow();
});
it('replays remote cognition even off sample and rejects forged learning', async () => {
  const owner = id(),
    r = initial(new SphericalWorld(), 'E', owner);
  r.actors[1].brain = createMind('Fern-E');
  const v = new WorkerResultVerificationManager(),
    n = simulate(r, table);
  n.actors[1].brain!.observations++;
  await expect(
    v.verify(r, n, owner, async () => simulate(r, table)),
  ).rejects.toThrow();
  expect(v.replays).toBe(1);
});
it('sustains bounded live learning through repeated regeneration and safe refusals', () => {
  const w = new SphericalWorld(),
    r = initial(w, 'E', id());
  const a = r.actors[1];
  a.brain = createMind(a.id);
  a.vitals = { ...a.vitals, hunger: 0.85 };
  r.actors = [a];
  let n = r;
  for (let i = 0; i < 800; i++) {
    n = simulate(n, table);
    const b = n.actors[0];
    validateMind(b.brain!, b.id, n.tick);
    if (b.action === 'consume') expect(b.brain!.cue).toBe(32);
  }
  expect(n.actors[0].meals).toBeGreaterThan(0);
});
it('continues a remembered approach through a real simulation seam', async () => {
  const w = new SphericalWorld(),
    journal = {
      save: async () => {},
      load: async () => ({ data: '', hash: '' }),
    };
  const world = new WorldRegionManager(id(), id(), journal, w);
  await world.transact((p) => {
    const a = p.regions[0].actors[1];
    Object.assign(a, w.travel(a, (w.radius * Math.PI) / 4 - 0.04));
    a.vitals = { ...a.vitals, hunger: 0.85 };
    a.brain = createMind(a.id);
    record(a.brain, a.id, { ...event, tick: 0 });
    integrate(a.brain, w.radius, 0, -1);
    p.regions = p.regions.map((r) => simulate(r, table));
    expect(migrate(p).map((x) => x.entity)).toContain(a.id);
  });
  const copies = world.state.regions.flatMap((r) =>
    r.actors.filter((a) => a.id === 'Fern-E'),
  );
  expect(copies).toHaveLength(1);
  expect(copies[0].brain).toMatchObject({
    goal: 'food',
    strategy: 'return',
    returns: 1,
  });
  expect(copies[0].brain!.episodes).toHaveLength(1);
});
