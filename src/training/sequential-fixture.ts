import { authority, type ModelWorld } from '../biosphere/authority';
import { characterShape } from '../biosphere/body';
import { cross, mix, normal, region, tangent, type Pose } from '../planet/geometry';
import type { Actor } from '../planet/simulation';
import { survival1 } from '../survival/rules';

export const sequentialKinds = ['O3-A', 'O3-B', 'O3-C', 'O3-D'] as const;
export type SequentialKind = typeof sequentialKinds[number];
export type Rejection = 'INVALID_SPAWN' | 'INVALID_TERRAIN' | 'INSUFFICIENT_CLEARANCE' |
  'UNREACHABLE_GOAL' | 'INVALID_OBSTACLE_SEQUENCE' | 'SEARCH_BUDGET_EXHAUSTED' | 'UNSUPPORTED_GEOMETRY';
export class FixtureError extends Error {
  constructor(readonly code: Rejection, readonly counts: Partial<Record<Rejection, number>>) {
    super('Sequential fixture: ' + code);
  }
}

export function rotateHeading(pose: Pose, turns: number): Pose {
  const angle = turns * Math.PI / 4;
  return { up: pose.up, forward: normal(mix(pose.forward, Math.cos(angle), cross(pose.up, pose.forward), Math.sin(angle))) };
}

export function sequentialFixture(w: ModelWorld, actor: Actor, kind: SequentialKind, budget = 24000) {
  const terrain = authority(w);
  const counts: Partial<Record<Rejection, number>> = {};
  const reject = (reason: Rejection) => { counts[reason] = (counts[reason] ?? 0) + 1; };
  if (!terrain.flora) throw new FixtureError('UNSUPPORTED_GEOMETRY', counts);
  const radius = characterShape(actor.id).radius;
  const face = region(actor.up);
  const hop = (p: Pose) => w.travel(p, survival1.step);
  const blocked = (p: Pose) => terrain.blocked(p.up, hop(p).up, radius);
  const kindMatches = (a: string, b: string) => kind === 'O3-D'
    ? ['rock', 'tree'].includes(a) && ['rock', 'tree'].includes(b)
    : a === (kind === 'O3-B' ? 'tree' : 'rock') && b === (kind === 'O3-A' ? 'tree' : 'rock');
  const startingLayers: ('rock' | 'tree')[] = kind === 'O3-D' ? ['rock', 'tree'] : [kind === 'O3-B' ? 'tree' : 'rock'];
  const solidIds = new Set<string>();
  const turns = [1, -1, 2, -2, 3, -3, 4];
  let examined = 0;
  for (const offset of [0, 8, 16, 24, 36, 48, 64]) for (let ray = 0; ray < (offset ? 16 : 1); ray++) {
    const near = w.travel(rotateHeading(actor, ray / 2), offset);
    for (const solid of terrain.flora.solids(near.up, 12, startingLayers)) {
      if (solidIds.has(solid.id) || region(solid.up) !== face) continue;
      solidIds.add(solid.id);
      for (let side = 0; side < 24; side++) {
        const basis = tangent(solid.up, Math.abs(solid.up[0]) < 0.9 ? [1,0,0] : [0,1,0]);
        const { up } = w.travel(rotateHeading({ up: solid.up, forward: basis }, side / 3), solid.radius + radius + 0.045);
        if (region(up) !== face || !terrain.standable(up, radius)) {
          reject('INVALID_SPAWN');
          continue;
        }
        const spawn = { up, forward: tangent(up, solid.up) };
        const first = blocked(spawn);
        if (!first?.obstacle || !startingLayers.some(kind => kind === first.reason)) {
          reject('INVALID_TERRAIN');
          continue;
        }
        const initiallyVisible = new Set([-1,0,1].map((angle) => blocked(rotateHeading(spawn, angle))?.obstacle));
        for (const firstTurn of turns) {
          let approach = rotateHeading(spawn, firstTurn);
          for (let steps = 0; steps <= 22; steps++) {
            if (++examined > budget) {
              reject('SEARCH_BUDGET_EXHAUSTED');
              throw new FixtureError('SEARCH_BUDGET_EXHAUSTED', counts);
            }
            const second = blocked(approach);
            if (!second) {
              const next = hop(approach);
              if (region(next.up) !== face || !terrain.standable(next.up, radius)) {
                reject('INVALID_TERRAIN');
                break;
              }
              approach = next;
              continue;
            }
            if (steps < 3 || !second.obstacle || initiallyVisible.has(second.obstacle) ||
              !kindMatches(first.reason, second.reason)) {
              reject(steps === 0 ? 'INSUFFICIENT_CLEARANCE' : 'INVALID_OBSTACLE_SEQUENCE');
              break;
            }
            for (const secondTurn of turns) {
              if (kind === 'O3-D' && Math.sign(firstTurn) === Math.sign(secondTurn)) continue;
              let goal = rotateHeading(approach, secondTurn);
              let walked = 0;
              for (; walked < 5; walked++) {
                const next = hop(goal);
                if (blocked(goal) || region(next.up) !== face || !terrain.standable(next.up, radius)) break;
                goal = next;
              }
              if (walked === 5 && w.distance(spawn.up, goal.up) >= 0.45) {
                return { spawn, approach, goal, first: first.obstacle, second: second.obstacle,
                  firstTurn, secondTurn, steps, finishSteps: walked, examined, counts };
              }
              reject('UNREACHABLE_GOAL');
            }
            break;
          }
        }
      }
    }
  }
  reject('SEARCH_BUDGET_EXHAUSTED');
  throw new FixtureError('SEARCH_BUDGET_EXHAUSTED', counts);
}
