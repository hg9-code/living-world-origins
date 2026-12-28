import type { LocalGoal } from './goal-memory';

export type RecoveryObservation = {
  cue: LocalGoal;
  blocked: readonly boolean[];
  lowEnergy: boolean;
  failedBearing: boolean;
};
export const navigationSkills = ['EXPLORE', 'AVOID', 'RECOVER', 'REORIENT', 'APPROACH', 'STOP'] as const;
type Skill = typeof navigationSkills[number];
type MotorFeedback = { blocked: boolean; movedMetres: number; headingDelta: number };
const horizon: Record<Skill, number> = { EXPLORE: 3, AVOID: 3, RECOVER: 2, REORIENT: 2, APPROACH: 3, STOP: 1 };

export function goalInReach(cue: LocalGoal) {
  return cue.status === 'VISIBLE_GOAL' && cue.metres <= 0.15;
}

export function recoveryMemory() {
  const recent: MotorFeedback[] = [];
  return {
    record(outcome: MotorFeedback) {
      recent.push({ ...outcome });
      if (recent.length > 5) recent.shift();
    },
    state(o: RecoveryObservation) {
      if (goalInReach(o.cue)) return 'GOAL_REACHED';
      if (o.blocked[1]) return 'OBSTACLE_DETECTED';
      if (recent.some(step => step.blocked)) return 'DETOUR_IN_PROGRESS';
      if (o.cue.status === 'VISIBLE_GOAL') return 'GOAL_APPROACH';
      if (o.cue.status === 'REMEMBERED_GOAL' || recent.some(step => step.headingDelta !== 0)) return 'GOAL_REACQUISITION';
      return 'EXPLORING';
    },
  };
}

export function recoveryKey(o: RecoveryObservation) {
  const cue = o.cue;
  const bearing = cue.status === 'UNKNOWN_GOAL' ? 0 : Math.sign(cue.bearing) *
    (Math.abs(cue.bearing) < Math.PI / 8 ? 0 : Math.abs(cue.bearing) < Math.PI / 2 ? 1 : 2);
  const range = cue.status === 'UNKNOWN_GOAL' ? '-' : cue.metres <= 0.15 ? 'near' : 'far';
  return [cue.status, bearing, range, cue.status !== 'UNKNOWN_GOAL' && cue.confidence >= 0.5 ? 1 : 0,
    o.blocked.map(Number).join(''), Number(o.lowEnergy), Number(o.failedBearing)].join('/');
}

export function availableSkills(o: RecoveryObservation): Skill[] {
  const options: Skill[] = ['EXPLORE'];
  if (o.blocked.some(Boolean)) options.push('AVOID');
  if (o.failedBearing || o.cue.status !== 'VISIBLE_GOAL') options.push('RECOVER');
  if (o.cue.status !== 'UNKNOWN_GOAL' && Math.abs(o.cue.bearing) >= Math.PI / 8) options.push('REORIENT');
  if (o.cue.status !== 'UNKNOWN_GOAL' && !o.blocked[1]) options.push('APPROACH');
  if (goalInReach(o.cue)) options.push('STOP');
  return options;
}

// Motor masks express local skill constraints. Q-values choose among allowed actions.
export function skillMotors(skill: Skill): readonly number[] {
  switch (skill) {
    case 'STOP': return [3];
    case 'REORIENT': return [1, 2];
    case 'RECOVER': return [1, 2, 4];
    case 'APPROACH': return [0, 1, 2];
    case 'AVOID': return [0, 1, 2];
    case 'EXPLORE': return [0, 1, 2, 4];
  }
}

export function activeOption(skill: Skill) {
  let elapsed = 0, cumulative = 0, factor = 1, failed = false;
  return {
    skill,
    record(reward: number, blocked: boolean, gamma: number) {
      cumulative += factor * reward;
      factor *= gamma;
      elapsed++;
      failed ||= blocked;
    },
    done(next: RecoveryObservation) {
      return failed || elapsed >= horizon[skill] || !availableSkills(next).includes(skill) ||
        (goalInReach(next.cue) && skill !== 'STOP');
    },
    result: () => ({ elapsed, cumulative, factor, failed }),
  };
}

export function recoveryReward(o: RecoveryObservation, outcome: MotorFeedback, action: number) {
  const cue = o.cue;
  const aligned = cue.status !== 'UNKNOWN_GOAL' && Math.abs(cue.bearing) < Math.PI / 4;
  const arrival = action === 3 && !outcome.blocked && goalInReach(cue);
  return {
    arrival: Number(arrival) * 2,
    stall: Number(action === 3 && !arrival) * -0.15,
    turn: outcome.headingDelta === 0 ? 0 : -0.025,
    approach: aligned && !goalInReach(cue) ? outcome.movedMetres * 0.8 : 0,
    overshoot: goalInReach(cue) ? -outcome.movedMetres : 0,
  };
}
