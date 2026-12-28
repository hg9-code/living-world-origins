export const beliefSchema = 'action-navigation-belief-1';
export const hiddenStates = ['tracking', 'occluded', 'obstructed', 'searching'] as const;
const size = hiddenStates.length;
const actionCount = 5;
export type HMM = { version: typeof beliefSchema; transitions: number[][][]; emissions: number[][] };

function normalized(row: number[]): number[] {
  const sum = row.reduce((a, b) => a + b, 0);
  if (!row.every(p => Number.isFinite(p) && p >= 0) || !(sum > 0) || !Number.isFinite(sum))
    throw Error('Invalid belief probabilities');
  return row.map(p => p / sum);
}

export function newHMM(): HMM {
  const initial = [[8, 3, 2, 1], [3, 8, 2, 3], [2, 3, 8, 2], [2, 2, 2, 8]];
  return {
    version: beliefSchema,
    transitions: Array.from({ length: actionCount }, (_, action) => initial.map((row, from) =>
      normalized(row.map((n, to) => n + (action === 0 && to === 2 ? 2 :
        (action === 1 || action === 2) && from !== 0 && to === 0 ? 3 : 0))))),
    emissions: [[17, 2, 1, 1], [2, 16, 2, 2], [2, 2, 17, 2], [1, 2, 2, 16]].map(normalized),
  };
}

export function validateHMM(model: HMM) {
  const valid = (row: number[]) => Array.isArray(row) && row.length === size &&
    row.every(p => Number.isFinite(p) && p > 0 && p <= 1) &&
    Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-8;
  if (model.version !== beliefSchema || !Array.isArray(model.transitions) || model.transitions.length !== actionCount ||
    !model.transitions.every(matrix => Array.isArray(matrix) && matrix.length === size && matrix.every(valid)) ||
    !Array.isArray(model.emissions) || model.emissions.length !== size || !model.emissions.every(valid))
    throw Error('Invalid HMM parameters');
}

export type Evidence = { symbol: number; confidence: number } | null;
export const uniformBelief = () => Array<number>(size).fill(1 / size);

export function filterBelief(model: HMM, prior: readonly number[], action: number | null, evidence: Evidence) {
  if (prior.length !== size || (action !== null && !model.transitions[action])) throw Error('Invalid belief input');
  if (evidence && (!Number.isInteger(evidence.symbol) || evidence.symbol < 0 || evidence.symbol >= size ||
    !Number.isFinite(evidence.confidence) || evidence.confidence < 0 || evidence.confidence > 1))
    throw Error('Invalid HMM evidence');
  const b = normalized([...prior]);
  const likelihood = model.emissions.map(row => evidence ? 1 - evidence.confidence +
    evidence.confidence * row[evidence.symbol] : 1);
  const joint = b.map((p, from) => b.map((_, to) =>
    p * (action === null ? Number(from === to) : model.transitions[action][from][to]) * likelihood[to]));
  const posterior = normalized(b.map((_, to) => joint.reduce((sum, row) => sum + row[to], 0)));
  return { posterior, joint };
}

/** Filtered expected counts with an episode-frozen model and a positive Dirichlet prior. */
export function estimateHMM(model: HMM) {
  const transitions = model.transitions.map(matrix => matrix.map(row => row.map(p => 12 * p + 0.25)));
  const emissions = model.emissions.map(row => row.map(p => 12 * p + 0.25));
  let updates = 0;
  return {
    record(action: number | null, evidence: Evidence, result: ReturnType<typeof filterBelief>) {
      if (action !== null) {
        const weights = normalized(result.joint.flat());
        for (let i = 0; i < size; i++) for (let j = 0; j < size; j++)
          transitions[action][i][j] += weights[i * size + j];
      }
      if (evidence) for (let i = 0; i < size; i++)
        emissions[i][evidence.symbol] += evidence.confidence * result.posterior[i];
      if (action !== null || evidence) updates++;
    },
    finish(): HMM {
      return { version: beliefSchema, transitions: transitions.map(matrix => matrix.map(normalized)),
        emissions: emissions.map(normalized) };
    },
    updates: () => updates,
  };
}

export function beliefEntropy(posterior: readonly number[]) {
  return -posterior.reduce((sum, p) => sum + (p > 0 ? p * Math.log(p) : 0), 0) / Math.log(size);
}
