import { authority, type ModelWorld } from '../biosphere/authority';
import { characterShape } from '../biosphere/body';
import { cross, mix, normal, region, tangent, type Pose } from '../planet/geometry';
import type { Actor, Region } from '../planet/simulation';
import { accessibleDrink, drinkNear } from '../survival/water';
import { perceiveFood } from '../survival/step';
import { foodNear } from '../survival/resources';
import { obstacleStart, type ObstacleScenario } from './obstacle-scenarios';
import { survival1 } from '../survival/rules';

export type MovementScenario = 'flat' | 'slope' | 'obstacle' | ObstacleScenario | 'shore' | 'field' | 'water-approach' | 'plant-approach';

/** Privileged episode setup. A sensor-visible approach must start beyond interaction reach. */
export function resourceStart(w: ModelWorld, actor: Actor, owner: Region, resource: 'water-approach' | 'plant-approach'): Pose {
  const terrain = authority(w);
  const radius = characterShape(actor.id).radius;
  const water = resource === 'water-approach';
  const points = water
    ? drinkNear(w, actor.up, 12).map((p) => ({ target: p.water, support: p.bank }))
    : foodNear(w, actor.up, 12).filter((p) => region(p.position) === owner.id)
      .map((p) => ({ target: p.position, support: p.position }));
  const reach = water ? survival1.drinkReach : survival1.harvestReach;
  for (const { target, support } of points) {
    for (const offset of [0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.6, 1.8, 2]) {
      for (let i = 0; i < 8; i++) {
        const theta = i * Math.PI / 4;
        const basis = tangent(support, Math.abs(support[0]) < 0.9 ? [1,0,0] : [0,0,1]);
        const forward = normal(mix(basis, Math.cos(theta), cross(support, basis), Math.sin(theta)));
        const { up } = w.travel({ up: support, forward }, offset);
        if (region(up) !== owner.id || !terrain.standable(up, radius) || w.distance(up, target) <= reach) continue;
        const pose = { up, forward: tangent(up, target) };
        const approach = w.travel(pose, Math.max(0.1, w.distance(up, target) - reach + 0.05)).up;
        if (terrain.blocked(up, approach, radius)) continue;
        if (water && (accessibleDrink(w, up, reach) || !accessibleDrink(w, approach, reach))) continue;
        const perception = perceiveFood(w, owner, { ...actor, ...pose });
        if (water ? perception.water.length > 0 : perception.plants.some((p) => p.units > 0 && w.distance(p.s.position, target) < 1e-5))
          return pose;
      }
    }
  }
  throw Error('No standable start matching movement fixture ' + resource);
}

export function movementStart(w: ModelWorld, actor: Actor, scenario: Exclude<MovementScenario, 'shore'>, walkwayMetres = 0, turnSteps = 1): Pose {
  if (scenario.startsWith('O')) return obstacleStart(w, actor, scenario as ObstacleScenario);
  if (scenario === 'field') return { up: actor.up, forward: actor.forward };
  const terrain = authority(w);
  const radius = characterShape(actor.id).radius;
  const rotate = (p: Pose, angle: number) =>
    normal(mix(p.forward, Math.cos(angle), cross(p.up, p.forward), Math.sin(angle)));
  const walkable = (start: Pose, metres: number) => {
    let current = start;
    for (let i = 0; i < Math.ceil(metres / survival1.step); i++) {
      const next = w.travel(current, survival1.step);
      if (terrain.blocked(current.up, next.up, radius) || !terrain.standable(next.up, radius)) return false;
      current = next;
    }
    return true;
  };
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
          const slopeMatches = scenario === 'flat' ? grade < 0.07 : grade >= 0.07 && grade < 0.4;
          if (!slopeMatches || !walkable(direction, walkwayMetres)) continue;
          if (walkwayMetres && ![-1, 1].every((side) => walkable(
            { ...direction, forward: rotate(direction, side * turnSteps * Math.PI / 4) }, 0.3,
          ))) continue;
          return direction;
        }
      }
    }
  }
  throw Error('No standable start matching movement fixture ' + scenario);
}
