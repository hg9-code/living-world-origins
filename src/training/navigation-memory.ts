import type { ExperimentInput, ExperimentOutcome } from '../survival/experiment';

export function navigationMemory() {
  let yaw = 0, x = 0, y = 0, failed = false, previousTurn = 0, loops = 0;
  let components: Record<string, number> = {};
  const seen = new Set(['0,0']);
  const failedDirections = new Set<string>();
  const direction = (delta: number) => ((yaw + delta) % 8 + 8) % 8;
  const cell = (angle: number, steps: number) =>
    [Math.round(x + Math.cos(angle) * steps), Math.round(y + Math.sin(angle) * steps)].join(',');
  const bearing = () => cell(0, 0) + ':' + yaw;
  return {
    key(input: ExperimentInput, base: string) {
      return [base, Number(failed || failedDirections.has(bearing())), Number(seen.has(cell(yaw * Math.PI / 4, 1))),
        Math.sign(Math.round((input.locomotion?.slope ?? 0) * 8))].join(':');
    },
    record(input: ExperimentInput, outcome: ExperimentOutcome) {
      const motion = outcome.diagnostic;
      if (!motion) throw Error('Missing motor outcome');
      const turn = Math.round(motion.headingDelta / (Math.PI / 4));
      const reversal = turn !== 0 && turn === -previousTurn;
      yaw = direction(turn);
      previousTurn = turn;
      const angle = yaw * Math.PI / 4;
      const steps = motion.movedMetres / 0.1;
      x += Math.cos(angle) * steps;
      y += Math.sin(angle) * steps;
      const at = cell(angle, 0);
      const fresh = steps > 0 && !seen.has(at);
      if (steps && !fresh) loops++;
      if (fresh && seen.size < 128) seen.add(at);
      if (outcome.blocked && failedDirections.size < 32) failedDirections.add(bearing());
      const repeat = failed && outcome.blocked;
      failed = outcome.blocked;
      const effort = Math.max(0, input.observation.physiology.energy - outcome.physiology.energy);
      components = { novelty: Number(fresh) * 0.35, step: -0.02, effort: -effort,
        blocked: -Number(outcome.blocked) * 0.45, repeat: -Number(repeat) * 0.25,
        reversal: -Number(reversal) * 0.14, revisit: -Number(steps > 0 && !fresh) * 0.05 };
      return Object.values(components).reduce((sum, value) => sum + value, 0);
    },
    diagnostics: () => ({ yaw, x, y, failed, previousTurn, loops, seen: [...seen], failedDirections: [...failedDirections], components }),
    loops: () => loops,
  };
}
