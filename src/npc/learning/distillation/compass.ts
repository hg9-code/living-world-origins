import { cross, dot, mix, normal, type Pose, type V } from '../../../planet/geometry';
import type { LocalGoal } from '../../../training/goal-memory';

export const compassSchema = 'natural11-egocentric-compass-v1';
export interface NavigationCompass {
  schemaVersion: typeof compassSchema;
  bodyHeadingSin: number;
  bodyHeadingCos: number;
  movementHeadingSin: number | null;
  movementHeadingCos: number | null;
  goalBearingSin: number | null;
  goalBearingCos: number | null;
  goalVisible: boolean;
  goalRemembered: boolean;
  goalConfidence: number;
  movementSpeed: number;
  movementValid: boolean;
}

function project(up: V, ray: V): V | null {
  const flat = mix(ray, 1, up, -dot(ray, up));
  return Math.hypot(...flat) > 1e-9 ? normal(flat) : null;
}

function bearing(up: V, forward: V, ray: V): [number, number] {
  return [dot(cross(up, forward), ray), dot(forward, ray)];
}

/** Parallel transport on the shortest spherical arc, independent of geographic north. */
function transport(from: V, to: V, direction: V) {
  const denominator = 1 + dot(from, to);
  if (denominator < 1e-8) throw Error('Compass step crossed an antipode');
  return mix(direction, 1, mix(from, 1, to, 1), -dot(direction, to) / denominator);
}

export function navigationCompass(initial: Pose) {
  let previous = initial, reference = initial.forward;
  return {
    sample(pose: Pose, surfaceNormal: V, cue: LocalGoal,
      feedback?: { metres: number; accepted: boolean; seconds: number }): NavigationCompass {
      if (![...pose.up, ...pose.forward, ...surfaceNormal, ...previous.up, ...reference].every(Number.isFinite) ||
          Math.hypot(...surfaceNormal) < 1e-9 ||
          (feedback && (!Number.isFinite(feedback.metres) || feedback.metres < 0 ||
            !Number.isFinite(feedback.seconds) || feedback.seconds <= 0))) throw Error('Invalid compass sample');
      const up = normal(surfaceNormal);
      reference = transport(previous.up, pose.up, reference);
      const anchor = project(up, reference), forward = project(up, pose.forward);
      if (!anchor || !forward) throw Error('Undefined body tangent');
      const [bodyHeadingSin, bodyHeadingCos] = bearing(up, anchor, forward);
      const travel = feedback && feedback.metres > 1e-9 ? project(up, mix(pose.up, 1, previous.up, -1)) : null;
      const motion = travel && bearing(up, forward, travel);
      const known = cue.status !== 'UNKNOWN_GOAL';
      if (known && (!Number.isFinite(cue.bearing) || !Number.isFinite(cue.confidence) || cue.confidence < 0 || cue.confidence > 1))
        throw Error('Invalid goal cue');
      const ray = known ? project(up, mix(pose.forward, Math.cos(cue.bearing), cross(pose.up, pose.forward), Math.sin(cue.bearing))) : null;
      const goal = ray && bearing(up, forward, ray);
      previous = pose;
      return { schemaVersion: compassSchema, bodyHeadingSin, bodyHeadingCos,
        movementHeadingSin: motion?.[0] ?? null, movementHeadingCos: motion?.[1] ?? null,
        goalBearingSin: goal?.[0] ?? null, goalBearingCos: goal?.[1] ?? null,
        goalVisible: cue.status === 'VISIBLE_GOAL', goalRemembered: cue.status === 'REMEMBERED_GOAL',
        goalConfidence: known ? cue.confidence : 0, movementSpeed: feedback ? feedback.metres / feedback.seconds : 0,
        movementValid: Boolean(travel && feedback?.accepted) };
    },
  };
}

export function compassFeatures(c: NavigationCompass) {
  return [c.bodyHeadingSin, c.bodyHeadingCos, c.movementHeadingSin ?? 0, c.movementHeadingCos ?? 0,
    c.goalBearingSin ?? 0, c.goalBearingCos ?? 0, Number(c.goalVisible), Number(c.goalRemembered),
    c.goalConfidence, c.movementSpeed, Number(c.movementValid)];
}
