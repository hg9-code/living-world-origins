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
import { authority } from './authority';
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
  // Traversal rules stay with the authoritative ecological cell profile.
  const A = authority(world);
  const profile = surface(A.kind(cell, tick));
  // Elevation is the continuous deterministic relief (Phase 12A.1R.2):
  // the ground surface on land, the bed where the water is wadeable and
  // the water surface over deeper water.
  const ground = A.relief.sample(up).height;
  const height =
    ground < 0 && -ground <= walker.wade ? ground : Math.max(0, ground);
  const normalUp =
    ground >= 0 || -ground <= walker.wade
      ? A.relief.surfaceNormal(up, world.radius)
      : up;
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
    const A = authority(world);
    return segment(shift(pose), shift(end)).some(
      (cell) => surface(A.kind(cell, tick)).width === 0,
    );
  });
}
