import { expect, test } from 'vitest';
import { Mesh, Vector3 } from 'three';
import { physicalTerrain } from '../src/biosphere/body';
import { fromFace } from '../src/biosphere/flora';
import { skirtDepth, terrainTiles } from '../src/biosphere/mesh';
import { relief } from '../src/biosphere/relief';
import { cell, point } from '../src/biosphere/terrain';
import { SphericalWorld, faces } from '../src/planet/geometry';

const world = new SphericalWorld(32, 73);
type Patch = { face: string; a0: number; a1: number; b0: number; b1: number; depth: number };
const patches = (group: { children: unknown[] }) =>
  (group.children as Mesh[]).map((m) => m.userData as Patch);

function coverage(group: { children: unknown[] }) {
  const area = new Map<string, number>();
  for (const p of patches(group))
    area.set(p.face, (area.get(p.face) ?? 0) + (p.a1 - p.a0) * (p.b1 - p.b0));
  return faces.map((f) => area.get(f) ?? 0);
}
const path = [3.2, 2, 1.4, 1.15, 1.06, 1.03, 1.02, 1.1, 1.6, 3.2].map(
  (d) => new Vector3(...point(cell(1, 1))).multiplyScalar(d),
);

test('streaming with one build per frame never leaves holes on any face', () => {
  const tiles = terrainTiles(world, { budget: 0, cache: 16, resolution: 8 });
  for (const camera of path)
    for (let frame = 0; frame < 6; frame++) {
      tiles.select(camera, 0, 4);
      // Disjoint patches that exactly tile every face: no gap, no overlap.
      for (const area of coverage(tiles.group)) expect(area).toBeCloseTo(4, 9);
    }
});

test('the cache stays bounded, evicts hidden patches and cancels obsolete work', () => {
  // Stepping clock: geomorphed coarsening (OPT.3) completes within frames.
  let t = 0;
  const tiles = terrainTiles(world, { budget: 0, cache: 6, resolution: 8, now: () => (t += 100) });
  const spots = [cell(1, 1), cell(-8, 6), cell(0, 0, 'N'), cell(5, -5, 'S'), cell(1, 1)];
  for (const spot of spots) {
    const camera = new Vector3(...point(spot)).multiplyScalar(1.02);
    // OPT.4 prioritises the next intermediate level, so very short visits
    // build almost nothing that is later hidden: dwell 8 frames per spot.
    for (let frame = 0; frame < 8; frame++) tiles.select(camera, 0, 4);
  }
  let frames = 0;
  do tiles.select(new Vector3(...point(cell(1, 1))).multiplyScalar(1.02), 0, 4);
  while (tiles.stats().pending && ++frames < 600);
  const stats = tiles.stats();
  expect(stats.cached).toBeLessThanOrEqual(6);
  expect(stats.evicted).toBeGreaterThan(0);
  expect(stats.cancelled).toBeGreaterThan(0);
  expect(stats.pending).toBe(0);
  for (let f = 0; f < 40 && tiles.group.children.length > 6; f++) tiles.select(new Vector3(4, 0, 0), 0, 4);
  expect(tiles.group.children).toHaveLength(6);
  expect(tiles.stats().cached).toBeLessThanOrEqual(6);
});

test('skirts are deeper than the largest edge mismatch between LOD neighbours', () => {
  const r = relief(world.seed);
  // A coarse patch edge interpolates linearly between its vertices while the
  // finer neighbour samples the midpoint: that difference is the crack size.
  for (const res of [16, 24])
    for (const depth of [1, 2, 3, 4]) {
      const span = 2 / 2 ** depth,
        step = span / res;
      const edge = new Vector3(...fromFace('E', 0, 0)).distanceTo(
        new Vector3(...fromFace('E', span, 0)),
      );
      let worst = 0;
      for (let a = -1 + span; a < 1 - 1e-9; a += span)
        for (let b = -1; b + step <= 1 + 1e-9; b += step) {
          const h0 = r.sample(fromFace('E', a, b)).height,
            h1 = r.sample(fromFace('E', a, b + step)).height,
            mid = r.sample(fromFace('E', a, b + step / 2)).height;
          worst = Math.max(worst, Math.abs(mid - (h0 + h1) / 2));
        }
      expect(worst).toBeLessThan(skirtDepth(edge, world.radius));
    }
});

test('render detail and camera movement never change physical terrain or traversal', () => {
  const probes = [cell(3, 2), cell(-4, -2), cell(1, 4), cell(0, 0, 'N'), cell(12, 3)].map((n) =>
    point(n, 0.2, -0.1),
  );
  const before = probes.map((v) => [physicalTerrain(world, v, 0), physicalTerrain(world, v, 80)]);
  const tiles = terrainTiles(world, { budget: 0, cache: 4, resolution: 8 });
  for (const camera of path) for (let f = 0; f < 3; f++) tiles.select(camera, 0, 4);
  const after = probes.map((v) => [physicalTerrain(world, v, 0), physicalTerrain(world, v, 80)]);
  expect(after).toEqual(before);
});
