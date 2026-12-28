import type { LocalGoal } from './goal-memory';
import type { Transition } from './double-dqn';

export const recoveryVariants = {
  control: {},
  slow: { slow: true },
  floor: { floor: true },
  balanced: { balanced: true },
  combined: { slow: true, floor: true, balanced: true },
  neutral: { slow: true, floor: true, balanced: true, neutralBiases: true },
  'aligned-hmm': { slow: true, floor: true, balanced: true, aligned: true },
  'aligned-local': { slow: true, floor: true, balanced: true, aligned: true, noHMM: true },
  normalized: { slow: true, floor: true, balanced: true, aligned: true, normalized: true },
  target: { slow: true, floor: true, balanced: true, aligned: true, slowTarget: true },
} satisfies Record<string, RecoveryVariant>;

export type RecoveryVariant = {
  slow?: boolean; floor?: boolean; balanced?: boolean; aligned?: boolean; noHMM?: boolean;
  normalized?: boolean; slowTarget?: boolean; neutralBiases?: boolean;
};

export function explorationRate(episode: number, variant: RecoveryVariant) {
  return Math.max(variant.floor ? 0.2 : 0.1, 0.45 / (1 + episode / (variant.slow ? 128 : 48)));
}

export function balancedReplay(entries: readonly Transition[], count: number, rng: () => number) {
  const groups: Transition[][] = [[], [], [], [], []];
  for (const row of entries) groups[row.action].push(row);
  const occupied = groups.filter(group => group.length > 0);
  return Array.from({ length: Math.min(count, entries.length) }, () => {
    const group = occupied[Math.floor(rng() * occupied.length)];
    const row = group[Math.floor(rng() * group.length)];
    const probability = 1 / (occupied.length * group.length);
    return { row, probability, weight: 1 / (entries.length * probability) };
  });
}

export function actionEntropy(counts: readonly number[]) {
  const total = counts.reduce((sum, n) => sum + n, 0);
  return -counts.reduce((sum, n) => n ? sum + n / total * Math.log(n / total) : sum, 0);
}

export function alignmentReward(cue: LocalGoal, turn: number, metres: number, repeatTurns: number) {
  if (cue.status === 'UNKNOWN_GOAL') return repeatTurns >= 4 ? -0.08 : 0;
  const remaining = Math.atan2(Math.sin(cue.bearing - turn), Math.cos(cue.bearing - turn));
  const improved = Math.abs(cue.bearing) - Math.abs(remaining);
  if (turn !== 0) {
    return cue.confidence * Math.max(-0.15, Math.min(0.12, improved * 0.18)) -
      (repeatTurns >= 3 && improved <= 0 ? 0.08 : 0);
  }
  return cue.confidence * Math.max(0, Math.cos(cue.bearing)) * metres * 0.7;
}

export function normalizeRecoveryReward(reward: number) {
  return Math.max(-1, Math.min(1, reward / 1.5));
}
