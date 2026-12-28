import { actionEntropy, alignmentReward, balancedReplay, normalizeRecoveryReward, type RecoveryVariant } from './action-recovery';
import { observedOutcome, type TransitionLabel } from './affordance-model';
import type { LocalGoal } from './goal-memory';
import { beliefEntropy, estimateHMM, filterBelief, newHMM, uniformBelief, validateHMM } from './navigation-hmm';
import { actionValues, argmax, createDQN, networkDiagnostics, remember, sampleReplay, trainBatch, validateDQN, type BatchDiagnostics, type Transition } from './double-dqn';

const inputSize = 26;
const capacity = 384;
const actions = 5;
export const beliefArms = ['hmm-tabular', 'ddqn-local', 'hmm-ddqn', 'hmm-ddqn-no-memory'] as const;
type Arm = typeof beliefArms[number];
type Observation = { cue: LocalGoal; blocked: readonly boolean[]; energy: number; slope: number; failed: boolean; revisited: boolean };
type Outcome = { blocked: boolean; movedMetres: number; headingDelta: number };
type ArmModel = ReturnType<typeof newArm>;

export function newArm(width: number, rng: () => number, neutralBiases = false, features = inputSize) {
  const network = createDQN(features, width, capacity, rng);
  if (neutralBiases) {
    for (let action = 0; action < actions; action++)
      network.online[(features + 1) * width + action * (width + 1) + width] = 0;
    network.target = network.online.slice();
  }
  return { network, hmm: newHMM(),
    table: {} as Record<string, number[]> };
}

export function validateArm(model: ArmModel, width: number, seeds: number[], policy = 'h1r10-v1', features = inputSize) {
  validateHMM(model.hmm);
  validateDQN(model.network, features, width, capacity, seeds, policy);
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
  train: boolean; rng: () => number; episode: number; seed: number; epsilon: number; variant?: RecoveryVariant; diagnostics?: boolean;
  predictive?: (x: number[]) => number[];
  score?: (x: number[], cue: LocalGoal) => number[];
  collect?: boolean;
  policyVersion?: string;
  freezeHMM?: boolean;
}) {
  const { train, rng, episode, seed, epsilon } = config;
  const { variant, diagnostics } = config;
  const useHMM = arm !== 'ddqn-local' && !variant?.noHMM;
  const useMemory = arm !== 'hmm-ddqn-no-memory';
  const tabular = arm === 'hmm-tabular';
  const estimator = train && useHMM && !config.freezeHMM ? estimateHMM(model.hmm) : null;
  let posterior = uniformBelief();
  let lastAction: number | null = null;
  let repeatTurns = 0, affordanceMs = 0;
  const labels: TransitionLabel[] = [];
  let committed: { x: number[]; action: number; reward: number; outcome: TransitionLabel['outcome'] } | undefined;
  let raw: number[];
  const counts = [0, 0, 0, 0, 0];
  const updates: (BatchDiagnostics & { step: number; loss: number; probabilityMin: number; probabilityMax: number })[] = [];
  let lastBlocked = false, displacement = 0, previous: { x: number[]; key: string; action: number; reward: number; feedback?: Transition['feedback'] } | undefined;
  let filterMs = 0, inferenceMs = 0, trainingMs = 0, sampleMs = 0, tdLoss = 0, batches = 0, tabularUpdates = 0;
  let brier = 0, entropy = 0, observations = 0, idle = 0, rewardedArrival = false;
  let current: { x: number[]; key: string; action: number };
  let lastObservation: Observation;
  const trace: { action: number; visible: boolean; remembered: boolean; belief: number[];
    diagnostic?: { values: number[]; target: number[]; active: number; peakActivation: number; greedy: number;
      explored: boolean; probability: number; margin: number; beliefDelta: number; reward?: Record<string, number>;
      moved?: number; turn?: number; blocked?: boolean; bearing?: number; goalConfidence?: number } }[] = [];
  const tableRow = (key: string) => model.table[key] ?? [0, 0, 0, 0, 0];
  function update(next: number[], key: string, done: boolean) {
    if (!train || !previous) return;
    if (tabular) {
      const row = model.table[previous.key] ??= [0, 0, 0, 0, 0];
      row[previous.action] += 0.2 * (previous.reward + (done ? 0 : 0.94 * Math.max(...tableRow(key))) - row[previous.action]);
      tabularUpdates++;
    } else {
      remember(model.network.replay, { ...previous, next, done, policy: config.policyVersion ?? (variant ? 'h1r11-v1' : 'h1r10-v1'), episode, seed });
      if (model.network.replay.entries.length >= 16) {
        const start = performance.now();
        const stratified = variant?.balanced ? balancedReplay(model.network.replay.entries, 16, rng) : null;
        const batch = stratified ? stratified.map(sample => sample.row) : sampleReplay(model.network.replay, 16, rng);
        const sampled = performance.now();
        let measured: BatchDiagnostics | undefined;
        const loss = trainBatch(model.network, batch, 0.94, {
          weights: stratified?.map(sample => sample.weight),
          targetInterval: variant?.slowTarget ? 128 : 64,
          record: diagnostics ? report => { measured = report; } : undefined,
        });
        tdLoss += loss;
        if (measured) {
          const probabilities = stratified?.map(sample => sample.probability) ?? [1 / model.network.replay.entries.length];
          updates.push({ ...measured, step: model.network.steps, loss,
            probabilityMin: Math.min(...probabilities), probabilityMax: Math.max(...probabilities) });
        }
        sampleMs += sampled - start;
        trainingMs += performance.now() - sampled;
        batches++;
      }
    }
  }
  function features(x: number[]) {
    if (!config.predictive) return x;
    const start = performance.now();
    const enriched = config.predictive(x);
    affordanceMs += performance.now() - start;
    return enriched;
  }
  function emitLabel(next: number[], done: boolean) {
    if (!committed) return;
    labels.push({ ...committed, next, done, seed, episode });
    committed = undefined;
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
      const prior = posterior;
      const { x: local, visible, remembered } = observe(o);
      emitLabel(local, false);
      raw = local;
      const x = features(local);
      const key = [argmax(posterior), visible, remembered, Math.round(x[2]), ...o.blocked, o.energy < 0.2].join('/');
      update(x, key, false);
      const inferStart = performance.now();
      const scores = config.score ? config.score(local, o.cue) : tabular ? tableRow(key) : actionValues(model.network, x);
      const greedy = argmax(scores);
      const explored = train && rng() < epsilon;
      const action = config.collect ? (rng() < 0.35 ? 0 : Math.floor(rng() * actions)) :
        explored ? Math.floor(rng() * actions) : greedy;
      counts[action]++;
      inferenceMs += performance.now() - inferStart;
      current = { x, key, action };
      const neural = diagnostics ? networkDiagnostics(model.network, x) : null;
      if (neural && ![...neural.values, ...neural.target].every(Number.isFinite)) throw Error('Non-finite policy output');
      trace.push({ action, visible, remembered, belief: useHMM ? posterior : [], ...(neural ? {
        diagnostic: { ...neural, greedy, explored, probability: train ? epsilon / actions + Number(action === greedy) * (1 - epsilon) : 1,
          margin: scores[greedy] - Math.max(...scores.filter((_, i) => i !== greedy)),
          beliefDelta: posterior.reduce((sum, p, i) => sum + Math.abs(p - prior[i]), 0),
          ...(o.cue.status === 'UNKNOWN_GOAL' ? {} : { bearing: o.cue.bearing, goalConfidence: o.cue.confidence }) },
      } : {}) });
      return action;
    },
    record(o: Observation, result: { blocked: boolean; diagnostic: Outcome }, original: number, parts: Record<string, number>, verified?: { accepted: boolean; energy: number }) {
      const motion = result.diagnostic;
      const near = o.cue.status === 'VISIBLE_GOAL' && o.cue.metres <= 0.15;
      const isIdle = current.action === 3 || current.action === 4;
      idle += Number(isIdle);
      const waste = isIdle && !near && o.energy >= 0.2 ? -0.22 : 0;
      const stop = current.action === 3 && near && !result.blocked && !rewardedArrival ? 1 : 0;
      rewardedArrival ||= stop > 0;
      repeatTurns = motion.headingDelta === 0 ? 0 : current.action === lastAction ? repeatTurns + 1 : 1;
      const alignment = train && variant?.aligned ? alignmentReward(o.cue, motion.headingDelta, motion.movedMetres, repeatTurns) : 0;
      const reward = original + waste + stop + alignment;
      const components = { ...parts, idle: waste, stop, ...(alignment ? { alignment } : {}) };
      const diagnostic = trace.at(-1)?.diagnostic;
      if (diagnostic) Object.assign(diagnostic, { reward: components, moved: motion.movedMetres, turn: motion.headingDelta, blocked: result.blocked });
      lastAction = current.action;
      lastBlocked = result.blocked;
      displacement = motion.movedMetres;
      if (config.collect) {
        if (!verified) throw Error('Missing committed affordance label');
        committed = { x: raw.slice(), action: current.action, reward, outcome: observedOutcome(o.cue,
          { ...verified, blocked: result.blocked, moved: motion.movedMetres, heading: motion.headingDelta }) };
      }
      previous = { ...current, reward: variant?.normalized ? normalizeRecoveryReward(reward) : reward,
        ...(variant ? { feedback: { moved: motion.movedMetres, blocked: result.blocked,
          visible: o.cue.status === 'VISIBLE_GOAL', remembered: o.cue.status === 'REMEMBERED_GOAL', entropy: beliefEntropy(posterior) } } : {}) };
      return { reward, parts: components };
    },
    finish(cue: LocalGoal) {
      const { x } = observe({ ...lastObservation, cue });
      emitLabel(x, true);
      update(features(x), '', true);
      if (estimator) model.hmm = estimator.finish();
    },
    metrics: () => ({ filterMs, inferenceMs, trainingMs, sampleMs, ...(config.predictive ? { affordanceMs } : {}), ...(config.collect ? { labels } : {}), observations, entropy, brier, idle, tabularUpdates,
      batches, ...(diagnostics ? { counts, actionEntropy: actionEntropy(counts), updates, weightNorm: Math.hypot(...model.network.online) } : {}), tdLoss: batches ? tdLoss / batches : null, hmmUpdates: estimator?.updates() ?? 0, trace }),
  };
}
