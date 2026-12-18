import {
  cross,
  gravity,
  mix,
  normal,
  tangent,
  type Pose,
  type SphericalWorld,
  type V,
} from '../planet/geometry';
import { evaluate, locate, segment, surface, terrain, walker } from './terrain';

export function characterShape(id: string) {
  return id.startsWith('Deer-')
    ? { radius: 0.21, height: 1.1, mass: 48 }
    : { radius: 0.275, height: 1.75, mass: 70 };
}

export function physicalTerrain(
  world: SphericalWorld,
  direction: V,
  tick: number,
) {
  const up = normal(direction);
  const cell = locate(up);
  const profile = surface(terrain(cell, tick));
  const height = Math.max(0, profile.elevation);
  const basis = tangent(up, Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]);
  const normalUp = normal(
    mix(up, 1, basis, -Math.tan((Math.min(profile.slope, 80) * Math.PI) / 180)),
  );
  return {
    ...profile,
    height,
    normal: normalUp,
    gravity: gravity(up),
    position: mix(up, world.radius + height, up, 0),
    traversability: evaluate(profile),
  };
}

export function characterBody(
  world: SphericalWorld,
  actor: Pose & { id: string; action: string },
  tick: number,
) {
  const ground = physicalTerrain(world, actor.up, tick);
  return {
    id: actor.id,
    ...characterShape(actor.id),
    shape: 'capsule' as const,
    position: ground.position,
    up: ground.normal,
    forward: tangent(ground.normal, actor.forward),
    gravity: ground.gravity,
    locomotion:
      actor.action === 'move' || actor.action === 'retreat'
        ? 'walk'
        : actor.action === 'left' || actor.action === 'right'
          ? 'turn'
          : actor.action === 'rest'
            ? 'rest'
            : actor.action === 'stop'
              ? 'stop'
              : 'idle',
    capabilities: {
      ...walker,
      wade: actor.id.startsWith('Deer-') ? 0.36 : walker.wade,
    },
  };
}

/** Check the centre and two side tracks against solid terrain cells. */
export function hitsSolid(
  world: SphericalWorld,
  pose: Pose,
  distance: number,
  radius: number,
  tick: number,
) {
  const end = world.travel(pose, distance);
  return [-radius, 0, radius].some((offset) => {
    const shift = (p: Pose) =>
      world.travel({ up: p.up, forward: cross(p.up, p.forward) }, offset).up;
    return segment(shift(pose), shift(end)).some(
      (cell) => surface(terrain(cell, tick)).width === 0,
    );
  });
}
