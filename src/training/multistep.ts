import type { LocalGoal } from './goal-memory';
import type { ExperimentOutcome } from '../survival/experiment';

export function compactNavigationKey(goal: LocalGoal, blocked: readonly boolean[], lowEnergy: boolean) {
  const bearing = goal.status === 'UNKNOWN_GOAL' ? '-' : Math.round(goal.bearing / (Math.PI / 2));
  const near = goal.status !== 'UNKNOWN_GOAL' && goal.metres <= 0.25;
  return [bearing, Number(near), blocked.map(Number).join(''), Number(lowEnergy)].join(':');
}

type DetourStep = { blocked: boolean; turn: number; moved: boolean };
export function detourMemory(saved: readonly DetourStep[] = []) {
  if (saved.length > 6 || saved.some(row => typeof row.blocked !== 'boolean' ||
    typeof row.moved !== 'boolean' || !Number.isFinite(row.turn))) throw Error('Invalid detour memory');
  const recent = saved.map(step => ({ ...step }));
  return {
    key() {
      const tail = recent.at(-1);
      return [Number(recent.some(step => step.blocked)), Math.sign(tail?.turn ?? 0),
        Number(recent.filter(step => step.turn !== 0).length >= 3)].join(':');
    },
    record(outcome: ExperimentOutcome) {
      const motor = outcome.diagnostic;
      if (!motor) throw Error('Missing committed movement');
      recent.push({ blocked: outcome.blocked, turn: motor.headingDelta, moved: motor.movedMetres > 0 });
      if (recent.length > 6) recent.shift();
    },
    snapshot: () => recent.map(step => ({ ...step })),
  };
}

export function detourReward(parts: Record<string, number>, goal: LocalGoal, recovery: boolean): Record<string, number> {
  const { novelty, goal: projection, ...costs } = parts;
  const local = goal.status !== 'UNKNOWN_GOAL';
  return { ...costs, novelty: novelty * (local ? 0.5 : 0.15),
    goal: projection < 0 ? projection * 0.25 : projection,
    recovery: recovery ? 0.08 : 0 };
}
