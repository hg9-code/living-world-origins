import { expect, test } from 'vitest';
import { flora, faceCoordinates } from '../src/biosphere/flora';
import { cell, point, terrain } from '../src/biosphere/terrain';

const radius = 32;
const f = flora(73, radius);
const key = (p: { asset: string; up: number[] }) => p.asset + p.up.map((x) => x.toFixed(7)).join();

test('placements do not depend on how a region is split into patches', () => {
  const whole = f.within('E', -0.4, 0.4, -0.1, 0.6).map(key).sort();
  const parts = [
    f.within('E', -0.4, 0, -0.1, 0.25),
    f.within('E', 0, 0.4, -0.1, 0.25),
    f.within('E', -0.4, 0, 0.25, 0.6),
    f.within('E', 0, 0.4, 0.25, 0.6),
  ]
    .flat()
    .map(key)
    .sort();
  expect(parts).toEqual(whole);
  expect(flora(73, radius).within('E', -0.4, 0.4, -0.1, 0.6).map(key).sort()).toEqual(whole);
});

test('forests hold trees, water holds no vegetation and the rock cell holds a boulder', () => {
  const all = f.within('E', -1, 1, -1, 1);
  const trees = all.filter((p) => p.layer === 'tree');
  expect(trees.length).toBeGreaterThan(20);
  for (const p of all) {
    if (p.deck) continue;
    expect(p.height).toBeGreaterThan(0);
    if (p.layer !== 'rock') expect(['ocean', 'deep', 'ford', 'bridge']).not.toContain(terrain(cellOf(p.up), 0));
  }
  const rock = point(cell(1, 4));
  expect(all.some((p) => p.asset === 'boulder-01' && Math.hypot(p.up[0] - rock[0], p.up[1] - rock[1], p.up[2] - rock[2]) < 1e-9)).toBe(true);
  expect(all.filter((p) => p.deck)).toHaveLength(3);
});

test('tree trunks become collision proxies; bridge decks do not', () => {
  const tree = f.within('E', -1, 1, -1, 1).find((p) => p.layer === 'tree')!;
  const near = f.obstacles(tree.up, 1);
  expect(near.some((o) => o.up === tree.up && o.radius > 0.1)).toBe(true);
  const bridge = point(cell(3, -6));
  expect(f.obstacles(bridge, 0.5).filter((o) => o.asset === 'log-01' && Math.hypot(o.up[0] - bridge[0], o.up[1] - bridge[1], o.up[2] - bridge[2]) < 0.01)).toEqual([]);
});

function cellOf(v: [number, number, number]) {
  const c = faceCoordinates(v);
  return cell(
    Math.max(-16, Math.min(16, Math.round((c.a * 33) / 2))),
    Math.max(-16, Math.min(16, Math.round((c.b * 33) / 2))),
    c.face,
  );
}

test('collision proxies follow the catalog collision metadata', async () => {
  const { readFileSync } = await import('node:fs');
  const { footprint } = await import('../src/biosphere/flora');
  const catalog = JSON.parse(readFileSync('public/assets/origins/catalog.json', 'utf8'));
  const list = Array.isArray(catalog) ? catalog : catalog.assets;
  for (const a of list) {
    if (a.id === 'humanoid-01') continue;
    // Vessels and cargo (M2) are never placed by flora: their collision is the
    // transport hull outline (vesselCatalog), so they have no flora footprint.
    if (a.category === 'vessel' || a.category === 'cargo') {
      expect(footprint[a.id as keyof typeof footprint]).toBeUndefined();
      continue;
    }
    const c = a.collision;
    const expected = !c
      ? undefined
      : c.shape === 'capsule'
        ? c.radius
        : Math.max(a.dimensions[0], a.dimensions[2]) / 2 + c.padding;
    const actual = footprint[a.id as keyof typeof footprint];
    if (expected === undefined) expect(actual).toBeUndefined();
    else expect(actual).toBeCloseTo(expected, 5);
  }
});
