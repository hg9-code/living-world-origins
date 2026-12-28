import assert from 'node:assert/strict';
import { join } from 'node:path';

export const predictiveArms = { 'pure-ddqn': 'none', acceptance: 'acceptance',
  displacement: 'displacement', predictive: 'combined', 'predictive-no-hmm': 'combined' };
export const predictiveBaselines = ['h1r8', 'r10-local', 'r11-hmm', 'affordance-only'];
export const featureWidth = mode => 26 + ({ none: 0, acceptance: 5, displacement: 5, combined: 30 })[mode];

const successAt = (row, stage) => stage === 'R1' ? row.success && row.recovery.stoppedAt !== null :
  stage === 'R2' ? row.recovery?.arrivedAfterReacquisition === true : row.success;
const profile = (start, cpu) => ({ wallMs: performance.now() - start, cpu: process.cpuUsage(cpu), peakRssKiB: process.resourceUsage().maxRSS });

export async function affordanceStudy({ mode, directory, meta, episodes, interval, trial, retention, state, persist, save, read, digest, random, api }) {
  const start = performance.now(), cpu = process.cpuUsage();
  if (mode === 'collect') {
    const splits = {};
    for (const [name, seeds] of Object.entries({ train: meta.trainSeeds, holdout: meta.evalSeeds })) {
      const labels = [], episodes = [];
      for (const seed of seeds) for (const [i, [stage, kind]] of [['R1','O3-A'], ['G6','O3-A'], ['G6','O3-C']].entries()) {
        const row = await trial(seed, kind, seed % 6, 'collector', i, stage, false);
        labels.push(...(row.belief?.labels ?? []));
        episodes.push({ seed, stage, kind, rejection: row.rejection, ticks: row.ticks });
        console.log(name, seed, stage, kind, row.ticks ?? row.rejection);
      }
      assert.ok(labels.length && labels.length <= 2400, 'Collection limit');
      splits[name] = { labels, episodes };
    }
    const data = { schema: api.affordanceSchema, ticks: meta.ticks, splits, profile: profile(start, cpu) };
    save('transitions.json', { data, sha256: digest(data) });
    return;
  }
  if (mode === 'fit') {
    const source = read(join(directory, 'transitions.json'));
    assert.equal(digest(source.data), source.sha256, 'Transition checksum');
    assert.equal(source.data.schema, api.affordanceSchema);
    assert.equal(source.data.ticks, meta.ticks);
    const { train, holdout } = source.data.splits;
    for (const [split, seeds] of [[train, meta.trainSeeds], [holdout, meta.evalSeeds]]) {
      assert.ok(split.labels.length && split.labels.length <= 2400);
      split.labels.forEach(row => api.validateLabel(row, seeds));
    }
    state.predictor ??= { source: source.sha256, model: api.newAffordance(meta.width, random(1453)), epochs: [], validation: null };
    const predictor = state.predictor;
    assert.equal(predictor.source, source.sha256, 'Training data changed');
    assert.ok(!state.training.length, 'Predictor is frozen for this navigation checkpoint');
    assert.ok(episodes >= predictor.epochs.length, 'Epoch budget below checkpoint');
    for (let epoch = predictor.epochs.length; epoch < episodes; epoch++) {
      const rng = random(8191 + epoch);
      const rows = train.labels.slice();
      for (let i = rows.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [rows[i], rows[j]] = [rows[j], rows[i]];
      }
      const losses = [];
      for (let offset = 0; offset < rows.length; offset += 16)
        losses.push(api.trainAffordance(predictor.model, rows.slice(offset, offset + 16), meta.headWeights));
      predictor.epochs.push(losses);
      predictor.validation = null;
      if ((epoch + 1) % interval === 0) persist();
    }
    const aggregate = api.assessAffordance(predictor.model, holdout.labels);
    const perSeed = Object.fromEntries(meta.evalSeeds.map(seed => [seed,
      api.assessAffordance(predictor.model, holdout.labels.filter(row => row.seed === seed))]));
    const passes = Object.values(perSeed).every(row => row.samples > 0 && row.binary.every(b => b.brier !== null && b.brier <= 0.20) &&
      row.mae[0] !== null && row.mae[0] <= 0.04 && row.mae[1] !== null && row.mae[1] <= 0.30);
    predictor.validation = { aggregate, perSeed, passes, modelSha256: digest(predictor.model), profile: profile(start, cpu) };
    persist();
    save('prediction.json', predictor.validation);
    console.log('prediction', JSON.stringify({ passes, binary: aggregate.binary, mae: aggregate.mae }));
    return;
  }
  assert.ok(state.predictor?.validation?.passes, 'Run and pass independent predictor validation first');
  const frozenHash = digest(state.predictor.model);
  assert.equal(frozenHash, state.predictor.validation.modelSha256, 'Frozen predictor changed');
  state.retention ??= await retention();
  assert.ok(state.retention.every(row => row.success), 'Inherited motor gate failed');
  if (mode === 'train') {
    state.curriculum ??= [];
    const arms = Object.keys(predictiveArms);
    assert.ok(episodes >= state.training.length, 'Episode budget below checkpoint');
    for (let i = state.training.length; i < episodes; i++) {
      const gate = state.curriculum.filter(r => r.passed).length;
      if (gate >= meta.schedules.length) break;
      const stage = meta.schedules[gate];
      const round = Math.floor(i / arms.length), arm = arms[i % arms.length];
      const seed = meta.trainSeeds[round % meta.trainSeeds.length];
      const row = await trial(seed, ['O3-A','O3-C'][Math.floor(round / 2) % 2], seed % 6, arm, i, stage, true);
      state.training.push(row);
      state.evaluation = null;
      console.log('navigation', i + 1, stage, arm, row.ticks ?? row.rejection, Number(successAt(row, stage)));
      if ((i + 1) % (arms.length * 2) === 0) {
        const checks = [];
        for (const s of meta.validationSeeds) {
          const check = await trial(s, 'O3-A', s % 6, 'predictive', 0, stage, false);
          checks.push({ seed: s, success: successAt(check, stage), rejection: check.rejection });
        }
        state.curriculum.push({ stage, checks, after: i + 1,
          passed: checks.filter(c => c.success).length / checks.length >= meta.thresholds[gate] });
        console.log('gate', JSON.stringify(state.curriculum.at(-1)));
        persist();
      } else if ((i + 1) % interval === 0) persist();
    }
    assert.equal(digest(state.predictor.model), frozenHash, 'Predictor changed during navigation learning');
    persist();
    save('navigation-profile-' + episodes + '.json', profile(start, cpu));
    return;
  }
  assert.ok(state.training.length > 0, 'Train navigation before evaluating');
  const before = digest(state.models);
  const r1 = [], transfer = [];
  for (const seed of meta.evalSeeds) {
    for (const arm of [...predictiveBaselines, ...Object.keys(predictiveArms)]) {
      const row = await trial(seed, 'O3-A', seed % 6, arm, 0, 'R1', false);
      r1.push({ ...row, arrival: row.success, success: successAt(row, 'R1') });
    }
    console.log('R1', seed, r1.slice(-9).map(row => Number(row.success)).join(''));
    for (const kind of ['O3-A', 'O3-B', 'O3-C', 'O3-D']) {
      const fixture = await trial(seed, kind, seed % 6, 'fixture', 0, 'G6', false);
      for (const arm of [...predictiveBaselines, 'predictive']) {
        const row = fixture.proof ? await trial(seed, kind, seed % 6, arm, 0, 'G6', false) :
          { seed, kind, arm, rejection: fixture.rejection, success: false };
        transfer.push({ ...row, r2: successAt(row, 'R2') });
      }
      console.log('transfer', seed, kind, transfer.slice(-5).map(row => Number(row.success)).join(''));
    }
  }
  const check = r1.find(row => row.arm === 'predictive' && row.ticks);
  let deterministic;
  if (check) {
    const repeat = await trial(check.seed, check.kind, check.founder, check.arm, 0, 'R1', false);
    assert.deepEqual(repeat.belief.trace, check.belief.trace);
    assert.deepEqual(repeat.motorAudit, check.motorAudit);
    assert.deepEqual(repeat.goalDistances, check.goalDistances);
    deterministic = { seed: check.seed, ticks: check.ticks };
  }
  assert.equal(digest(state.models), before);
  assert.equal(digest(state.predictor.model), frozenHash);
  state.evaluation = { r1, transfer, deterministic, turns: state.retention, predictorSha256: frozenHash,
    modelSha256: before, promoted: false, profile: profile(start, cpu) };
  persist();
  save('evaluation.json', state.evaluation);
}
