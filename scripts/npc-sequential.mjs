import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const [mode, directory = 'runs/h1r6', episodeArg = '32', intervalArg = '1'] = process.argv.slice(2);
assert.ok(['train', 'eval', 'fixtures'].includes(mode));
const episodes = Number(episodeArg);
const interval = Number(intervalArg);
assert.ok(Number.isSafeInteger(interval) && interval > 0 && interval <= 10000);
assert.ok(Number.isSafeInteger(episodes) && episodes > 0 && episodes <= 10000);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
mkdirSync(directory, { recursive: true });
function save(name, data) {
  const path = join(directory, name);
  const temporary = path + '.' + process.pid + '.tmp';
  writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n');
  renameSync(temporary, path);
}
const prior = read('docs/performance/h1r5/movement-policy.json');
const old = read('docs/performance/h1r4/corridor-policy.json');
for (const checkpoint of [prior, old]) assert.equal(digest(checkpoint.data), checkpoint.sha256);
assert.ok(prior.data.validation.some(row => row.stage === 1 && row.rate >= 0.9));
assert.equal(prior.data.obstacleLevel, 2);

const vite = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, watch: null, ws: false } });
const { environment } = await vite.ssrLoadModule('/src/training/environment.ts');
const { sequentialKinds, FixtureError, rotateHeading } = await vite.ssrLoadModule('/src/training/sequential-fixture.ts');
const { decodeMovement, movementActions, movementTask } = await vite.ssrLoadModule('/src/training/movement.ts');
const { turningTask } = await vite.ssrLoadModule('/src/training/turning.ts');
const { random } = await vite.ssrLoadModule('/src/rl/policy.ts');
const { models, worldOf, authority } = await vite.ssrLoadModule('/src/biosphere/authority.ts');
const { characterShape } = await vite.ssrLoadModule('/src/biosphere/body.ts');
const { navigationMemory } = await vite.ssrLoadModule('/src/training/navigation-memory.ts');
await vite.close();
const q1 = readFileSync('public/models/q1.json', 'utf8');
assert.equal(JSON.parse(q1).sha256, prior.data.base);
const env = await environment(q1);
const meta = { id: 'h1r6-sequential', algorithm: 'residual-tabular-1', observation: 'private-motion-1',
  action: 'planet-motor-1', reward: 'local-novelty-1', base: prior.sha256,
  trainSeeds: [73,11], evalSeeds: [5,19], ticks: 40, alpha: 0.26, gamma: 0.94, epsilon: 0.32 };
const checkpointPath = join(directory, 'sequential-policy.json');
let state = { meta, table: {}, training: [], evaluation: null };
if (existsSync(checkpointPath)) {
  const payload = read(checkpointPath);
  assert.equal(digest(payload.data), payload.sha256, 'Checkpoint checksum');
  assert.deepEqual(payload.data.meta, meta);
  assert.ok(Array.isArray(payload.data.training));
  assert.ok(Object.values(payload.data.table).every(row =>
    Array.isArray(row) && row.length === movementActions.length && row.every(Number.isFinite)));
  state = payload.data;
} else assert.notEqual(mode, 'eval', 'Train before evaluating');
const persist = () => save('sequential-policy.json', { data: state, sha256: digest(state) });

async function trial(seed, kind, founder, arm, index = 0) {
  const t0 = performance.now();
  let actor;
  try {
    actor = await env.reset({ seed, world: 'natural11', reserve: true, ticks: meta.ticks, founder, sequential: kind, reuseInitial: true });
  } catch (error) {
    if (!(error instanceof FixtureError) && !/safe founder habitat/.test(error.message)) throw error;
    return { seed, kind, founder, arm, success: false, fixtureMs: performance.now() - t0,
      rejection: error.code ?? 'INVALID_TERRAIN', counts: error.counts ?? {} };
  }
  const proof = env.sequentialProof();
  const fixtureMs = performance.now() - t0;
  const w = worldOf(128, seed, models.natural11);
  if (arm === 'fixture') {
    const commands = [];
    const turn = amount => Array.from({ length: Math.abs(amount) }, () => amount < 0 ? 'right' : 'left');
    commands.push(...turn(proof.firstTurn), ...Array(proof.steps).fill('move'),
      ...turn(proof.secondTurn), ...Array(proof.finishSteps).fill('move'));
    assert.ok(commands.length <= meta.ticks);
    for (const command of commands) {
      const outcome = await env.step(() => command);
      if (!outcome.accepted) return { seed, kind, founder, fixtureMs, rejection: 'INSUFFICIENT_CLEARANCE',
        motorReason: outcome.diagnostic.reason };
    }
    const reached = w.distance((await env.pose()).up, proof.goal.up) < 0.001;
    return { seed, kind, founder, fixtureMs, proof: reached ? proof : undefined,
      rejection: reached ? undefined : 'UNREACHABLE_GOAL' };
  }
  const prefix = turningTask(null);
  const legacy = movementTask(0, 1);
  const memory = navigationMemory();
  const rng = random(seed + index * 1307);
  let metres = 0, energy = 0, blocked = 0, ticks = 0, updates = 0, accepted = 0, score = 0;
  let validationMs = 0, integrationMs = 0, inferenceMs = 0, second = false, success = false;
  let previous, transition, adjusted = false, stepsToGoal = null;
  const terrain = authority(w);
  const bodyRadius = characterShape(actor).radius;
  const training = arm === 'train';
  function update(future) {
    if (!training || !previous) return;
    const { row, action, reward, base } = previous;
    const delta = meta.alpha * (reward + meta.gamma * future - base - row[action]);
    row[action] += delta;
    if (delta) updates++;
  }
  const loopStart = performance.now();
  while (!env.done()) {
    let input;
    const output = await env.step(visible => {
      input = visible;
      const started = performance.now();
      const [left, front, right] = visible.locomotion.blocked;
      const inherited = prior.data.models[2][prefix.key(visible)] ?? [0,0,0,0,0];
      const baseline = inherited.slice(0, movementActions.length);
      let action;
      if (arm === 'scripted') action = front ? (!left || right ? 1 : 2) : 0;
      else if (arm === 'h1r4') {
        const values = old.data.models[0][legacy.encode(visible)]?.slice(0, movementActions.length) ?? [0,0,0,0,0];
        action = values.indexOf(Math.max(...values));
      } else if (arm === 'h1r5') action = baseline.indexOf(Math.max(...baseline));
      else {
        const key = memory.key(visible, prefix.key(visible));
        const row = (training ? (state.table[key] ??= [0,0,0,0,0]) : state.table[key]) ?? [0,0,0,0,0];
        update(Math.max(...row.map((v,i) => v + baseline[i])));
        const values = row.map((v,i) => v + baseline[i]);
        action = training && rng() < meta.epsilon / (1 + index / 32)
          ? Math.floor(rng() * movementActions.length) : values.indexOf(Math.max(...values));
        transition = { row, action, base: baseline[action] };
      }
      inferenceMs += performance.now() - started;
      return decodeMovement(movementActions[action]);
    }, (visible, result) => {
      prefix.record(visible, result);
      return memory.record(visible, result);
    });
    ticks++;
    accepted += Number(output.accepted);
    metres += output.diagnostic.movedMetres;
    energy += Math.max(0, input.observation.physiology.energy - output.physiology.energy);
    blocked += Number(output.blocked);
    score += output.reward;
    validationMs += output.diagnostic.validationMs;
    integrationMs += output.integrationMs;
    const pose = await env.pose();
    adjusted ||= second && output.diagnostic.headingDelta !== 0;
    if (!second && metres >= 0.25) {
      second = [-1, 0, 1].some(turn => {
        const ray = rotateHeading(pose, turn);
        return terrain.blocked(ray.up, w.travel(ray, 0.1).up, bodyRadius)?.obstacle === proof.second;
      });
    }
    if (second && adjusted && w.distance(pose.up, proof.goal.up) <= 0.19 && metres >= 0.65 && blocked <= 3) {
      success = true;
      stepsToGoal ??= ticks;
    }
    if (training) previous = { ...transition, reward: output.reward };
    if (output.truncated || output.terminated) update(0);
  }
  return { seed, kind, founder, arm, success, second, adjusted, stepsToGoal, ticks, accepted, metres, energy, blocked, updates, score,
    loops: memory.loops(), fixtureMs, wallMs: performance.now() - loopStart, validationMs, integrationMs, inferenceMs };
}
const study = (seeds, arms, offset = 0) => seeds.flatMap(seed => sequentialKinds.flatMap(kind =>
  arms.map(arm => ({ seed, kind, arm, founder: (seed + offset) % 6 }))));
async function cohort(cases) {
  const results = [];
  for (const item of cases) {
    const result = await trial(item.seed, item.kind, item.founder, item.arm);
    results.push(result);
    console.log(item.seed, item.kind, item.arm, result.success ?? !!result.proof, result.rejection ?? '');
  }
  return results;
}
if (mode === 'fixtures') save('fixtures.json', await cohort(study(meta.trainSeeds, ['fixture'], 1)));
if (mode === 'train') {
  const start = performance.now();
  const cpu = process.cpuUsage();
  const cases = study(meta.trainSeeds, ['train']);
  assert.ok(episodes >= state.training.length, 'Episode budget below saved history');
  for (let index = state.training.length; index < episodes; index++) {
    const item = cases[index % cases.length];
    const result = await trial(item.seed, item.kind, item.founder, item.arm, index);
    state.training.push(result);
    state.evaluation = null;
    if ((index + 1) % interval === 0) persist();
    console.log(index + 1, result.seed, result.kind, result.ticks ?? result.rejection, result.success);
  }
  persist();
  save('profile-' + episodes + '.json', { interval, wallMs: performance.now() - start, cpu: process.cpuUsage(cpu), peakRssKiB: process.resourceUsage().maxRSS });
}
async function retention() {
  const rows = [];
  for (const seed of meta.trainSeeds) for (const direction of [1, -1]) {
    const movement = direction > 0 ? 'flat' : 'slope';
    await env.reset({ seed, movement, world: 'natural11', reserve: true, ticks: 8,
      founder: (seed % 6 + 1) % 6, walkwayMetres: 0.8, reuseInitial: true });
    const task = turningTask(direction);
    while (!env.done()) await env.step(visible => {
      const q = prior.data.models[1][task.key(visible)]?.slice(0, movementActions.length) ?? [0,0,0,0,0];
      return decodeMovement(movementActions[q.indexOf(Math.max(...q))]);
    }, task.record);
    const metrics = task.metrics();
    rows.push({ seed, direction, ...metrics, success: metrics.headingError < 1e-6 && metrics.postTurnMetres >= 0.19 });
  }
  return rows;
}
if (mode === 'eval') {
  const turns = await retention();
  const before = digest(state.table);
  const fixtures = await cohort(study(meta.trainSeeds, ['fixture'], 1));
  const trainingFixtures = await cohort(study(meta.trainSeeds, ['fixture']));
  const heldoutFixtures = await cohort(study(meta.evalSeeds, ['fixture']));
  const results = [];
  for (const verified of heldoutFixtures) {
    const { seed, kind, founder, rejection, counts } = verified;
    for (const arm of ['scripted', 'h1r4', 'h1r5', 'h1r6']) {
      results.push(verified.proof ? await trial(seed, kind, founder, arm) :
        { seed, kind, founder, arm, success: false, rejection, counts });
    }
  }
  assert.equal(digest(state.table), before);
  const candidate = results.filter(row => row.arm === 'h1r6');
  const rate = candidate.filter(row => row.success).length / candidate.length;
  state.evaluation = { parameterSha256: before, turns, fixtures, trainingFixtures, heldoutFixtures, results, rate,
    gatePassed: turns.every(row => row.success) && fixtures.filter(row => row.proof).length >= 4 && rate >= 0.75, promoted: false };
  persist();
  save('evaluation.json', state.evaluation);
}
