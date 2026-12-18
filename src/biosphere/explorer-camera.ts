import {
  cross,
  mix,
  normal,
  tangent,
  type Pose,
  type SphericalWorld,
} from '../planet/geometry';
import { hitsSolid, physicalTerrain } from './body';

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
    hitsSolid(world, move, distance, 0.275, tick)
  )
    return pose;
  return { up: next.up, forward: tangent(next.up, pose.forward) };
}
