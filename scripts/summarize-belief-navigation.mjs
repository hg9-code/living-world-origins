import { readFileSync } from 'node:fs';

const evaluation = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const summary = [];
for (const stage of ['R2', 'G6']) for (const arm of new Set(evaluation.results.map(row => row.arm))) {
  const planned = evaluation.results.filter(row => row.stage === stage && row.arm === arm);
  const valid = planned.filter(row => row.ticks);
  const total = field => valid.reduce((sum, row) => sum + (row[field] ?? 0), 0);
  const beliefTotal = field => valid.reduce((sum, row) => sum + (row.belief?.[field] ?? 0), 0);
  const successes = valid.filter(row => row.success).length;
  const p = successes / planned.length;
  const z = 1.959963984540054;
  const denominator = 1 + z ** 2 / planned.length;
  const center = (p + z ** 2 / (2 * planned.length)) / denominator;
  const half = z * Math.sqrt(p * (1 - p) / planned.length + z ** 2 / (4 * planned.length ** 2)) / denominator;
  summary.push({ arm, stage, planned: planned.length, runnable: valid.length, successes,
    wilson95: [Math.max(0, center - half), Math.min(1, center + half)],
    reacquisition: valid.filter(row => row.recovery.recalledAfterLoss).length,
    reached: valid.filter(row => row.arrival).length, secondEncounter: valid.filter(row => row.second).length,
    secondTurn: valid.filter(row => row.adjusted).length, ticks: total('ticks'),
    blocked: total('blocked'), loops: total('loops'), energy: total('energy'), metres: total('metres'),
    idle: valid.reduce((sum, row) => sum + row.proposed[3] + row.proposed[4], 0),
    callbackUs: total('ticks') ? 1000 * total('inferenceMs') / total('ticks') : null,
    neuralUs: valid.some(row => row.belief) && total('ticks') ? 1000 * beliefTotal('inferenceMs') / total('ticks') : null,
    filterUs: beliefTotal('observations') ? 1000 * beliefTotal('filterMs') / beliefTotal('observations') : null,
    visibilityBrier: beliefTotal('observations') ? beliefTotal('brier') / beliefTotal('observations') : null,
    entropy: beliefTotal('observations') ? beliefTotal('entropy') / beliefTotal('observations') : null });
}
console.log(JSON.stringify(summary, null, 2));
