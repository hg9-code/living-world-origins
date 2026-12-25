import { authority, type ModelWorld } from '../biosphere/authority';
import { characterShape } from '../biosphere/body';
import { cross, mix, normal, region, tangent, type Pose } from '../planet/geometry';
import type { Actor } from '../planet/simulation';
import { survival1 } from '../survival/rules';
import { waterScenario } from './water-scenarios';

export const obstacleLevels = [
  ['O1', 'O2'], ['O1', 'O5'], ['O3'], ['O4'], ['O6'], ['O7', 'O8'],
] as const;
export type ObstacleScenario = (typeof obstacleLevels)[number][number];

function rotated(p: Pose, eighths: number): Pose {
  const angle = eighths * Math.PI / 4;
  return { up: p.up, forward: normal(mix(p.forward, Math.cos(angle), cross(p.up, p.forward), Math.sin(angle))) };
}

/** Find a natural start and prove one short walkable escape in the fixture builder.
 * Return only an initial pose to the host. The policy never receives the proof or its heading.
 */
export function obstacleStart(w: ModelWorld, actor: Actor, scenario: ObstacleScenario): Pose {
  const terrain = authority(w);
  const radius = characterShape(actor.id).radius;
  const bank = scenario === 'O7' ? waterScenario(w, { ...actor }, 'W1') : undefined;
  const origin: Pose = bank ?? actor;
  const step = (p: Pose) => w.travel(p, survival1.step);
  const blocker = (p: Pose) => terrain.blocked(p.up, step(p).up, radius);
  const clear = (start: Pose) => {
    let pose = start;
    for (let i = 0; i < 4; i++) {
      const next = step(pose);
      if (blocker(pose) || !terrain.standable(next.up, radius)) return false;
      pose = next;
    }
    return true;
  };
  if (scenario === 'O1' || scenario === 'O2') {
    const reason = scenario === 'O1' ? 'rock' : 'tree';
    const examined = new Set<string>();
    for (const offset of [0, 4, 8, 12]) for (let azimuth = 0; azimuth < (offset ? 8 : 1); azimuth++) {
      const local = w.travel(rotated(origin, azimuth), offset);
      for (const feature of terrain.flora?.solids(local.up, 7, [reason]) ?? []) {
        if (examined.has(feature.id)) continue;
        examined.add(feature.id);
        const basis = { up: feature.up, forward: tangent(feature.up, actor.up) };
        for (let side = 0; side < 16; side++) {
          const { up } = w.travel(rotated(basis, side / 2), feature.radius + radius + 0.045);
          if (region(up) !== region(actor.up) || !terrain.standable(up, radius)) continue;
          const start = { up, forward: tangent(up, feature.up) };
          if (blocker(start)?.reason !== reason) continue;
          const alternatives = [-2, -1, 1, 2];
          if (alternatives.some((turn) => clear(rotated(start, turn)))) return start;
        }
      }
    }
  }
  for (const metres of [0, 0.25, 0.5, 1, 2, 4, 8, 12]) {
    for (let azimuth = 0; azimuth < 16; azimuth++) {
      const pose = w.travel(rotated(origin, azimuth / 2), metres);
      if (region(pose.up) !== region(actor.up) || !terrain.standable(pose.up, radius)) continue;
      for (let direction = 0; direction < 8; direction++) {
        const start = rotated(pose, direction);
        const front = blocker(start);
        const left = blocker(rotated(start, 1));
        const right = blocker(rotated(start, -1));
        const hits = [front, left, right];
        const obstacles = new Set(hits.flatMap((hit) => hit?.obstacle ? [hit.obstacle] : []));
        if (scenario === 'O4') {
          const ahead = step(start);
          if (!front && left && right && blocker(rotated(ahead, 1)) && blocker(rotated(ahead, -1)) && clear(start))
            return start;
          continue;
        }
        if (!front) continue;
        const matches = {
          O1: front.reason === 'rock' && obstacles.size === 1,
          O2: front.reason === 'tree' && obstacles.size === 1,
          O3: obstacles.size >= 2,
          O5: front.reason === 'slope' && hits.some((hit) => !hit),
          O6: !!left && !!right,
          O7: front.reason === 'depth' || front.reason === 'current',
          O8: hits.some((hit) => hit?.reason === 'rock') && hits.some((hit) => hit?.reason === 'tree'),
        }[scenario];
        if (!matches) continue;
        const exits = scenario === 'O6' ? [-3, -2, 2, 3] : [-2, -1, 1, 2];
        if (exits.some((turn) => clear(rotated(start, turn)))) return start;
      }
    }
  }
  throw Error('No standable start matching obstacle fixture ' + scenario);
}
