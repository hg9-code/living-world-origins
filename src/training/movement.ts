import type { ExperimentInput, ExperimentOutcome } from '../survival/experiment';
import { cueOf, cues, type Proposal } from '../survival/forage';
import { survival1 } from '../survival/rules';

export const movementActions = ['WALK_FORWARD', 'TURN_LEFT', 'TURN_RIGHT', 'STOP', 'REST'] as const;
const proposals = {
  WALK_FORWARD: 'move', TURN_LEFT: 'left', TURN_RIGHT: 'right', STOP: 'stop', REST: 'rest',
} as const satisfies Record<typeof movementActions[number], Proposal>;

export function decodeMovement(action: string): Proposal {
  if (!Object.hasOwn(proposals, action)) throw Error('Invalid locomotion action schema: ' + action);
  return proposals[action as keyof typeof proposals];
}

export const gates = [
  { name: 'walk', minimum: 0.9 },
  { name: 'turn-and-walk', minimum: 0.9 },
  { name: 'avoid-obstacle', minimum: 0.75 },
  { name: 'explore', minimum: 0.7 },
  { name: 'resources', minimum: 1 },
] as const;

export const movementSchemas = {
  policy: 'movement-local-q-1', observation: 'body-local-1',
  action: 'planet-motor-1', reward: 'movement-progress-1',
} as const;

/** Episode-private odometry, with an origin in the initial body frame. */
export function movementTask(stage: number, turn: -1 | 1) {
  let heading = 0, x = 0, y = 0, progress = 0, failures = 0, afterTurn = 0;
  const visited = new Set(['0,0']);
  function headingError() {
    const delta = turn * Math.PI / 4 - heading;
    return Math.atan2(Math.sin(delta), Math.cos(delta));
  }
  return {
    encode({ observation, locomotion }: ExperimentInput) {
      if (!locomotion) throw Error('Missing local locomotion sensors');
      const key = [
        observation.physiology.energy < 0.2 ? 0 : 1,
        Math.sign(Math.round(locomotion.slope * 8)),
        locomotion.blocked.map(Number).join(''),
        Number(observation.touch.includes('blocked')),
        Math.sign(observation.proprioception.direction),
        stage === 1 ? Math.round(headingError() / (Math.PI / 4)) : 0,
      ].join(':');
      if (stage === 4) {
        const cue = (hue: number) => {
          const feature = observation.vision.find((object) => cueOf(object.hue) === cueOf(hue));
          return feature ? [Math.round(feature.bearing * 2), feature.distanceBand].join(':') : '-';
        };
        return [key, cue(cues.water), cue(cues.ripe), Number(observation.carry.food > 0), Number(!!observation.waterAtHand)].join(':');
      }
      if (stage !== 3) return key;
      const familiar = [Math.PI / 4, 0, -Math.PI / 4].map((offset) => {
        const angle = heading + offset;
        const candidate = [Math.round(x + Math.cos(angle)), Math.round(y + Math.sin(angle))].join(',');
        return Number(visited.has(candidate));
      });
      return key + ':' + familiar.join('');
    },
    record(input: ExperimentInput, result: ExperimentOutcome) {
      const motor = result.diagnostic;
      if (!motor) throw Error('Missing motor outcome');
      const error = Math.abs(headingError());
      heading += motor.headingDelta;
      const nextError = Math.abs(headingError());
      const steps = motor.movedMetres / survival1.step;
      if (nextError < 1e-6) afterTurn += motor.movedMetres;
      const signed = result.proposal === 'retreat' ? -steps : steps;
      x += Math.cos(heading) * signed;
      y += Math.sin(heading) * signed;
      const tile = [Math.round(x), Math.round(y)].join(',');
      const novel = steps > 0 && !visited.has(tile);
      if (novel) visited.add(tile);
      const radial = Math.hypot(x, y);
      const gain = Math.max(0, radial - progress);
      progress = Math.max(progress, radial);
      failures = result.accepted ? 0 : failures + 1;
      const energy = Math.max(0, input.observation.physiology.energy - result.physiology.energy);
      const displacement = (0.1 * steps + 0.35 * Math.min(gain, 1)) * (stage === 1 && nextError >= 1e-6 ? 0 : 1);
      return displacement + (stage === 1 ? 0.4 * (error - nextError) : 0) +
        (stage === 3 && novel ? 0.12 : 0) +
        (stage === 4 && result.drinking?.natural ? 1 : 0) +
        (stage === 4 && result.accepted && result.proposal === 'eat' ? 1 : 0) -
        Math.min(failures, 3) * 0.3 - energy - 0.02 -
        (motor.headingDelta && stage !== 1 ? 0.03 : 0);
    },
    metrics() {
      return { headingError: Math.abs(headingError()), postTurnMetres: afterTurn, distinctTiles: visited.size };
    },
  };
}
