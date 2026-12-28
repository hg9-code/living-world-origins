import type { LocalGoal } from './goal-memory';

export const affordanceSchema = 'local-action-outcomes-1';
export const compassAffordanceSchema = 'local-action-outcomes-compass-v1';
export const localWidth = 26;
export const actionCount = 5;
export const headNames = ['accepted', 'blocked', 'displacement', 'heading', 'energy', 'progress'] as const;
export type Outcome = [number, number, number, number, number, number | null];
export type TransitionLabel = Readonly<{
  x: number[]; next: number[]; action: number; reward: number; done: boolean;
  outcome: Outcome; seed: number; episode: number;
}>;
export type Affordance = { schema: typeof affordanceSchema | typeof compassAffordanceSchema; width: number; weights: number[]; velocity: number[]; steps: number };
export type Prediction = [number, number, number, number, number, number];
const featureCount = (schema: Affordance['schema']) => schema === compassAffordanceSchema ? 37 : localWidth;
const heads = headNames.length;
const scales = [1, 1, 0.1, 1, 0.02, 0.1];
const radians = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const size = (w: number, features: number) => (features + actionCount + 1) * w + (w + 1) * heads;

export function newAffordance(width: number, rng: () => number, schema: Affordance['schema'] = affordanceSchema): Affordance {
  if (!Number.isSafeInteger(width) || width < 4 || width > 128) throw Error('Invalid affordance width');
  const weights = Array.from({ length: size(width, featureCount(schema)) }, () => (rng() - 0.5) * 0.4);
  return { schema, width, weights, velocity: weights.map(() => 0), steps: 0 };
}

export function validateAffordance(model: Affordance) {
  if ((model.schema !== affordanceSchema && model.schema !== compassAffordanceSchema) || !Number.isInteger(model.width) || model.width < 4 || model.width > 128 ||
      !Number.isSafeInteger(model.steps) || model.steps < 0 ||
      ![model.weights, model.velocity].every(row => Array.isArray(row) && row.length === size(model.width, featureCount(model.schema)) && row.every(Number.isFinite)))
    throw Error('Invalid affordance checkpoint');
}

export function validateLabel(row: TransitionLabel, seeds: readonly number[], schema: Affordance['schema'] = affordanceSchema) {
  if (![row.x, row.next].every(x => Array.isArray(x) && x.length === featureCount(schema) && x.every(Number.isFinite)) ||
      !Number.isInteger(row.action) || row.action < 0 || row.action >= actionCount ||
      !Number.isSafeInteger(row.episode) || row.episode < 0 || !seeds.includes(row.seed) ||
      typeof row.done !== 'boolean' || !Number.isFinite(row.reward) || !Array.isArray(row.outcome) ||
      row.outcome.length !== heads || row.outcome.slice(0, 2).some(x => x !== 0 && x !== 1) ||
      row.outcome.slice(2, 5).some(x => typeof x !== 'number' || !Number.isFinite(x)) ||
      (row.outcome[5] !== null && !Number.isFinite(row.outcome[5])))
    throw Error('Invalid affordance transition');
}

/** Progress in the actor's cue frame, including the value of reducing heading error. */
export function observedOutcome(cue: LocalGoal, motion: { accepted: boolean; blocked: boolean; moved: number; heading: number; energy: number }): Outcome {
  const progress = cue.status === 'UNKNOWN_GOAL' ? null : cue.confidence *
    (motion.moved * Math.cos(cue.bearing - motion.heading) +
      0.04 * (Math.abs(cue.bearing) - Math.abs(radians(cue.bearing - motion.heading))));
  return [Number(motion.accepted), Number(motion.blocked), motion.moved, motion.heading, motion.energy, progress];
}

function forward(model: Affordance, x: readonly number[], action: number) {
  const input = featureCount(model.schema) + actionCount;
  if (x.length !== featureCount(model.schema) || !Number.isInteger(action) || action < 0 || action >= actionCount)
    throw Error('Affordance input contract');
  const features = [...x, ...Array.from({ length: actionCount }, (_, i) => Number(i === action))];
  const w = model.width;
  const hidden = Array.from({ length: w }, (_, i) => {
    const offset = i * (input + 1);
    return Math.max(0, features.reduce((sum, val, j) => sum + val * model.weights[offset + j], model.weights[offset + input]));
  });
  const outputs = Array.from({ length: heads }, (_, i) => {
    const offset = (input + 1) * w + i * (w + 1);
    return hidden.reduce((sum, val, j) => sum + val * model.weights[offset + j], model.weights[offset + w]);
  });
  return { features, hidden, outputs };
}

export function predictOutcome(model: Affordance, x: readonly number[], action: number): Prediction {
  const { outputs } = forward(model, x, action);
  return [sigmoid(outputs[0]), sigmoid(outputs[1]), Math.max(0, outputs[2] * scales[2]),
    radians(outputs[3]), outputs[4] * scales[4], outputs[5] * scales[5]];
}

export function lossHead(i: number, logit: number, target: number): [number, number] {
  if (i < 2) return [Math.max(0, logit) - target * logit + Math.log1p(Math.exp(-Math.abs(logit))), sigmoid(logit) - target];
  const error = logit - target / scales[i];
  if (i === 3) return [1 - Math.cos(error), Math.sin(error)];
  return [Math.abs(error) <= 1 ? error ** 2 / 2 : Math.abs(error) - 0.5, Math.max(-1, Math.min(1, error))];
}

export function trainAffordance(model: Affordance, batch: readonly TransitionLabel[], headWeights: readonly number[]) {
  if (!batch.length || headWeights.length !== heads || !headWeights.every(weight => Number.isFinite(weight) && weight >= 0))
    throw Error('Invalid affordance training configuration');
  const input = featureCount(model.schema) + actionCount;
  const gradient = model.weights.map(() => 0);
  const losses = Array<number>(heads).fill(0);
  const counts = Array<number>(heads).fill(0);
  for (const row of batch) for (let i = 0; i < heads; i++) counts[i] += Number(row.outcome[i] !== null);
  const w = model.width;
  for (const row of batch) {
    const { features, hidden, outputs } = forward(model, row.x, row.action);
    const hiddenGradient = Array<number>(w).fill(0);
    for (const [i, target] of row.outcome.entries()) {
      if (target === null) continue;
      const [loss, derivative] = lossHead(i, outputs[i], target);
      losses[i] += loss;
      const delta = derivative * headWeights[i] / counts[i];
      const offset = (input + 1) * w + i * (w + 1);
      gradient[offset + w] += delta;
      for (let j = 0; j < w; j++) {
        gradient[offset + j] += delta * hidden[j];
        hiddenGradient[j] += delta * model.weights[offset + j];
      }
    }
    for (let j = 0; j < w; j++) {
      if (hidden[j] === 0) continue;
      const offset = j * (input + 1);
      gradient[offset + input] += hiddenGradient[j];
      features.forEach((value, k) => { gradient[offset + k] += hiddenGradient[j] * value; });
    }
  }
  const norm = Math.hypot(...gradient);
  if (!Number.isFinite(norm) || !losses.every(Number.isFinite)) throw Error('Non-finite affordance update');
  const scale = Math.min(1, 2 / Math.max(norm, 1e-12));
  gradient.forEach((value, i) => {
    model.velocity[i] = 0.8 * model.velocity[i] + value * scale;
    model.weights[i] -= 0.025 * model.velocity[i];
  });
  model.steps++;
  return losses.map((value, i) => counts[i] ? value / counts[i] : null);
}

export type FeatureMode = 'none' | 'acceptance' | 'displacement' | 'combined';
export function predictiveFeatures(model: Affordance, x: readonly number[], mode: FeatureMode) {
  if (mode === 'none') return [...x];
  return [...x, ...Array.from({ length: actionCount }, (_, action) => {
    const p = predictOutcome(model, x, action);
    if (mode === 'acceptance') return [p[0]];
    if (mode === 'displacement') return [p[2] / scales[2]];
    return p.map((value, head) => value / scales[head]);
  }).flat()];
}

export function assessAffordance(model: Affordance, labels: readonly TransitionLabel[]) {
  const binary = [0, 1].map(() => ({ correct: 0, tp: 0, fp: 0, fn: 0, brier: 0,
    bins: Array.from({ length: 5 }, () => ({ count: 0, predicted: 0, observed: 0 })) }));
  const errors = Array<number>(heads).fill(0), counts = Array<number>(heads).fill(0);
  let inferenceMs = 0;
  for (const row of labels) {
    const start = performance.now();
    const p = predictOutcome(model, row.x, row.action);
    inferenceMs += performance.now() - start;
    row.outcome.forEach((y, i) => {
      if (y === null) return;
      counts[i]++;
      if (i >= 2) {
        errors[i] += Math.abs(i === 3 ? radians(p[i] - y) : p[i] - y);
        return;
      }
      const b = binary[i];
      const predicted = Number(p[i] >= 0.5);
      b.correct += Number(predicted === y);
      b.tp += Number(predicted === 1 && y === 1);
      b.fp += Number(predicted === 1 && y === 0);
      b.fn += Number(predicted === 0 && y === 1);
      b.brier += (p[i] - y) ** 2;
      const bin = b.bins[Math.min(4, Math.floor(5 * p[i]))];
      bin.count++; bin.predicted += p[i]; bin.observed += y;
    });
  }
  return { samples: labels.length, counts, inferenceMs,
    binary: binary.map((b, i) => ({
      accuracy: counts[i] ? b.correct / counts[i] : null, positives: b.tp + b.fn,
      precision: b.tp + b.fp ? b.tp / (b.tp + b.fp) : null,
      recall: b.tp + b.fn ? b.tp / (b.tp + b.fn) : null,
      brier: counts[i] ? b.brier / counts[i] : null,
      bins: b.bins.map(bin => ({ count: bin.count, predicted: bin.count ? bin.predicted / bin.count : null,
        observed: bin.count ? bin.observed / bin.count : null })),
    })),
    mae: errors.slice(2).map((value, i) => counts[i + 2] ? value / counts[i + 2] : null),
  };
}
