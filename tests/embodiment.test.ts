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
