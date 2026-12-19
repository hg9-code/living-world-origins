import { expect, test } from 'vitest';
import {
  characterBody,
  hitsSolid,
  physicalTerrain,
} from '../src/biosphere/body';
import { terrainTiles } from '../src/biosphere/mesh';
import { cell, point } from '../src/biosphere/terrain';
import { SphericalWorld, dot, tangent } from '../src/planet/geometry';
import { Vector3 } from 'three';
const world = new SphericalWorld();

test('embodied feet align with the physical terrain on the pole, pass and cube edge', () => {
  for (const up of [
    point(cell(0, 0, 'N')),
    point(cell(-4, -2)),
    point(cell(16, 0), 0.5),
  ]) {
    const body = characterBody(
      world,
      { id: 'Nova', up, forward: tangent(up, [0, 0, 1]), action: 'move' },
      0,
    );
    expect(dot(body.up, body.forward)).toBeCloseTo(0);
    expect(dot(body.gravity, up)).toBeCloseTo(-1);
    expect(Math.hypot(...body.position)).toBeCloseTo(
      world.radius + physicalTerrain(world, up, 0).height,
    );
    expect(body.locomotion).toBe('walk');
  }
});
test('side tracks hit rock and the ford uses the authoritative flood clock', () => {
  const up = point(cell(0, 4), 0.45);
  const forward = tangent(up, point(cell(1, 4)));
  expect(hitsSolid(world, { up, forward }, 0.35, 0.275, 0)).toBe(true);
  expect(
    physicalTerrain(world, point(cell(3, 2)), 0).traversability.traversable,
  ).toBe(true);
  expect(
    physicalTerrain(world, point(cell(3, 2)), 75).traversability.traversable,
  ).toBe(false);
});
test('terrain detail is bounded to one tile and stable while the camera remains on it', () => {
  const tiles = terrainTiles(world);
  expect(tiles.group.children).toHaveLength(6);
  tiles.select(new Vector3(1.3, 0, 0));
  const near = [...tiles.group.children];
  const geometry = near.map((mesh) => (mesh as import('three').Mesh).geometry);
  tiles.select(new Vector3(1.25, 0, 0));
  expect(near.map((mesh) => (mesh as import('three').Mesh).geometry)).toEqual(
    geometry,
  );
  tiles.select(new Vector3(4, 0, 0));
  expect(
    (near[0] as import('three').Mesh).geometry.attributes.position.count,
  ).toBeLessThan(geometry[0].attributes.position.count);
});

test('hierarchical detail releases its geometry when leaving the surface', () => {
  // OPT.3: coarsening is geomorphed over a few frames; a stepping clock
  // (100 ms per select) lets the test drive it deterministically.
  let t = 0;
  const tiles = terrainTiles(world, { now: () => (t += 100) });
  const close = new Vector3(1.025, 0, 0);
  for (let pass = 0; pass < 3; pass++) {
    tiles.select(close, 0, 2);
    expect(tiles.group.children.length).toBeGreaterThan(6);
    expect(tiles.group.children.length).toBeLessThanOrEqual(96);
    const near = [...tiles.group.children];
    let disposed = 0;
    for (const child of near)
      (child as import('three').Mesh).geometry.addEventListener(
        'dispose',
        () => disposed++,
      );
    for (let f = 0; f < 20 && tiles.group.children.length > 6; f++)
      tiles.select(new Vector3(4, 0, 0), 0, 2);
    expect(tiles.group.children).toHaveLength(6);
    expect(disposed).toBeGreaterThan(0);
  }
});

test('ground camera follows the local tangent and refuses a deep channel', async () => {
  const { exploreGround } = await import('../src/biosphere/explorer-camera');
  const up = point(cell(2, 0), 0.48);
  const pose = { up, forward: tangent(up, point(cell(3, 0))) };
  expect(exploreGround(world, pose, 0.1, 0, 0)).toEqual(pose);
  const pole = point(cell(0, 0, 'N'));
  const next = exploreGround(
    world,
    { up: pole, forward: [1, 0, 0] },
    0.1,
    0,
    0,
  );
  expect(world.distance(next.up, pole)).toBeCloseTo(0.1);
  expect(dot(next.up, next.forward)).toBeCloseTo(0);
});
