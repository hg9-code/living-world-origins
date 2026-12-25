import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const [mode, dir = 'runs/h1r3', configFile] = process.argv.slice(2);
assert.ok(['train', 'eval'].includes(mode));
const defaults = {
  episodes: 6, ticks: 32, evalTicks: 24, trainSeeds: [73, 11], evalSeeds: [5, 19],
  epsilonStart: 0.38, epsilonEnd: 0.08, alphaStart: 0.3, alphaEnd: 0.1,
  gamma: 0.92, scheduleEpisodes: 12, checkpointEvery: 1, evalEvery: 0,
};
const config = { ...defaults, ...(configFile ? JSON.parse(readFileSync(configFile, 'utf8')) : {}) };
function checkConfig(c) {
  for (const key of ['episodes', 'ticks', 'evalTicks', 'scheduleEpisodes', 'checkpointEvery', 'evalEvery'])
    assert.ok(Number.isSafeInteger(c[key]) && c[key] >= (key === 'evalEvery' ? 0 : 1) && c[key] <= 20000, key);
  for (const key of ['epsilonStart', 'epsilonEnd', 'alphaStart', 'alphaEnd', 'gamma'])
    assert.ok(Number.isFinite(c[key]) && c[key] >= 0 && c[key] <= 1, key);
  for (const key of ['trainSeeds','evalSeeds'])
    assert.ok(Array.isArray(c[key]) && c[key].length > 0 && c[key].every(Number.isSafeInteger), key);
  assert.ok(c.trainSeeds.every((s) => !c.evalSeeds.includes(s)), 'Training and evaluation seeds overlap');
}
checkConfig(config);
mkdirSync(dir, { recursive: true });
const file = join(dir, 'policy.json');
const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function save(path, value) {
  const pending = path + '.' + process.pid + '.tmp';
  writeFileSync(pending, JSON.stringify(value, null, 2) + '\n');
  renameSync(pending, path);
}

const vite = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { environment } = await vite.ssrLoadModule('/src/training/environment.ts');
const { factoredPolicy, rewardSession, schemas } = await vite.ssrLoadModule('/src/training/factored-q.ts');
const { actions, learner } = await vite.ssrLoadModule('/src/training/survival-q.ts');
const { RLPolicy, Encoder, choices, random } = await vite.ssrLoadModule('/src/rl/policy.ts');
await vite.close();
const q1Text = readFileSync('public/models/q1.json', 'utf8');
const q1 = JSON.parse(q1Text);
const env = await environment(q1Text);
const old = JSON.parse(readFileSync('docs/performance/h1r2/h1-residual.json', 'utf8'));
assert.equal(old.sha256, digest(old.data));
assert.equal(old.data.base, q1.sha256);
assert.deepEqual(old.data.actions, actions);

const stages = [
  ['visible freshwater', 'W1'], ['out of sensory range', 'W2'],
  ['behind rock', 'W3'], ['around hills', 'W4'],
  ['remember water', 'W6'], ['return to memory', 'W6'],
  ['acquire plants', null], ['harvest and eat', null],
  ['manage needs and reserves', null], ['three continents', null],
];
let state = { schemas, actions, world: 'natural11', base: q1.sha256, config, stage: 0, gates: [], training: [], table: {}, evaluation: null };
const comparable = ({ episodes, ...rest }) => rest;
if (existsSync(file)) {
  const loaded = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(loaded.sha256, digest(loaded.data), 'Policy checksum');
  assert.deepEqual(loaded.data.schemas, schemas);
  assert.deepEqual(loaded.data.actions, actions);
  assert.equal(loaded.data.world, 'natural11');
  assert.equal(loaded.data.base, q1.sha256);
  checkConfig(loaded.data.config);
  assert.ok(Number.isSafeInteger(loaded.data.stage) && loaded.data.stage >= 0 && loaded.data.stage <= stages.length);
  assert.ok(Array.isArray(loaded.data.training) && Array.isArray(loaded.data.gates));
  assert.ok(Object.keys(loaded.data.table).length <= 100000);
  assert.ok(Object.values(loaded.data.table).every((r) => Array.isArray(r) && r.length === actions.length && r.every(Number.isFinite)));
  state = loaded.data;
  if (mode === 'train') {
    assert.deepEqual(comparable(state.config), comparable(config), 'Resume configuration changed');
    assert.ok(config.episodes >= state.training.length, 'Resume budget is below completed episodes');
    state.config = config;
  }
} else assert.equal(mode, 'train', 'Train a checkpoint first');
const cfg = state.config;
const persist = () => save(file, { sha256: digest(state), data: state });

async function episode(start, arm, epsilon = 0, alpha = 0) {
  try { await env.reset(start); }
  catch (error) {
    if (!/fixture|safe habitat|safe founder/i.test(error.message)) throw error;
    return { start, arm, blocked: error.message };
  }
  const model = new RLPolicy(q1.model.table, random(start.seed));
  const residual = learner(old.data.table, start.seed, 0);
  const candidate = factoredPolicy(state.table, start.policySeed ?? start.seed, epsilon, alpha, cfg.gamma);
  const reward = rewardSession();
  let bearing = null, input, next, drink = null, meal = null, score = 0, calls = 0,
    inferenceNs = 0, collisions = 0, loops = 0, invalid = 0, moves = 0, stepsToWater = null,
    harvests = 0, overrides = 0, reserve = null, refills = false, returned = false;
  const t0 = performance.now();
  let leftBank = false, remembered = false;
  while (!env.done()) {
    next = await env.step((visible) => {
      input = visible;
      const begin = process.hrtime.bigint();
      let action = visible.baseline;
      if (arm === 'candidate') action = candidate.choose(visible);
      else if (arm === 'h1-residual') action = residual.choose(visible);
      else if (arm === 'q1') {
        const { vision, hearing, touch, proprioception, physiology, tick, sampledAt } = visible.observation;
        action = choices[model.choose(new Encoder(bearing).encode({ version: 1, vision, hearing, touch, proprioception, physiology, tick, sampledAt }))];
        bearing = vision[0]?.bearing ?? null;
        if (action === 'consume') action = 'harvest';
      }
      overrides += Number(action !== visible.baseline);
      calls++;
      inferenceNs += Number(process.hrtime.bigint() - begin);
      return action;
    });
    const value = reward(input, next);
    score += value;
    if (alpha) candidate.record(value);
    collisions += Number(next.blocked);
    loops += Number(next.loop);
    invalid += Number(!next.accepted);
    moves += Number((next.drinking?.movedMetres ?? 0) > 0);
    if (next.drinking?.natural) {
      returned ||= drink !== null && leftBank && !!input.observation.recall.water;
      drink ??= next.tick;
      stepsToWater ??= moves;
    }
    if (drink !== null && input.observation.recall.water) remembered = true;
    if (drink !== null && !input.observation.waterAtHand) leftBank = true;
    if (next.proposal === 'eat' && next.accepted) meal ??= next.tick;
    if (next.accepted && ['harvest','consume'].includes(next.proposal)) harvests++;
    if (reserve && next.reserveUsed)
      refills ||= ['water','food','energy'].some((k) => next.reserveUsed[k] < reserve[k]);
    reserve = next.reserveUsed;
  }
  candidate.finish(next.terminated);
  return {
    start, arm, ticks: next.tick, survived: !next.terminated, score, parameterUpdates: candidate.updates,
    drink, meal, harvests, stepsToWater, remembered, returned, overrides, collisions, invalid, loops, moves, reserve, refills,
    health: next.physiology.health, wallMs: performance.now() - t0, inferenceUs: inferenceNs / calls / 1000,
  };
}

async function evaluate() {
  const results = [];
  const before = digest(state.table);
  for (const seed of cfg.evalSeeds) for (const reserve of [false, true]) for (const scenario of ['bank', 'founder', 'food']) {
    const waterCase = scenario === 'bank' ? 'W1' : undefined;
    const start = {
      seed, reserve, scenario, world: 'natural11', waterCase, reuseInitial: true,
      ticks: scenario === 'bank' ? Math.min(8, cfg.evalTicks) : cfg.evalTicks,
      focus: scenario === 'bank' ? 'water' : scenario === 'food' ? 'food' : 'balanced',
      founder: seed % 6,
    };
    for (const arm of ['forage-2', 'q1', 'h1-residual', 'candidate']) {
      const result = await episode(start, arm);
      results.push(result);
      console.log('EVAL', seed, scenario, reserve, arm, result.drink, result.meal, result.blocked ?? '');
    }
  }
  assert.equal(digest(state.table), before, 'Evaluation mutated the policy');
  return { parameterSha256: before, promoted: false, results };
}

function passed(stage, run) {
  if (run.blocked || !run.survived || run.refills) return false;
  if (stage < 4) return run.drink !== null;
  if (stage === 4) return run.remembered;
  if (stage === 5) return run.returned;
  if (stage === 6) return run.harvests > 0;
  if (stage === 7) return run.harvests > 0 && run.meal !== null;
  return run.drink !== null && run.meal !== null;
}

if (mode === 'train') {
  for (let i = state.training.length; i < cfg.episodes; i++) {
    const stage = Math.min(state.stage, stages.length - 1);
    const [goal, waterCase] = stages[stage];
    const seed = cfg.trainSeeds[i % cfg.trainSeeds.length];
    const f = Math.min(1, i / Math.max(1, cfg.scheduleEpisodes - 1));
    const epsilon = cfg.epsilonStart + (cfg.epsilonEnd - cfg.epsilonStart) * f;
    const alpha = cfg.alphaStart + (cfg.alphaEnd - cfg.alphaStart) * f;
    const start = { seed, policySeed: seed + i * 7919, world: 'natural11', reserve: i % 2 === 1, waterCase: waterCase ?? undefined, focus: waterCase ? 'water' : 'balanced', ticks: cfg.ticks, founder: stage === 9 ? (i % 3) * 2 : 0 };
    const primary = await episode(start, 'candidate', epsilon, alpha);
    if (passed(stage, primary)) {
      const gate = stage === 9 ? start.founder : seed;
      if (!state.gates.includes(gate)) state.gates.push(gate);
      if (state.gates.length >= (stage === 9 ? 3 : Math.min(2, new Set(cfg.trainSeeds).size))) {
        state.stage = Math.min(stage + 1, stages.length);
        state.gates = [];
      }
    }
    // A background survival rollout gives food and navigation experience
    // even when a specific curriculum fixture cannot be generated.
    const field = await episode({ ...start, waterCase: undefined, focus: i % 2 ? 'food' : 'balanced' }, 'candidate', epsilon, alpha);
    state.training.push({ episode: i, stage: stage + 1, goal, epsilon, alpha, primary, field, nextStage: state.stage + 1 });
    console.log('TRAIN', i + 1, goal, primary.parameterUpdates ?? 0, field.parameterUpdates ?? 0, primary.blocked ?? '');
    state.evaluation = null;
    if (cfg.evalEvery && (i + 1) % cfg.evalEvery === 0) state.evaluation = await evaluate();
    if ((i + 1) % cfg.checkpointEvery === 0) persist();
  }
  persist();
} else {
  state.evaluation = await evaluate();
  save(join(dir, 'evaluation.json'), state.evaluation);
  persist();
}
