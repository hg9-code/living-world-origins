const actions = 5;
export type Transition = { x: number[]; action: number; reward: number; next: number[]; done: boolean;
  policy: string; seed: number; episode: number; feedback?: { moved: number; blocked: boolean; visible: boolean; remembered: boolean; entropy: number } };
type Replay = { entries: Transition[]; cursor: number; capacity: number };
export type DQN = { input: number; width: number; online: number[]; target: number[];
  velocity: number[]; steps: number; replay: Replay };

export function createDQN(input: number, width: number, capacity: number, rng: () => number): DQN {
  if (![input, width, capacity].every(n => Number.isSafeInteger(n) && n > 0) || width > 128 || capacity > 10000)
    throw Error('Invalid DQN dimensions');
  const count = (input + 1) * width + (width + 1) * actions;
  const online = Array.from({ length: count }, () => (rng() - 0.5) * 0.15);
  return { input, width, online, target: online.slice(), velocity: online.map(() => 0), steps: 0,
    replay: { entries: [], cursor: 0, capacity } };
}

export function remember(replay: Replay, row: Transition) {
  replay.entries[replay.cursor] = row;
  replay.cursor = (replay.cursor + 1) % replay.capacity;
}

export function sampleReplay(replay: Replay, count: number, rng: () => number) {
  return Array.from({ length: Math.min(count, replay.entries.length) },
    () => replay.entries[Math.floor(rng() * replay.entries.length)]);
}

export function argmax(values: readonly number[]) {
  return values.reduce((best, x, i) => x > values[best] ? i : best, 0);
}

function forward(dqn: DQN, weights: number[], x: readonly number[]) {
  const { input, width } = dqn;
  if (x.length !== input) throw Error('Invalid DQN observation width');
  const hidden = Array.from({ length: width }, (_, i) => {
    const start = i * (input + 1);
    return Math.max(0, x.reduce((sum, n, j) => sum + n * weights[start + j], weights[start + input]));
  });
  const split = (input + 1) * width;
  const q = Array.from({ length: actions }, (_, i) => {
    const start = split + i * (width + 1);
    return hidden.reduce((sum, n, j) => sum + n * weights[start + j], weights[start + width]);
  });
  return { q, hidden };
}

export function actionValues(dqn: DQN, x: readonly number[]) {
  return forward(dqn, dqn.online, x).q;
}

export function networkDiagnostics(dqn: DQN, x: readonly number[]) {
  const online = forward(dqn, dqn.online, x);
  return { values: online.q, target: forward(dqn, dqn.target, x).q,
    active: online.hidden.filter(value => value > 0).length, peakActivation: Math.max(...online.hidden) };
}

export type BatchDiagnostics = { meanAbsTD: number; gradientNorm: number; clip: number; synchronized: boolean };

export function doubleTarget(reward: number, done: boolean, gamma: number, online: number[], target: number[]) {
  return reward + (done ? 0 : gamma * target[argmax(online)]);
}

export function trainBatch(dqn: DQN, batch: readonly Transition[], gamma = 0.94, options?: {
  weights?: readonly number[]; targetInterval?: number; record?: (diagnostics: BatchDiagnostics) => void;
}) {
  if (!batch.length) throw Error('Empty DQN batch');
  const gradient = dqn.online.map(() => 0);
  let loss = 0, absTD = 0;
  for (const [index, row] of batch.entries()) {
    const { q, hidden } = forward(dqn, dqn.online, row.x);
    const target = doubleTarget(row.reward, row.done, gamma, actionValues(dqn, row.next),
      forward(dqn, dqn.target, row.next).q);
    const error = q[row.action] - target;
    const weight = options?.weights?.[index] ?? 1;
    const clipped = Math.max(-1, Math.min(1, error)) * weight;
    absTD += Math.abs(error);
    loss += weight * (Math.abs(error) <= 1 ? error * error / 2 : Math.abs(error) - 0.5);
    accumulateGradient(dqn, row.x, hidden, row.action, clipped, gradient);
  }
  const magnitude = Math.hypot(...gradient);
  const gradientNorm = magnitude / batch.length;
  if (!Number.isFinite(gradientNorm) || !Number.isFinite(loss)) throw Error('Non-finite DDQN update');
  const scale = 1 / Math.max(batch.length, magnitude / 2);
  applyGradient(dqn, gradient, scale, 0.004);
  const synchronized = ++dqn.steps % (options?.targetInterval ?? 64) === 0;
  if (synchronized) dqn.target = dqn.online.slice();
  options?.record?.({ meanAbsTD: absTD / batch.length, gradientNorm, clip: scale * batch.length, synchronized });
  return loss / batch.length;
}

function accumulateGradient(dqn: DQN, x: readonly number[], hidden: number[], action: number, error: number, gradient: number[]) {
  const out = (dqn.input + 1) * dqn.width + action * (dqn.width + 1);
  gradient[out + dqn.width] += error;
  hidden.forEach((h, i) => {
    gradient[out + i] += error * h;
    if (h <= 0) return;
    const delta = error * dqn.online[out + i];
    const start = i * (dqn.input + 1);
    gradient[start + dqn.input] += delta;
    x.forEach((value, j) => { gradient[start + j] += delta * value; });
  });
}

function applyGradient(dqn: DQN, gradient: number[], scale: number, rate: number) {
  gradient.forEach((g, i) => {
    dqn.velocity[i] = 0.8 * dqn.velocity[i] + g * scale;
    dqn.online[i] -= rate * dqn.velocity[i];
  });
}

/** Supervised cross-entropy using the same dense network and clipped momentum optimizer as DDQN. */
export function trainClassification(dqn: DQN, rows: readonly { x: readonly number[]; action: number; weight: number }[], rate: number) {
  if (!rows.length || !Number.isFinite(rate) || rate <= 0 || rate > 1) throw Error('Invalid cloning batch');
  let loss = 0;
  const gradient = dqn.online.map(() => 0);
  for (const { x, action, weight } of rows) {
    if (!Number.isInteger(action) || action < 0 || action >= actions || !Number.isFinite(weight) || weight <= 0)
      throw Error('Invalid cloning label');
    const { q, hidden } = forward(dqn, dqn.online, x);
    const max = Math.max(...q);
    const masses = q.map(v => Math.exp(v - max)), sum = masses.reduce((a,b) => a+b, 0);
    loss += weight * (max - q[action] + Math.log(sum));
    for (let i = 0; i < actions; i++)
      accumulateGradient(dqn, x, hidden, i, weight * (masses[i] / sum - Number(i === action)), gradient);
  }
  const norm = Math.hypot(...gradient);
  if (!Number.isFinite(norm) || !Number.isFinite(loss)) throw Error('Non-finite cloning update');
  applyGradient(dqn, gradient, 1 / Math.max(rows.length, norm / 2), rate);
  dqn.steps++;
  return loss / rows.length;
}

export function validateDQN(dqn: DQN, input: number, width: number, capacity: number, allowedSeeds: readonly number[], policy = 'h1r10-v1') {
  const expected = (input + 1) * width + (width + 1) * actions;
  const vector = (row: number[], length: number) => Array.isArray(row) && row.length === length && row.every(Number.isFinite);
  if (dqn.input !== input || dqn.width !== width || !Number.isSafeInteger(dqn.steps) || dqn.steps < 0 ||
    ![dqn.online, dqn.target, dqn.velocity].every(row => vector(row, expected)) ||
    dqn.replay.capacity !== capacity || !Number.isInteger(dqn.replay.cursor) ||
    dqn.replay.cursor < 0 || dqn.replay.cursor >= capacity || dqn.replay.entries.length > capacity ||
    (dqn.replay.entries.length < capacity && dqn.replay.cursor !== dqn.replay.entries.length) ||
    !dqn.replay.entries.every(row => vector(row.x, input) && vector(row.next, input) &&
      Number.isInteger(row.action) && row.action >= 0 && row.action < actions && Number.isFinite(row.reward) &&
      typeof row.done === 'boolean' && row.policy === policy && Number.isSafeInteger(row.episode) &&
      row.episode >= 0 && allowedSeeds.includes(row.seed))) throw Error('Invalid DDQN checkpoint');
}
