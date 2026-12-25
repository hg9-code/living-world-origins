import { authority, type ModelWorld } from '../biosphere/authority';
import { characterShape } from '../biosphere/body';
import { cross, mix, normal, region, type Pose } from '../planet/geometry';
import type { Actor } from '../planet/simulation';
import { survival1 } from '../survival/rules';

export type MovementScenario = 'flat' | 'slope' | 'obstacle' | 'shore' | 'field';

export function movementStart(w: ModelWorld, actor: Actor, scenario: Exclude<MovementScenario, 'shore'>): Pose {
  if (scenario === 'field') return { up: actor.up, forward: actor.forward };
  const terrain = authority(w);
  const radius = characterShape(actor.id).radius;
  const rotate = (p: Pose, angle: number) =>
    normal(mix(p.forward, Math.cos(angle), cross(p.up, p.forward), Math.sin(angle)));
  for (const distance of [0, 0.25, 0.5, 1, 2, 4, 8, 12]) {
    for (let i = 0; i < 24; i++) {
      const pose = w.travel({ up: actor.up, forward: rotate(actor, i * Math.PI / 12) }, distance);
      if (region(pose.up) !== region(actor.up) || !terrain.standable(pose.up, radius)) continue;
      for (let j = 0; j < 8; j++) {
        const direction = { ...pose, forward: rotate(pose, j * Math.PI / 4) };
        const end = w.travel(direction, survival1.step).up;
        const hit = terrain.blocked(pose.up, end, radius);
        if (scenario === 'obstacle') {
          if (!hit || !['rock', 'tree', 'log'].includes(hit.reason)) continue;
          const exit = [-1, 1].some((side) => {
            const turn = { ...pose, forward: rotate(direction, side * Math.PI / 4) };
            return !terrain.blocked(pose.up, w.travel(turn, survival1.step).up, radius);
          });
          if (exit) return direction;
        } else if (!hit) {
          const grade = Math.abs(terrain.relief.sample(end).height - terrain.relief.sample(pose.up).height) / survival1.step;
          if (scenario === 'flat' ? grade < 0.07 : grade >= 0.07 && grade < 0.4) return direction;
        }
      }
    }
  }
  throw Error('No standable start matching movement fixture ' + scenario);
}
