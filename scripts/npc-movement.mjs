import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const robust = process.argv[2] === 'robust';
const [mode, dir = robust ? 'runs/h1r5' : 'runs/h1r4', configPath] = process.argv.slice(robust ? 3 : 2);
assert.ok(['validate', 'diagnose', 'train', 'eval'].includes(mode), 'Expected validate, diagnose, train or eval');
const defaults = {
  episodes: 30, ticks: 8, gateEvery: 6, checkpointEvery: 1,
  trainSeeds: [73, 11], validationSeeds: [73, 11], evalSeeds: [5, 19],
  alpha: 0.35, gamma: 0.85, epsilon: 0.3, walkwayMetres: 0,
  ...(robust ? { episodes: 36, walkwayMetres: 0.8, gamma: 0.94, epsilon: 0.48 } : {}),
};
const config = { ...defaults, ...(configPath ? JSON.parse(readFileSync(configPath, 'utf8')) : {}) };
function check(c) {
  for (const key of ['episodes', 'ticks', 'gateEvery', 'checkpointEvery'])
    assert.ok(Number.isSafeInteger(c[key]) && c[key] > 0 && c[key] <= 20000, key);
  for (const key of ['alpha', 'gamma', 'epsilon'])
    assert.ok(Number.isFinite(c[key]) && c[key] >= 0 && c[key] <= 1, key);
  assert.ok(Number.isFinite(c.walkwayMetres ?? 0) && (c.walkwayMetres ?? 0) >= 0 &&
    (c.walkwayMetres ?? 0) <= 2, 'walkwayMetres must be between 0 and 2');
  const groups = ['trainSeeds', 'validationSeeds', 'evalSeeds'].map((key) => c[key]);
  assert.ok(groups.every((g) => Array.isArray(g) && g.length >= 2 && g.every(Number.isSafeInteger)), 'Seed groups');
  assert.ok(groups.every((g) => new Set(g).size === g.length), 'Duplicate seed within a group');
  assert.ok(c.evalSeeds.every((seed) => !c.trainSeeds.includes(seed) && !c.validationSeeds.includes(seed)),
    'Final holdout seeds must be disjoint');
}
check(config);
mkdirSync(dir, { recursive: true });
const file = join(dir, 'movement-policy.json');
const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function write(name, data) {
  const path = join(dir, name);
  const temp = path + '.' + process.pid + '.tmp';
  writeFileSync(temp, JSON.stringify(data, null, 2) + '\n');
  renameSync(temp, path);
}
const vite = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, watch: null, ws: false, hmr: false } });
const { environment } = await vite.ssrLoadModule('/src/training/environment.ts');
const { gates, movementActions, decodeMovement, movementSchemas, movementTask } = await vite.ssrLoadModule('/src/training/movement.ts');
const { turningTask, turningSchemas } = robust ? await vite.ssrLoadModule('/src/training/turning.ts') : {};
const { obstacleLevels } = robust ? await vite.ssrLoadModule('/src/training/obstacle-scenarios.ts') : {};
const { RLPolicy, Encoder, choices, random } = await vite.ssrLoadModule('/src/rl/policy.ts');
const { factoredPolicy, features } = await vite.ssrLoadModule('/src/training/factored-q.ts');
const { RegionSnapshotManager } = await vite.ssrLoadModule('/src/planet/state.ts');
await vite.close();
const q1Text = readFileSync('public/models/q1.json', 'utf8');
const q1 = JSON.parse(q1Text);
const h1r3 = JSON.parse(readFileSync('docs/performance/h1r3/experimental-policy.json', 'utf8'));
assert.equal(hash(h1r3.data), h1r3.sha256);
assert.equal(h1r3.data.base, q1.sha256);
const h1r4 = robust ? JSON.parse(readFileSync('docs/performance/h1r4/corridor-policy.json', 'utf8')) : null;
if (h1r4) {
  assert.equal(hash(h1r4.data), h1r4.sha256, 'H1R.4 baseline checksum');
  assert.deepEqual(h1r4.data.schemas, movementSchemas);
  assert.equal(h1r4.data.base, q1.sha256);
  assert.ok(h1r4.data.validation.some((gate) => gate.stage === 0 && gate.passed && gate.rate >= gates[0].minimum));
}
const env = await environment(q1Text);
const actions = [...movementActions, 'SURVIVAL'];
const initial = { id: robust ? 'h1r5-turning' : 'h1r4-movement', schemas: robust ? turningSchemas : movementSchemas, actions, base: q1.sha256, h1r3: h1r3.sha256,
  config, ...(robust ? { h1r4: h1r4.sha256, obstacleLevel: 0 } : {}), scheduleEpisodes: config.episodes, stage: robust ? 1 : 0, validation: [], training: [], models: gates.map(() => ({})), evaluation: null };
let state = initial;
if (['train','eval'].includes(mode) && existsSync(file)) {
  assert.ok(statSync(file).size <= 32 * 1024 * 1024, 'Checkpoint size');
  const payload = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(hash(payload.data), payload.sha256, 'Checkpoint checksum');
  state = payload.data;
  for (const key of ['id', 'schemas', 'actions', 'base', 'h1r3', 'h1r4'])
    assert.deepEqual(state[key], initial[key], key);
  check(state.config);
  state.config.walkwayMetres ??= 0;
  state.scheduleEpisodes ??= state.config.episodes;
  assert.ok(Number.isSafeInteger(state.scheduleEpisodes) && state.scheduleEpisodes > 0);
  assert.ok(Number.isSafeInteger(state.stage) && state.stage >= 0 && state.stage <= gates.length);
  assert.ok(Array.isArray(state.training) && Array.isArray(state.validation));
  if (robust) {
    assert.ok(Number.isSafeInteger(state.obstacleLevel) && state.obstacleLevel >= 0 && state.obstacleLevel <= obstacleLevels.length);
    for (let level = 0; level < state.obstacleLevel; level++)
      assert.ok(state.validation.some((row) => row.stage === 2 && row.level === level && row.passed && row.rate >= gates[2].minimum),
        'Obstacle gate evidence required');
  }
  if (robust && state.stage >= 2)
    assert.ok(state.validation.some((row) => row.stage === 1 && row.passed && row.rate >= gates[1].minimum), 'Turn gate evidence required');
  assert.equal(state.models.length, gates.length);
  for (const table of state.models)
    assert.ok(Object.values(table).every((row) => Array.isArray(row) && row.length === actions.length && row.every(Number.isFinite)));
  if (mode === 'train') {
    const comparable = ({ episodes, ...rest }) => rest;
    assert.deepEqual(comparable(state.config), comparable(config), 'Resume config changed');
    assert.ok(config.episodes >= state.training.length, 'Resume episode budget below completed count');
    state.config = config;
  }
} else if (mode === 'eval') throw Error('Train a movement checkpoint first');
const persist = () => write('movement-policy.json', { sha256: hash(state), data: state });
const reset = (seed, movement, ticks, extra = {}) =>
  env.reset({ seed, movement, ticks, world: 'natural11', reserve: true, founder: seed % 6, reuseInitial: true, ...extra });

async function validate() {
  const rows = [];
  const seed = 73;
  const manager = new RegionSnapshotManager();
  for (const scenario of ['flat','slope','obstacle','shore']) {
    const actor = await reset(seed, scenario, 6);
    const track = async () => {
      const world = await manager.restore(await env.checkpoint());
      return world.regions.flatMap((r) => r.actors).find((a) => a.id === actor);
    };
    const sequence = scenario === 'shore'
      ? ['TURN_RIGHT','TURN_RIGHT','WALK_FORWARD','STOP','REST']
      : ['WALK_FORWARD','TURN_LEFT','WALK_FORWARD','TURN_RIGHT','STOP','REST'];
    for (const action of sequence) {
      const before = await track();
      const result = await env.step(() => decodeMovement(action));
      const after = await track();
      const d = result.diagnostic;
      assert.equal(d.motor, decodeMovement(action));
      assert.equal(d.headingDelta, action === 'TURN_LEFT' ? Math.PI / 4 : action === 'TURN_RIGHT' ? -Math.PI / 4 : 0);
      const dot = (a,b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
      assert.ok(Math.abs(dot(after.up, after.forward)) < 1e-8, 'Heading is tangent');
      const chord = Math.hypot(...after.up.map((v,i) => v - before.up[i]));
      assert.ok(Math.abs(256 * Math.asin(chord / 2) - d.movedMetres) < 1e-6, 'Position integration');
      const expectMove = action === 'WALK_FORWARD' && ['flat','slope'].includes(scenario);
      if (expectMove) assert.ok(result.accepted && d.movedMetres > 0, JSON.stringify({ scenario, action, d }));
      if (scenario === 'obstacle' && rows.filter((row) => row.scenario === scenario).length === 0)
        assert.ok(!result.accepted && ['tree','rock','log'].includes(d.reason), JSON.stringify(d));
      if (scenario === 'shore' && action === 'WALK_FORWARD')
        assert.ok(!result.accepted && ['slope', 'step', 'depth', 'current'].includes(d.reason), JSON.stringify(d));
      if (!result.accepted) assert.ok(d.reason);
      if (action !== 'WALK_FORWARD') assert.ok(result.accepted && d.movedMetres === 0);
      rows.push({ scenario, action, accepted: result.accepted, ...d });
    }
  }
  assert.throws(() => decodeMovement('TELEPORT'), /Invalid locomotion action schema/);
  write('stage-zero.json', rows);
  console.log('Stage 0 passed', rows.length, 'scripted ticks across four physical scenarios');
}

async function diagnose() {
  const rows = [];
  for (const seed of h1r3.data.config.evalSeeds) for (const reserve of [false,true]) {
    for (const scenario of ['bank','founder','food']) {
      await reset(seed, undefined, scenario === 'bank' ? 8 : 24, {
        reserve, diagnostics: true, focus: scenario === 'bank' ? 'water' : scenario === 'food' ? 'food' : 'balanced',
        waterCase: scenario === 'bank' ? 'W1' : undefined,
      });
      const policy = factoredPolicy(h1r3.data.table, seed);
      const trace = [];
      while (!env.done()) {
        let observation;
        const r = await env.step((input) => {
          observation = features(input);
          return policy.choose(input);
        });
        trace.push({ tick: r.tick, observation, proposal: r.proposal, ...r.diagnostic, accepted: r.accepted });
      }
      rows.push({ seed, reserve, scenario, trace });
    }
  }
  write('h1r3-trace.json', rows);
}

if (mode === "validate") await validate();
if (mode === "diagnose" && !robust) await diagnose();

const scenarioFor = (stage, trial) => {
  if (stage === 0 || stage === 1) return trial % 2 ? 'slope' : 'flat';
  if (stage === 2) return 'obstacle';
  if (stage === 3) return 'field';
  return trial % 2 ? 'plant-approach' : 'water-approach';
};

async function episode({ stage, seed, trial, arm, learning = false, gate = false, trace = false, turns = 1, level = 0 }) {
  const scenario = robust && stage === 2
    ? obstacleLevels[level][trial % obstacleLevels[level].length]
    : scenarioFor(stage, trial);
  const turn = trial % 2 ? -1 : 1;
  try {
    await reset(seed, scenario, stage === 4 ? Math.max(24, state.config.ticks) : state.config.ticks, {
      founder: (seed % 6 + Number(gate)) % 6,
      walkwayMetres: stage < 2 ? state.config.walkwayMetres : 0,
      turnSteps: turns,
      focus: scenario === 'plant-approach' ? 'food' : scenario === 'water-approach' ? 'water' : 'balanced',
    });
  } catch (error) {
    if (!/fixture|founder|safe habitat/i.test(error.message)) throw error;
    return { stage, seed, trial, scenario, arm, ...(robust && stage === 2 ? { level } : {}), blocked: error.message, success: false };
  }
  const legacy = movementTask(stage, turn * turns);
  const task = robust ? turningTask(stage === 1 ? turn * turns : null) : legacy;
  const steps = [];
  const detoured = (metrics, metres) => metres >= 0.35 &&
    (scenario === 'O4' ? metrics.forwardMetres >= 0.3 : metrics.lateralMetres >= 0.15);
  const previous = factoredPolicy(h1r3.data.table, seed);
  const pinned = new RLPolicy(q1.model.table, random(seed));
  const rng = random(seed + trial * 1009);
  const table = state.models[stage];
  const options = stage === 4 ? actions.length : movementActions.length;
  let lastBearing = null;
  let legacyReward;
  let previousTransition;
  let row, action, input;
  const empty = () => actions.map(() => 0);
  const result = {
    stage, seed, trial, scenario, arm, score: 0, ticks: 0, accepted: 0, walkAttempts: 0, movingTicks: 0,
    ...(robust && stage === 2 ? { level } : {}), metres: 0, collisions: 0, turnAttempts: 0, validTurns: 0, energy: 0,
    drink: 0, meals: 0, harvests: 0, updates: 0, proposed: {}, rejections: {},
    validationMs: 0, turnMotorMs: 0, integrationMs: 0, inferenceMs: 0, stepsToGoal: null,
  };
  const started = performance.now();
  function learn(future) {
    if (!learning || !previousTransition) return;
    const { row, action, reward } = previousTransition;
    const delta = state.config.alpha * (reward + state.config.gamma * future - row[action]);
    row[action] += delta;
    if (delta) result.updates++;
  }

  while (!env.done()) {
    const outcome = await env.step((visible) => {
      input = visible;
      const startedInference = performance.now();
      let proposal;
      if (arm === 'forage-2') proposal = visible.baseline;
      else if (arm === 'h1r3') proposal = previous.choose(visible);
      else if (arm === 'q1') {
        const { vision, hearing, touch, proprioception, physiology, tick, sampledAt } = visible.observation;
        proposal = choices[pinned.choose(new Encoder(lastBearing).encode({ version: 1, vision, hearing, touch, proprioception, physiology, tick, sampledAt }))];
        lastBearing = vision[0]?.bearing ?? null;
        if (proposal === 'consume') proposal = 'harvest';
      } else if (arm === 'scripted') {
        const [left, front, right] = visible.locomotion.blocked;
        if (stage === 1 && result.ticks < turns) proposal = turn === 1 ? 'left' : 'right';
        else if (front) proposal = !left || right ? 'left' : 'right';
        else proposal = 'move';
      } else if (arm === 'h1r4') {
        const oldKey = legacy.encode(visible);
        const oldRow = h1r4.data.models[stage === 2 ? 0 : stage][oldKey];
        const values = oldRow?.slice(0, options) ?? empty().slice(0, options);
        proposal = decodeMovement(movementActions[values.indexOf(Math.max(...values))]);
        if (trace) steps.push({ tick: result.ticks + 1, key: oldKey, present: !!oldRow, values, proposal });
      } else {
        const key = robust ? task.key(visible) : task.encode(visible);
        row = learning ? (table[key] ??= empty()) : (table[key] ?? empty());
        learn(Math.max(...row.slice(0, options)));
        const epsilon = state.config.epsilon / (1 + trial / state.scheduleEpisodes);
        const values = row.slice(0, options);
        const best = Math.max(...values);
        const tied = values.flatMap((value, index) => value === best ? [index] : []);
        action = learning && rng() < epsilon ? Math.floor(rng() * options) :
          robust && learning ? tied[Math.floor(rng() * tied.length)] : tied[0];
        proposal = action === movementActions.length ? visible.baseline : decodeMovement(movementActions[action]);
      }
      result.inferenceMs += performance.now() - startedInference;
      return proposal;
    }, (visible, committed) => {
      if (robust && arm === 'h1r4') legacyReward = legacy.record(visible, committed);
      return task.record(visible, committed);
    });
    const diagnostic = outcome.diagnostic;
    const reward = outcome.reward;
    if (trace) Object.assign(steps.at(-1), {
      headingDelta: diagnostic.headingDelta, movedMetres: diagnostic.movedMetres,
      headingError: task.metrics().headingError, reason: diagnostic.reason, reward,
      historicalReward: legacyReward,
      terminated: outcome.terminated, truncated: outcome.truncated,
    });
    if (learning) previousTransition = { row, action, reward };
    if (outcome.terminated || outcome.truncated) learn(0);
    result.score += reward;
    result.ticks++;
    result.accepted += Number(outcome.accepted);
    result.proposed[outcome.proposal] = (result.proposed[outcome.proposal] ?? 0) + 1;
    if (!outcome.accepted) {
      const cause = diagnostic.reason ?? 'unknown';
      result.rejections[cause] = (result.rejections[cause] ?? 0) + 1;
    }
    result.walkAttempts += Number(outcome.proposal === 'move' || outcome.proposal === 'retreat');
    result.movingTicks += Number(diagnostic.movedMetres > 0);
    result.metres += diagnostic.movedMetres;
    result.collisions += Number(outcome.blocked);
    if (outcome.proposal === 'left' || outcome.proposal === 'right') {
      result.turnAttempts++;
      result.turnMotorMs += diagnostic.motorMs ?? 0;
      const expected = outcome.proposal === 'left' ? Math.PI / 4 : -Math.PI / 4;
      result.validTurns += Number(outcome.accepted && Math.abs(diagnostic.headingDelta - expected) < 1e-8);
    }
    result.energy += Math.max(0, input.observation.physiology.energy - outcome.physiology.energy);
    result.drink += Number(outcome.drinking?.natural ?? false);
    result.meals += Number(outcome.proposal === 'eat' && outcome.accepted);
    result.harvests += Number(['harvest','consume'].includes(outcome.proposal) && outcome.accepted);
    result.validationMs += diagnostic.validationMs;
    result.integrationMs += outcome.integrationMs;
    if (robust && result.stepsToGoal === null) {
      const progress = task.metrics();
      const reached = stage === 1 ? progress.headingError < 1e-6 && progress.postTurnMetres >= 0.19 :
        detoured(progress, result.metres);
      if (reached) result.stepsToGoal = result.ticks;
    }
  }
  Object.assign(result, task.metrics(), { wallMs: performance.now() - started },
    robust ? { targetTurns: stage === 1 ? turn * turns : null } : {}, trace ? { trace: steps } : {});
  result.success = [
    result.movingTicks >= Math.ceil(result.ticks / 2) && result.movingTicks >= 1 &&
      result.movingTicks / result.walkAttempts >= 0.9,
    result.headingError < 1e-6 && result.postTurnMetres >= 0.19,
    robust ? detoured(result, result.metres) && result.collisions <= 1 :
      result.validTurns > 0 && result.metres >= 0.2 && result.collisions <= 1,
    result.distinctTiles >= 4 && result.collisions <= 1,
    result.metres > 0 && (scenario === 'water-approach' ? result.drink > 0 : result.harvests > 0 && result.meals > 0),
  ][stage];
  return result;
}

if (robust && mode === 'diagnose') {
  write('historical-turn-trace.json', await episode({ stage: 1, seed: 11, trial: 1, arm: 'h1r4', gate: true, trace: true }));
}

async function cohort(stage, seeds, arms, gate = false, turns = 1, trials = [0, 1], level = 0) {
  const results = [];
  for (const seed of seeds) for (const trial of trials) for (const arm of arms) {
    const result = await episode({ stage, seed, trial, arm, gate, turns, level });
    results.push(result);
    console.log('episode', stage + 1, seed, trial, arm, result.success, result.movingTicks ?? result.blocked);
  }
  return results;
}

if (mode === 'train') {
  if (!state.training.length) {
    await validate();
    if (robust) write('historical-turn-trace.json', await episode({ stage: 1, seed: 11, trial: 1, arm: 'h1r4', gate: true, trace: true }));
  }
  const t0 = performance.now();
  const cpu = process.cpuUsage();
  const previousCount = state.training.length;
  for (let trial = previousCount; trial < config.episodes && state.stage < (robust ? 3 : gates.length); trial++) {
    const stage = state.stage;
    const seed = config.trainSeeds[Math.floor(trial / 2) % config.trainSeeds.length];
    const turns = robust && stage === 1 && trial % 6 >= 4 ? 2 : 1;
    const level = robust && stage === 2 ? state.obstacleLevel : 0;
    const result = await episode({ stage, seed, trial, arm: 'candidate', learning: true, turns, level });
    state.training.push(result);
    console.log('train', trial + 1, stage + 1, seed, result.movingTicks, result.updates, result.rejections ?? result.blocked);
    const attempts = state.training.filter((row) => row.stage === stage && (row.level ?? 0) === level).length;
    if (attempts % config.gateEvery === 0) {
      const before = hash(state.models);
      const results = await cohort(stage, config.validationSeeds, ['candidate'], true, 1, [0, 1], level);
      assert.equal(hash(state.models), before, 'Gate evaluation changed weights');
      const rate = results.filter((row) => row.success).length / results.length;
      const passed = rate >= gates[stage].minimum;
      state.validation.push({ stage, ...(robust && stage === 2 ? { level } : {}), passed, rate, results });
      if (passed) {
        if (robust && stage === 2) {
          state.obstacleLevel++;
          if (state.obstacleLevel === obstacleLevels.length) state.stage++;
        } else state.stage++;
      }
      console.log('gate', stage + 1, rate, passed, 'level', level);
    }
    if ((trial + 1) % config.checkpointEvery === 0) persist();
  }
  persist();
  write('training-performance-' + state.training.length + '.json', {
    episodes: state.training.length - previousCount, wallMs: performance.now() - t0,
    cpu: process.cpuUsage(cpu), peakRssKiB: process.resourceUsage().maxRSS,
  });
}

if (mode === 'eval') {
  const before = hash(state.models);
  const results = [];
  // Report the currently attempted stage too, even if its validation gate failed.
  const arms = ['scripted', 'forage-2', 'q1', robust ? 'h1r4' : 'h1r3', 'candidate'];
  if (robust) {
    results.push(...await cohort(1, state.config.evalSeeds, arms));
    results.push(...await cohort(1, state.config.evalSeeds, arms, false, 2));
    if (state.stage >= 2) for (let level = 0; level <= Math.min(state.obstacleLevel, obstacleLevels.length - 1); level++)
      results.push(...await cohort(2, state.config.evalSeeds, arms, false, 1,
        obstacleLevels[level].length === 2 ? [0, 1] : [0], level));
  } else for (let stage = 0; stage <= Math.min(state.stage, gates.length - 1); stage++)
    results.push(...await cohort(stage, state.config.evalSeeds, arms));
  assert.equal(hash(state.models), before, 'Holdout evaluation changed weights');
  state.evaluation = { parameterSha256: before, promoted: false, results };
  persist();
  write('movement-evaluation.json', state.evaluation);
}
