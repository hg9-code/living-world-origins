import { authority, type ModelWorld } from '../biosphere/authority';
import { characterShape } from '../biosphere/body';
import { region, tangent } from '../planet/geometry';
import type { Actor } from '../planet/simulation';
import { survival1 } from '../survival/rules';
import { FixtureError, rotateHeading } from './sequential-fixture';

export type RecoveryFamily = 'blocked' | 'pocket';
export const recoveryTerrain = 'natural11-recovery-v1';

export function recoveryFixture(w: ModelWorld, actor: Actor, family: RecoveryFamily) {
  const terrain = authority(w), radius = characterShape(actor.id).radius;
  const move = (p: ReturnType<typeof rotateHeading>) => w.travel(p, survival1.step);
  const block = (p: ReturnType<typeof rotateHeading>) => terrain.blocked(p.up, move(p).up, radius);
  const seen = new Set<string>(), face = region(actor.up);
  for (const offset of [0, 8, 16, 24, 40]) for (let ray=0; ray<(offset?12:1); ray++) {
    const nearby = w.travel(rotateHeading(actor,ray*2/3),offset);
    for (const solid of terrain.flora?.solids(nearby.up,8,['rock','tree']) ?? []) {
      if (seen.has(solid.id)) continue;
      seen.add(solid.id);
      const basis = tangent(solid.up,Math.abs(solid.up[0])<0.9?[1,0,0]:[0,1,0]);
      for(let i=0;i<20;i++) {
        const { up }=w.travel(rotateHeading({up:solid.up,forward:basis},i*0.4),solid.radius+radius+0.035);
        if (region(up)!==face || !terrain.standable(up,radius)) continue;
        const spawn={up,forward:tangent(up,solid.up)};
        const front=block(spawn);
        if(!front?.obstacle) continue;
        const sides=[-1,1].map(turn=>block(rotateHeading(spawn,turn)));
        if(family==='pocket' ? !sides.every(Boolean) : sides.every(Boolean)) continue;
        const turns=family==='pocket'?[3,-3,4,2,-2]:[1,-1,2,-2];
        for(const turn of turns) {
          let goal=rotateHeading(spawn,turn), steps=0;
          while(steps<5 && !block(goal)) {
            const next=move(goal);
            if(!terrain.standable(next.up,radius)) break;
            goal=next;
            steps++;
          }
          if(steps===5) return { spawn, goal, turn, steps, initialBlock:front.reason,
            blockedDirections:1+sides.filter(Boolean).length, distinctObstacles:new Set(
              [front.obstacle,...sides.map(side=>side?.obstacle)].filter(Boolean)).size };
        }
      }
    }
  }
  throw new FixtureError('UNREACHABLE_GOAL',{UNREACHABLE_GOAL:1});
}
