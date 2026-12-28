import { readFileSync } from 'node:fs';

const { data } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const mean = list => list.length ? list.reduce((sum, item) => sum + item, 0) / list.length : null;
const group = (rows, key) => [...new Set(rows.map(row => row[key]))].map(value => [value, rows.filter(row => row[key] === value)]);
const total = (rows, key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);
function describe(rows) {
  const runnable = rows.filter(row => row.ticks);
  const samples = runnable.flatMap(row => row.belief?.trace ?? []);
  const diag = samples.flatMap(row => row.diagnostic ? [row.diagnostic] : []);
  const updates = runnable.flatMap(row => row.belief?.updates ?? []);
  const actions = [0, 1, 2, 3, 4].map(i => runnable.reduce((sum, row) => sum + row.proposed[i], 0));
  const ticks = total(runnable, 'ticks');
  const belief = key => runnable.reduce((sum, row) => sum + (row.belief?.[key] ?? 0), 0);
  const max = values => values.length ? Math.max(...values) : null;
  return { planned: rows.length, runnable: runnable.length, success: runnable.filter(row => row.success).length,
    arrivals: runnable.filter(row => row.arrival ?? row.success).length, recovered: runnable.filter(row => row.r2).length,
    actions, greedy: [0, 1, 2, 3, 4].map(a => diag.filter(row => row.greedy === a).length),
    exploratory: diag.filter(row => row.explored).length, ticks, dominance: ticks ? Math.max(...actions) / ticks : null,
    actionEntropy: ticks ? -actions.reduce((sum, n) => sum + (n ? n / ticks * Math.log(n / ticks) : 0), 0) : null,
    displacement: total(runnable, 'metres'), loops: total(runnable, 'loops'), blocked: total(runnable, 'blocked'), energy: total(runnable, 'energy'),
    idle: actions[3] + actions[4], margin: mean(diag.map(row => row.margin)),
    peakOnlineQ: max(diag.flatMap(row => row.values.map(Math.abs))), peakTargetQ: max(diag.flatMap(row => row.target.map(Math.abs))),
    peakActivation: max(diag.map(row => row.peakActivation)), active: mean(diag.map(row => row.active)),
    peakGradient: max(updates.map(row => row.gradientNorm)), meanAbsTD: mean(updates.map(row => row.meanAbsTD)),
    loss: mean(updates.map(row => row.loss)), clipped: updates.filter(row => row.clip < 1).length,
    targetCopies: updates.filter(row => row.synchronized).map(row => row.step),
    beliefEntropy: belief('observations') ? belief('entropy') / belief('observations') : null,
    visibilityBrier: belief('observations') ? belief('brier') / belief('observations') : null,
    meanFilterUs: belief('observations') ? 1000 * belief('filterMs') / belief('observations') : null,
    meanInferenceUs: samples.length ? 1000 * belief('inferenceMs') / samples.length : null,
    meanSampleUs: updates.length ? 1000 * belief('sampleMs') / updates.length : null,
    meanUpdateUs: updates.length ? 1000 * belief('trainingMs') / updates.length : null,
    beliefDeltaTurns: mean(diag.filter(row => row.turn !== 0).map(row => row.beliefDelta)),
    beliefDeltaMoves: mean(diag.filter(row => row.moved > 0).map(row => row.beliefDelta)) };
}
const replay = Object.fromEntries(Object.entries(data.models).map(([arm, model]) => {
  const rows = model.network.replay.entries;
  return [arm, { size: rows.length, actions: [0, 1, 2, 3, 4].map(i => rows.filter(row => row.action === i).length),
    terminal: rows.filter(row => row.done).length, visible: rows.filter(row => row.feedback.visible).length,
    remembered: rows.filter(row => row.feedback.remembered).length, moved: rows.filter(row => row.feedback.moved > 0).length,
    blocked: rows.filter(row => row.feedback.blocked).length, entropy: mean(rows.map(row => row.feedback.entropy)),
    meanRewards: [0, 1, 2, 3, 4].map(i => mean(rows.filter(row => row.action === i).map(row => row.reward))) }];
}));
const summarize = rows => Object.fromEntries(group(rows, 'arm').map(([arm, items]) => [arm, describe(items)]));
console.log(JSON.stringify({ training: summarize(data.training), replay,
  ...(data.evaluation ? { r1: summarize(data.evaluation.r1), transfer: summarize(data.evaluation.transfer) } : {}) }, null, 2));
