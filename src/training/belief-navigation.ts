import type { LocalGoal } from './goal-memory';
import { beliefEntropy, estimateHMM, filterBelief, newHMM, uniformBelief, validateHMM } from './navigation-hmm';
import { actionValues, argmax, createDQN, remember, sampleReplay, trainBatch, validateDQN } from './double-dqn';

const inputSize = 26;
const capacity = 384;
const actions = 5;
export const beliefArms = ['hmm-tabular', 'ddqn-local', 'hmm-ddqn', 'hmm-ddqn-no-memory'] as const;
type Arm = typeof beliefArms[number];
type Observation = { cue: LocalGoal; blocked: readonly boolean[]; energy: number; slope: number; failed: boolean; revisited: boolean };
type Outcome = { blocked: boolean; movedMetres: number; headingDelta: number };
type ArmModel = ReturnType<typeof newArm>;

export function newArm(width: number, rng: () => number) {
  return { network: createDQN(inputSize, width, capacity, rng), hmm: newHMM(),
    table: {} as Record<string, number[]> };
}

export function validateArm(model: ArmModel, width: number, seeds: number[]) {
  validateHMM(model.hmm);
  validateDQN(model.network, inputSize, width, capacity, seeds);
  if (!Object.values(model.table).every(row => Array.isArray(row) && row.length === actions && row.every(Number.isFinite)))
    throw Error('Invalid tabular checkpoint');
}

export function encodeObservation(o: Observation, useMemory: boolean, lastBlocked: boolean, displacement: number,
  action: number | null, posterior: readonly number[], useHMM: boolean) {
  const cue = !useMemory && o.cue.status === 'REMEMBERED_GOAL' ? { status: 'UNKNOWN_GOAL' } as const : o.cue;
  const known = cue.status !== 'UNKNOWN_GOAL';
  const confidence = known ? cue.confidence : 0;
  return [
    Number(cue.status === 'VISIBLE_GOAL'), Number(cue.status === 'REMEMBERED_GOAL'),
    known ? Math.sin(cue.bearing) : 0, known ? Math.cos(cue.bearing) : 0, known ? Math.min(1, cue.metres / 4) : 0,
    confidence, known ? Math.max(0, 1 - cue.age / 16) : 0,
    ...o.blocked.slice(0, 3).map(Number), o.energy, Math.max(-1, Math.min(1, o.slope)),
    Number(useMemory && o.failed), Number(useMemory && o.revisited), Number(lastBlocked),
    Math.min(1, displacement * 10), ...Array.from({ length: actions }, (_, i) => Number(i === action)),
    ...(useHMM ? [...posterior, beliefEntropy(posterior)] : [0, 0, 0, 0, 0]),
  ];
}

export function beliefNavigator(arm: Arm, model: ArmModel, config: {
  train: boolean; rng: () => number; episode: number; seed: number; epsilon: number;
}) {
  const { train, rng, episode, seed, epsilon } = config;
  const useHMM = arm !== 'ddqn-local';
  const useMemory = arm !== 'hmm-ddqn-no-memory';
  const tabular = arm === 'hmm-tabular';
  const estimator = train && useHMM ? estimateHMM(model.hmm) : null;
  let posterior = uniformBelief();
  let lastAction: number | null = null;
  let lastBlocked = false, displacement = 0, previous: { x: number[]; key: string; action: number; reward: number } | undefined;
  let filterMs = 0, inferenceMs = 0, trainingMs = 0, sampleMs = 0, tdLoss = 0, batches = 0, tabularUpdates = 0;
  let brier = 0, entropy = 0, observations = 0, idle = 0, rewardedArrival = false;
  let current: { x: number[]; key: string; action: number };
  let lastObservation: Observation;
  const trace: { action: number; visible: boolean; remembered: boolean; belief: number[] }[] = [];
  const tableRow = (key: string) => model.table[key] ?? [0, 0, 0, 0, 0];
  function update(next: number[], key: string, done: boolean) {
    if (!train || !previous) return;
    if (tabular) {
      const row = model.table[previous.key] ??= [0, 0, 0, 0, 0];
      row[previous.action] += 0.2 * (previous.reward + (done ? 0 : 0.94 * Math.max(...tableRow(key))) - row[previous.action]);
      tabularUpdates++;
    } else {
      remember(model.network.replay, { ...previous, next, done, policy: 'h1r10-v1', episode, seed });
      if (model.network.replay.entries.length >= 16) {
        const start = performance.now();
        const batch = sampleReplay(model.network.replay, 16, rng);
        const sampled = performance.now();
        tdLoss += trainBatch(model.network, batch);
        sampleMs += sampled - start;
        trainingMs += performance.now() - sampled;
        batches++;
      }
    }
  }
  function observe(o: Observation) {
      const started = performance.now();
      const visible = o.cue.status === 'VISIBLE_GOAL';
      const remembered = useMemory && o.cue.status === 'REMEMBERED_GOAL';
      if (useHMM) {
        const evidence = { symbol: visible ? 0 : lastBlocked || o.blocked[1] ? 2 : remembered ? 1 : 3,
          confidence: remembered && o.cue.status !== 'UNKNOWN_GOAL' ? o.cue.confidence : 1 };
        const result = filterBelief(model.hmm, posterior, lastAction, evidence);
        estimator?.record(lastAction, evidence, result);
        posterior = result.posterior;
        entropy += beliefEntropy(posterior);
        brier += (posterior[0] - Number(visible)) ** 2;
        observations++;
        filterMs += performance.now() - started;
      }
      const x = encodeObservation(o, useMemory, lastBlocked, displacement, lastAction, posterior, useHMM);
      return { x, visible, remembered };
  }
  return {
    pick(o: Observation) {
      lastObservation = o;
      const { x, visible, remembered } = observe(o);
      const key = [argmax(posterior), visible, remembered, Math.round(x[2]), ...o.blocked, o.energy < 0.2].join('/');
      update(x, key, false);
      const inferStart = performance.now();
      const scores = tabular ? tableRow(key) : actionValues(model.network, x);
      const action = train && rng() < epsilon ? Math.floor(rng() * actions) : argmax(scores);
      inferenceMs += performance.now() - inferStart;
      current = { x, key, action };
      trace.push({ action, visible, remembered, belief: useHMM ? posterior : [] });
      return action;
    },
    record(o: Observation, result: { blocked: boolean; diagnostic: Outcome }, original: number, parts: Record<string, number>) {
      const motion = result.diagnostic;
      const near = o.cue.status === 'VISIBLE_GOAL' && o.cue.metres <= 0.15;
      const isIdle = current.action === 3 || current.action === 4;
      idle += Number(isIdle);
      const waste = isIdle && !near && o.energy >= 0.2 ? -0.22 : 0;
      const stop = current.action === 3 && near && !result.blocked && !rewardedArrival ? 1 : 0;
      rewardedArrival ||= stop > 0;
      const reward = original + waste + stop;
      lastAction = current.action;
      lastBlocked = result.blocked;
      displacement = motion.movedMetres;
      previous = { ...current, reward };
      return { reward, parts: { ...parts, idle: waste, stop } };
    },
    finish(cue: LocalGoal) {
      const { x } = observe({ ...lastObservation, cue });
      update(x, '', true);
      if (estimator) model.hmm = estimator.finish();
    },
    metrics: () => ({ filterMs, inferenceMs, trainingMs, sampleMs, observations, entropy, brier, idle, tabularUpdates,
      batches, tdLoss: batches ? tdLoss / batches : null, hmmUpdates: estimator?.updates() ?? 0, trace }),
  };
}
