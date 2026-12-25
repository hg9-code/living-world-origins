import type { ExperimentInput, ExperimentOutcome } from '../survival/experiment';
import { survival1 } from '../survival/rules';

export const turningSchemas = {
  policy: 'shared-heading-q-1', observation: 'heading-and-contact-1',
  action: 'planet-motor-1', reward: 'committed-progress-2',
} as const;

type Sensors = Pick<ExperimentInput, 'locomotion' | 'observation'>;

/** Integrate only the actor's own committed yaw and displacement. One unit of yaw is 45°. */
export function turningTask(target: number | null) {
  let heading = 0, x = 0, y = 0, distance = 0, best = 0, bestProgress = 0;
  let blockedStreak = 0, lastTurn = 0, turns = 0;
  const error = () => target === null ? 0 : ((target - heading + 12) % 8 + 8) % 8 - 4;
  return {
    key({ locomotion, observation }: Sensors) {
      if (!locomotion) throw Error('Missing body-local sensors');
      const offset = error();
      // An in-place turn is shared across terrain bins. Clearance is relevant when walking.
      if (offset) return 'bearing:' + offset;
      if (target !== null) return 'aligned:' + Number(locomotion.blocked[1]);
      const contacts = locomotion.blocked.map(Number).join('');
      const lowEnergy = Number(observation.physiology.energy < 0.2);
      return ['avoid', contacts, lowEnergy, contacts === '111' ? lastTurn : 0].join(':');
    },
    record(input: ExperimentInput, result: ExperimentOutcome) {
      const motor = result.diagnostic;
      if (!motor) throw Error('Missing committed movement diagnostics');
      const delta = Math.round(motor.headingDelta / (Math.PI / 4));
      const reversed = delta !== 0 && delta === -lastTurn;
      heading = ((heading + delta) % 8 + 8) % 8;
      if (delta) turns++;
      lastTurn = delta;
      x += Math.cos(heading * Math.PI / 4) * motor.movedMetres;
      y += Math.sin(heading * Math.PI / 4) * motor.movedMetres;
      if (error() === 0) distance += motor.movedMetres;
      blockedStreak = result.accepted ? 0 : blockedStreak + 1;
      const energy = Math.max(0, input.observation.physiology.energy - result.physiology.energy);
      const progress = target === null ? Math.hypot(x, y) : distance;
      const gain = Math.max(0, progress - bestProgress);
      bestProgress = Math.max(bestProgress, progress);
      best = Math.max(best, Math.abs(y));
      return gain / survival1.step * 0.65 - 0.035 - energy -
        Math.min(3, blockedStreak) * 0.35 - Number(reversed) * 0.12 -
        Number(delta !== 0) * 0.025;
    },
    metrics() {
      return { headingError: Math.abs(error()) * Math.PI / 4, postTurnMetres: distance,
        forwardMetres: x, lateralMetres: Math.abs(y), lateralPeakMetres: best, turns };
    },
  };
}
