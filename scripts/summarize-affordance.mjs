import { readFileSync } from 'node:fs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const { data } = read(process.argv[2]);
const trials = data.evaluation;
const sum = (rows, f) => rows.reduce((total, row) => total + f(row), 0);
function wilson(success, n) {
  if (!n) return null;
  const p = success / n, z = 1.959963984540054, denominator = 1 + z ** 2 / n;
  const center = (p + z ** 2 / (2 * n)) / denominator;
  const half = z * Math.sqrt(p * (1 - p) / n + z ** 2 / (4 * n ** 2)) / denominator;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}
function summarize(rows) {
  return Object.fromEntries([...new Set(rows.map(row => row.arm))].map(arm => {
    const planned = rows.filter(row => row.arm === arm), valid = planned.filter(row => row.ticks);
    const ticks = sum(valid, r => r.ticks);
    const value = project => ticks ? sum(valid, project) : null;
    const wins = sum(valid, r => Number(r.success)), r2 = sum(valid, r => Number(r.r2 === true));
    return [arm, { planned: planned.length, runnable: valid.length, wins, r2,
      interval: wilson(wins, planned.length), ticks, travelled: value(r => r.metres), blocked: value(r => r.blocked),
      moves: value(r => r.motorAudit.filter(m => m.moved > 0).length), idle: value(r => r.proposed[3] + r.proposed[4]),
      loops: value(r => r.loops), energy: value(r => r.energy), arrived: value(r => Number(r.arrival ?? r.success)),
      reachedSecond: value(r => Number(r.second)), meanCallbackUs: ticks ? 1000 * value(r => r.inferenceMs) / ticks : null,
      meanScoresUs: ticks && valid.some(r => r.belief) ? 1000 * value(r => r.belief?.inferenceMs ?? 0) / ticks : null,
      meanFeaturesUs: ticks && valid.some(r => r.belief?.affordanceMs !== undefined) ?
        1000 * value(r => r.belief?.affordanceMs ?? 0) / (ticks + valid.length) : null }];
  }));
}
const p = data.predictor.validation;
console.log(JSON.stringify({ prediction: { ...p.aggregate, intervals: p.aggregate.binary.map((b, i) =>
  wilson((b.accuracy ?? 0) * p.aggregate.counts[i], p.aggregate.counts[i])) }, gates: data.curriculum,
  training: summarize(data.training), ...(trials ? { r1: summarize(trials.r1), transfer: summarize(trials.transfer) } : {}) }, null, 2));
