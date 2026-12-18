import { test, expect } from 'vitest';
import {
  founder,
  inherit,
  fit,
  habitat,
  diversity,
  initialize,
  turnover,
  report,
} from '../src/biosphere/population';
import { initial } from '../src/planet/simulation';
import { SphericalWorld, faces } from '../src/planet/geometry';
import type { Planet } from '../src/planet/state';
function cohort() {
  const regions = faces.map((f) =>
    initial(new SphericalWorld(), f, crypto.randomUUID()),
  );
  const p: Planet = {
    session: crypto.randomUUID(),
    version: 1,
    events: [],
    revision: 1,
    regions,
    life: initialize(regions),
  };
  for (const r of regions) {
    r.tick = 60;
    r.ambient = 18;
    for (const a of r.actors) {
      a.age = 60;
      a.meals = 1;
    }
  }
  return p;
}
test('stock limits recruitment and births consume plants', () => {
  const p = cohort(),
    r = p.regions[0];
  const before = habitat(r);
  r.patches[0].stock = 0;
  expect(habitat(r).capacity).toBe(0);
  expect(before.capacity).toBeGreaterThan(3);
  turnover(p);
  expect(r.actors).toHaveLength(3);
  expect(report(p).alive).toBe(6);
  expect(p.regions[4].patches[0].stock).toBe(2);
  expect(p.life!.history).toHaveLength(1);
  expect(report(p).generation).toBe(1);
});
test('thermal niche and diversity', () => {
  const g = { ...founder(73, 'a'), thermal: 0 };
  expect(fit(8, g)).toBeGreaterThan(fit(28, g));
  expect(diversity([2, 2]).shannon).toBeCloseTo(Math.log(2));
  expect(diversity([0, 2]).richness).toBe(1);
});
test('seeded bounded descent without learned state', () => {
  let g = founder(2, 'Deer-E');
  expect(inherit(g, 'x', 9, 0, 0).stride).toEqual(g.stride);
  for (let i = 0; i < 500; i++) {
    const c = inherit(g, 'x', 9, i, 1);
    expect(c).toEqual(inherit(g, 'x', 9, i, 1));
    expect(
      c.thermal >= 0 && c.thermal <= 1 && c.stride >= 0 && c.stride <= 1,
    ).toBe(true);
    expect(c).not.toHaveProperty('memory');
    g = c;
  }
});
test('neutral recruitment and mortality balance', () => {
  const p = cohort();
  p.life!.selection = false;
  turnover(p);
  expect(report(p).births).toEqual(2);
  for (const r of p.regions) for (const a of r.actors) a.age = 500;
  turnover(p);
  expect(report(p).deaths).toBe(4);
  expect(report(p).alive).toBe(3);
});
import {
  cell,
  point,
  segment,
  terrain,
  surface,
  evaluate,
  walker,
  adjacent,
  locate,
  decode,
} from '../src/biosphere/terrain';
test('geometry blocks ocean, cliff, fast or deep water, narrow gaps and high steps', () => {
  for (const id of ['ocean', 'cliff', 'deep', 'ridge', 'rock'] as const)
    expect(evaluate(surface(id)).traversable).toBe(false);
  for (const key of ['current', 'step', 'depth', 'slope'] as const)
    expect(evaluate({ ...surface('grass'), [key]: 8e2 }).traversable).toBe(
      false,
    );
  expect(evaluate(surface('pass')).traversable).toBe(true);
  expect(evaluate(surface('forest')).energy).toBeGreaterThan(
    evaluate(surface('grass')).energy,
  );
});
test('ford floods while bridge stays open and segment catches intermediate river', () => {
  expect(terrain(cell(3, 2), 75)).toBe('deep');
  expect(evaluate(surface('ford'), { ...walker, wade: 0.2 }).traversable).toBe(
    false,
  );
  expect(evaluate(surface('bridge')).traversable).toBe(true);
  expect(segment(point(cell(0, 0)), point(cell(6, 0)))).toContain(cell(3, 0));
});
test('cardinal exits across every face including poles and longitude seam are reciprocal', () => {
  for (const f of faces)
    for (const n of [
      cell(16, 0, f),
      cell(0, 16, f),
      cell(-16, 0, f),
      cell(0, -16, f),
    ]) {
      expect(locate(point(n))).toBe(n);
      const other = adjacent(n).find((k) => decode(k).f !== f)!;
      expect(adjacent(other)).toContain(n);
    }
});
import { journey } from '../src/biosphere/terrain';
import { plan, observeTrip, expose } from '../src/biosphere/navigation';
test('hazard exposure is bounded', () => {
  const a = cohort().regions[0].actors[0];
  expose(a, 0.9, 0.03);
  expect(a.vitals.health).toBeLessThan(1);
  for (let i = 0; i < 200; i++) expose(a, 1, 1);
  expect(a.vitals.health).toBe(0);
  expect(a.vitals.energy).toBe(0);
});
test('observed detour through ford and flooded replan', () => {
  const n = cell(2, 1),
    j = journey(cell(4, 1));
  expect(plan(j, n)).toBe('INSUFFICIENT_INFORMATION');
  observeTrip(j, n, 0);
  expect(plan(j, n)).toBe('PATH_FOUND');
  expect(j.route).toContain(cell(3, 2));
  observeTrip(j, n, 75);
  plan(j, n);
  expect(j.route).not.toContain(cell(3, 2));
  expect(j.seen.length).toBeLessThanOrEqual(100);
});
test('private risk feedback changes future route', () => {
  const n = cell(-1, 0),
    j = journey(cell(-3, 0));
  observeTrip(j, n, 0);
  plan(j, n);
  expect(j.route).toContain(cell(-2, 0));
  j.exposure = 0.9;
  plan(j, n);
  expect(j.route).not.toContain(cell(-2, 0));
});
import { readFileSync } from 'node:fs';
import { engine } from '../src/host/engine';
import { RegionSnapshotManager } from '../src/planet/state';
import { authorize, guide } from '../src/biosphere/navigation';
const load = () => engine(readFileSync('public/models/q1.json', 'utf8'));
test('ecological authority transfer, replay, lineage, schema and legacy', async () => {
  const sim = await load(),
    owner = crypto.randomUUID();
  expect((await sim.restore(await sim.create(owner))).life).toBeUndefined();
  let s = await sim.create(owner, 73, true);
  for (let i = 0; i < 125; i++) s = await sim.advance(s);
  const p = await sim.restore(s),
    session = p.session;
  expect(p.life!.births).toBeGreaterThan(0);
  expect(p.life!.history.length).toBe(2);
  expect(locate(p.regions[0].actors.find((a) => a.id === 'Nova')!.up)).toEqual(
    cell(6, 0),
  );
  const t = await sim.transfer(s, crypto.randomUUID());
  const other = await sim.restore(t);
  expect(other.session).toEqual(session);
  expect(other.life).toEqual(p.life);
  expect(other.regions[0].epoch).toEqual(p.regions[0].epoch + 1);
  expect(await sim.view(s)).not.toHaveProperty('life');
  expect(await sim.advance(s)).toEqual(
    await sim.advance(JSON.parse(JSON.stringify(s))),
  );
  p.life!.genes.Nova.thermal = 2;
  await expect(new RegionSnapshotManager().seal(p)).rejects.toThrow();
});
test('motor cannot jump river or enter ocean and goal search uses pass', () => {
  const p = cohort(),
    a = p.regions[0].actors[0],
    w = new SphericalWorld();
  a.up = point(cell(11, 0), 0.49);
  a.forward = [-a.up[2], 0, a.up[0]];
  expect(authorize(a, w, p.life!, 1, 0.2)).toBe(0);
  expect(authorize(a, w, p.life!, 1, 12)).toBe(0);
  const j = journey(cell(-5, -2));
  observeTrip(j, cell(-3, -2), 0);
  plan(j, cell(-3, -2));
  expect(j.route).toContain(cell(-4, -2));
});
test('flood invalidates next leg, impossible goals stop', () => {
  const p = cohort(),
    a = p.regions[0].actors[0],
    w = new SphericalWorld();
  a.up = point(cell(2, 2));
  const j = (p.life!.trips.Nova = journey(cell(4, 2)));
  guide(a, w, p.life!, 74);
  expect(guide(a, w, p.life!, 75)).toBe(0);
  expect(j.status).toBe('REPLAN_REQUIRED');
  guide(a, w, p.life!, 76);
  expect(j.route).not.toContain(cell(3, 2));
  j.goal = cell(3, 2);
  expect(plan(j, locate(a.up))).toBe('DESTINATION_UNREACHABLE');
});
test('neutral drift is reproducible and fitness changes actual parent contribution', () => {
  const p = cohort(),
    r = p.regions[4];
  const second = p.regions[0].actors.pop()!;
  second.id = 'Deer-E';
  r.actors.push(second);
  const l = p.life!;
  l.genes['Deer-E'].thermal = 0;
  l.genes['Deer-F'].thermal = 1;
  r.ambient = 28;
  l.mutation = 0;
  const copy = structuredClone(p);
  turnover(p);
  turnover(copy);
  expect(copy.life).toEqual(p.life);
  expect(l.genes['Deer-1'].parent).toBe('Deer-F');
  expect(l.genes['Deer-1'].thermal).toBe(1);
});
test('restored private route crosses actual region barrier without copying minds', async () => {
  const sim = await load(),
    p = await sim.restore(await sim.create(crypto.randomUUID(), 73, true));
  p.life!.trips.Nova = journey(cell(0, 0, 'N'));
  let s = await new RegionSnapshotManager().seal(p);
  for (let i = 0; i < 110; i++) s = await sim.advance(s);
  const q = await sim.restore(s);
  expect(q.regions[2].actors.filter((a) => a.id === 'Nova')).toHaveLength(1);
  expect(
    q.regions.flatMap((r) => r.actors).filter((a) => a.id === 'Nova'),
  ).toHaveLength(1);
  expect(q.life!.migrations).toBeGreaterThan(0);
  expect(q.life!.trips['Fern-E']).toBeUndefined();
  expect(JSON.stringify(await sim.view(s))).not.toMatch(
    /"brain"|"genes"|"seen"/,
  );
});
test('geometry is checked inside the motor at every step including invalidated cached paths', () => {
  const p = cohort(),
    a = p.regions[0].actors[0],
    w = new SphericalWorld();
  a.up = point(cell(2, 0), 0.49);
  a.forward = [-a.up[2], 0, a.up[0]];
  const j = (p.life!.trips.Nova = journey(cell(6, 0)));
  j.route = [j.goal];
  const d = guide(a, w, p.life!, 0);
  expect(authorize(a, w, p.life!, 0, d)).toBe(0);
  expect(j.status).toBe('REPLAN_REQUIRED');
  expect(j.route).toHaveLength(0);
});
test('scarcity dispatches a real disperser without changing its position', () => {
  const p = cohort();
  turnover(p);
  const r = p.regions[4];
  r.tick = 240;
  r.patches[0].stock = 0;
  for (const a of r.actors) {
    a.age = 100;
    a.meals = 2;
  }
  const before = structuredClone(r.actors);
  turnover(p);
  expect(Object.keys(p.life!.trips)).toHaveLength(1);
  expect(r.actors).toEqual(before);
});
test('stationary interactions are not reported as movement collisions', async () => {
  const sim = await load(),
    s = await sim.advance(await sim.create(crypto.randomUUID(), 73, true));
  const p = await sim.restore(s);
  for (const a of p.regions.flatMap((r) => r.actors))
    expect(a.contacts).not.toContain('blocked');
});
test('unreachable known surroundings return no safe route', () => {
  const start = cell(0, 0),
    j = journey(cell(4, 4));
  j.seen = [start * 16, ...adjacent(start).map((n) => n * 16 + 5)];
  expect(plan(j, start)).toBe('NO_SAFE_ROUTE');
  expect(j.route).toHaveLength(0);
});
