import {
  cross,
  mix,
  normal,
  tangent,
  type Pose,
  type SphericalWorld,
  type V,
} from '../planet/geometry';
import { hitsSolid, physicalTerrain } from './body';
import { modelOf } from './authority';
import { sharedFlora } from './flora';
import { walker } from './terrain';

/** Trunks, logs and large rocks the ground observer would touch at `up`. */
export function blockedByProps(world: SphericalWorld, up: V, radius = 0.275) {
  return sharedFlora(world.seed, world.radius, modelOf(world).geography)
    .obstacles(up, radius + 1.5)
    .some((o) => world.distance(o.up, up) < o.radius + radius);
}

export function exploreGround(
  world: SphericalWorld,
  pose: Pose,
  forward: number,
  side: number,
  tick: number,
): Pose {
  const distance = Math.hypot(forward, side);
  if (!distance) return pose;
  const heading = normal(
    mix(pose.forward, forward, cross(pose.up, pose.forward), side),
  );
  const move = { up: pose.up, forward: heading };
  const next = world.travel(move, distance);
  const a = physicalTerrain(world, pose.up, tick),
    b = physicalTerrain(world, next.up, tick);
  if (
    !b.traversability.traversable ||
    Math.abs(b.height - a.height) > 0.3 ||
    // The continuous relief also refuses slopes steeper than the walker.
    Math.abs(b.height - a.height) / distance >
      Math.tan((walker.slope * Math.PI) / 180) ||
    (blockedByProps(world, next.up) && !blockedByProps(world, pose.up)) ||
    hitsSolid(world, move, distance, 0.275, tick)
  )
    return pose;
  return { up: next.up, forward: tangent(next.up, pose.forward) };
}
