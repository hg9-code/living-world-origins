import { readFileSync } from 'node:fs';

const evaluation = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const summary = [];
for (const arm of new Set(evaluation.results.map(row => row.arm))) {
  const rows = evaluation.results.filter(row => row.arm === arm);
  const valid = rows.filter(row => row.ticks);
  const total = field => valid.reduce((sum, row) => sum + (row[field] ?? 0), 0);
  const averageMicroseconds = field => total(field) * 1000 / (total('ticks') || 1);
  const success = valid.filter(row => row.success).length;
  const p = success / rows.length;
  const z = 1.959963984540054;
  const denom = 1 + z ** 2 / rows.length;
  const center = (p + z ** 2 / (2 * rows.length)) / denom;
  const half = z * Math.sqrt(p * (1 - p) / rows.length + z ** 2 / (4 * rows.length ** 2)) / denom;
  const failures = {};
  for (const row of rows) {
    const reason = row.rejection ? 'INVALID_FIXTURE' : row.success ? 'PASS' :
      !row.second ? 'SECOND_ENCOUNTER_NOT_OBSERVED' : !row.adjusted ? 'NO_TURN_AFTER_ENCOUNTER' :
      row.recovery.closestAfterTurn <= 0.18 ? 'WITHIN_RADIUS_WITHOUT_O3_SUCCESS' :
      row.recovery.finalDistance - row.recovery.closestAfterTurn > 0.15 ? 'DEPARTED_AFTER_APPROACH' :
      'TIMEOUT_OUTSIDE_GOAL_RADIUS';
    failures[reason] = (failures[reason] ?? 0) + 1;
  }
  summary.push({ arm, planned: rows.length, runnable: valid.length, success, wilson95: [Math.max(0, center - half), Math.min(1, center + half)],
    encounters: valid.filter(r => r.second).length, adjusted: valid.filter(r => r.adjusted).length,
    reacquired: valid.filter(r => r.recovery.reacquired > 0).length,
    approached: valid.filter(r => r.recovery.closestAfterTurn != null && r.recovery.closestAfterTurn <= 0.3).length,
    stopped: valid.filter(r => r.recovery.stoppedAt != null).length,
    stoppedAfterTurn: valid.filter(r => r.recovery.stoppedAt != null && r.adjusted && r.recovery.stoppedAt >= r.recovery.adjustedTick).length,
    meanPostTurnProgress: valid.filter(r => r.adjusted).length ? valid.filter(r => r.adjusted)
      .reduce((sum, r) => sum + r.recovery.distanceAfterTurn - r.recovery.finalDistance, 0) / valid.filter(r => r.adjusted).length : null,
    loops: total('loops'), blocked: total('blocked'), metres: total('metres'), energy: total('energy'), ticks: total('ticks'),
    inferenceUs: averageMicroseconds('inferenceMs'), memoryUs: averageMicroseconds('memoryMs'),
    validationUs: averageMicroseconds('validationMs'), integrationUs: averageMicroseconds('integrationMs'),
    skillUs: valid.reduce((sum, row) => sum + (row.recovery.selectionMs ?? 0), 0) * 1000 / (total('ticks') || 1),
    failures });
}
console.log(JSON.stringify({ summary, turnSuccesses: evaluation.turns.filter(row => row.success).length,
  turnTrials: evaluation.turns.length, rate: evaluation.rate, gatePassed: evaluation.gatePassed }, null, 2));
