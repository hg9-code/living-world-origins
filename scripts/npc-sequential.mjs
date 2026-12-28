import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

const multistep = process.argv[2] === 'multistep';
const goalStudy = process.argv[2] === 'goal' || multistep;
const variants = ['state-only','reward-only','memory-only','combined'];
const [mode, directory = multistep ? 'runs/h1r8' : goalStudy ? 'runs/h1r7' : 'runs/h1r6', episodeArg = goalStudy ? '48' : '32', intervalArg = '1'] =
  process.argv.slice(goalStudy ? 3 : 2);
assert.ok(['train', 'eval', 'fixtures', 'replay'].includes(mode));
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
const { goalMemory, goalKey, goalReward } = goalStudy ? await vite.ssrLoadModule('/src/training/goal-memory.ts') : {};
const { senseMarker } = goalStudy ? await vite.ssrLoadModule('/src/training/goal-sensor.ts') : {};
const { compactNavigationKey, detourMemory, detourReward } = multistep ? await vite.ssrLoadModule('/src/training/multistep.ts') : {};
const { models, worldOf, authority } = await vite.ssrLoadModule('/src/biosphere/authority.ts');
const { characterShape } = await vite.ssrLoadModule('/src/biosphere/body.ts');
const { navigationMemory } = await vite.ssrLoadModule('/src/training/navigation-memory.ts');
await vite.close();
const q1 = readFileSync('public/models/q1.json', 'utf8');
assert.equal(JSON.parse(q1).sha256, prior.data.base);
const env = await environment(q1);
const sequentialBase = goalStudy ? read('docs/performance/h1r6/sequential-policy.json') : null;
if (sequentialBase) assert.equal(digest(sequentialBase.data), sequentialBase.sha256);
const goalBase = multistep ? read('docs/performance/h1r7/goal-policy.json') : null;
if (goalBase) assert.equal(digest(goalBase.data), goalBase.sha256);
const meta = { id: 'h1r6-sequential', algorithm: 'residual-tabular-1', observation: 'private-motion-1',
  action: 'planet-motor-1', reward: 'local-novelty-1', base: prior.sha256,
  trainSeeds: [73,11], evalSeeds: [5,19], ticks: 40, alpha: 0.26, gamma: 0.94, epsilon: 0.32,
  ...(goalStudy ? { id: 'h1r7-goal-memory', observation: 'local-marker-1', memory: 'private-goal-1',
    reward: 'local-projection-1', sequentialBase: sequentialBase.sha256, schedules: ['G1','G2','G3','G4','G5','G6'] } : {}),
  ...(multistep ? { id: 'h1r8-multistep', observation: 'local-marker-compact-1', memory: 'private-detour-1',
    reward: 'local-detour-1', goalBase: goalBase.sha256, schedules: ['G1','G2','G5','G6','G3','G4'] } : {}) };
const checkpointPath = join(directory, multistep ? 'multistep-policy.json' : goalStudy ? 'goal-policy.json' : 'sequential-policy.json');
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
const persist = () => save(multistep ? 'multistep-policy.json' : goalStudy ? 'goal-policy.json' : 'sequential-policy.json', { data: state, sha256: digest(state) });

async function trial(seed, kind, founder, arm, index = 0, stage = 'G6', training = arm === 'train', recording = mode === 'replay') {
  const t0 = performance.now();
  let actor;
  const open = goalStudy && ['G1','G2','G4'].includes(stage);
  try {
    actor = await env.reset({ seed, world: 'natural11', reserve: true, ticks: meta.ticks, founder, sequential: open ? undefined : kind, movement: open ? 'flat' : undefined, walkwayMetres: open ? 0.8 : 0, reuseInitial: true });
  } catch (error) {
    if (!(error instanceof FixtureError) && !/safe founder habitat/.test(error.message)) throw error;
    return { seed, kind, founder, arm, ...(goalStudy ? { stage } : {}), success: false, fixtureMs: performance.now() - t0,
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
  const cognition = goalStudy ? goalMemory(actor) : null;
  const intervention = multistep && variants.includes(arm);
  const changeState = intervention && ['state-only','combined'].includes(arm);
  const changeReward = intervention && ['reward-only','combined'].includes(arm);
  const changeMemory = intervention && ['memory-only','combined'].includes(arm);
  const detour = intervention ? detourMemory() : null;
  const cueEnabled = goalStudy && (intervention || ['cue','full','h1r7'].includes(arm));
  const recall = goalStudy && (intervention || ['memory','full','h1r7'].includes(arm));
  let pose = goalStudy ? await env.pose() : null;
  const marker = !goalStudy ? null : open ? w.travel(rotateHeading(pose, stage === 'G2' ? (seed % 4 === 1 ? 1 : -1) : stage === 'G4' ? 1 : 0), stage === 'G2' || stage === 'G4' ? 0.3 : 0.75).up :
    stage === 'G5' ? proof.approach.up : proof.goal.up;
  let cue, visits = 0, remembered = 0, visibleTicks = 0, unseen = 0, sensoryMs = 0, memoryMs = 0, encodingMs = 0;
  const keyVisits = {};
  const proposed = [0,0,0,0,0];
  const trace = [];
  let initial, rewardParts, decision, observation;
  if (recording) initial = { pose, hash: (await env.checkpoint()).hash, actor };
  let rewardedArrival = false;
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
    if (goalStudy) {
      const start = performance.now();
      const sample = cueEnabled ? senseMarker(w, pose, marker, stage === 'G4' ? 0.7 : 4) : null;
      cue = cognition.observe(sample, recall);
      sensoryMs += performance.now() - start;
      visibleTicks += Number(cue.status === 'VISIBLE_GOAL');
      remembered += Number(cue.status === 'REMEMBERED_GOAL');
    }
    const output = await env.step(visible => {
      input = visible;
      const started = performance.now();
      const [left, front, right] = visible.locomotion.blocked;
      const inherited = prior.data.models[2][prefix.key(visible)] ?? [0,0,0,0,0];
      let baseline = inherited.slice(0, movementActions.length);
      let action;
      if (arm === 'scripted') action = front ? (!left || right ? 1 : 2) : 0;
      else if (arm === 'h1r4') {
        const values = old.data.models[0][legacy.encode(visible)]?.slice(0, movementActions.length) ?? [0,0,0,0,0];
        action = values.indexOf(Math.max(...values));
      } else if (arm === 'h1r5') action = baseline.indexOf(Math.max(...baseline));
      else {
        const encoderStart = performance.now();
        const motorKey = prefix.key(visible);
        const nativeKey = memory.key(visible, motorKey);
        const baseKey = goalStudy && !recall ? motorKey : nativeKey;
        if (goalStudy && arm === 'h1r6')
          baseline = baseline.map((value, i) => value + (sequentialBase.data.table[nativeKey]?.[i] ?? 0));
        if (cueEnabled && cue.status !== 'UNKNOWN_GOAL' && !front) {
          const sector = Math.round(cue.bearing / (Math.PI / 4));
          const steering = prior.data.models[1][sector ? 'bearing:' + (sector === 4 ? -4 : sector) : 'aligned:0'];
          if (steering) baseline = baseline.map((value, i) => value + 0.45 * cue.confidence * steering[i]);
        }
        const context = cognition?.context();
        let key = goalStudy ? [arm, baseKey, goalKey(cue), Number(recall && context.failed), Number(recall && context.revisited)].join('/') : baseKey;
        if (multistep && arm !== 'h1r6') {
          const priorKey = ['full', nativeKey, goalKey(cue), Number(context.failed), Number(context.revisited)].join('/');
          baseline = baseline.map((value,i) => value + (goalBase.data.table[priorKey]?.[i] ?? 0));
          key = [arm, changeState ? compactNavigationKey(cue, visible.locomotion.blocked, visible.observation.physiology.energy < 0.2) : priorKey,
            changeMemory ? detour.key() : ''].join('|');
        }
        if (goalStudy) {
          encodingMs += performance.now() - encoderStart;
          unseen += Number(!state.table[key]);
          keyVisits[key] = (keyVisits[key] ?? 0) + 1;
          visits++;
        }
        const row = (training ? (state.table[key] ??= [0,0,0,0,0]) : (goalStudy && arm === 'h1r6' ? undefined : state.table[key])) ?? [0,0,0,0,0];
        update(Math.max(...row.map((v,i) => v + baseline[i])));
        const values = row.map((v,i) => v + baseline[i]);
        const explored = training && rng() < meta.epsilon / (1 + index / 32);
        action = explored ? Math.floor(rng() * movementActions.length) : values.indexOf(Math.max(...values));
        if (recording) {
          decision = { key, action: movementActions[action], value: values[action], values, explored, unseen: !state.table[key] };
          observation = { locomotion: visible.locomotion, energy: visible.observation.physiology.energy, cue,
            memory: cognition.snapshot(), routeMemory: memory.diagnostics() };
        }
        transition = { row, action, base: baseline[action] };
        proposed[action]++;
      }
      inferenceMs += performance.now() - started;
      return decodeMovement(movementActions[action]);
    }, (visible, result) => {
      prefix.record(visible, result);
      const reward = memory.record(visible, result);
      if (!goalStudy) return reward;
      const start = performance.now();
      cognition.record(result.diagnostic.headingDelta, result.diagnostic.movedMetres, result.blocked);
      memoryMs += performance.now() - start;
      const motion = result.diagnostic;
      const arrival = !rewardedArrival && cue.status === 'VISIBLE_GOAL' &&
        motion.movedMetres > 0 && cue.metres > 0.14 && cue.metres <= 0.24 &&
        Math.abs(cue.bearing - motion.headingDelta) < 0.4;
      rewardedArrival ||= arrival;
      const scale = cue.status === 'UNKNOWN_GOAL' ? 1 : 0.25;
      rewardParts = { ...Object.fromEntries(Object.entries(memory.diagnostics().components).map(([k,v]) => [k, v * scale])),
        goal: goalReward(cue, motion.movedMetres, motion.headingDelta), arrival: Number(arrival) * 0.35 };
      const previousBlocked = detour?.snapshot().at(-1)?.blocked;
      detour?.record(result);
      if (changeReward) {
        rewardParts = detourReward(rewardParts, cue, previousBlocked && motion.movedMetres > 0);
        return Object.values(rewardParts).reduce((sum,value) => sum + value, 0);
      }
      return reward * scale + rewardParts.goal + rewardParts.arrival;
    });
    ticks++;
    accepted += Number(output.accepted);
    metres += output.diagnostic.movedMetres;
    energy += Math.max(0, input.observation.physiology.energy - output.physiology.energy);
    blocked += Number(output.blocked);
    score += output.reward;
    validationMs += output.diagnostic.validationMs;
    integrationMs += output.integrationMs;
    pose = await env.pose();
    adjusted ||= second && output.diagnostic.headingDelta !== 0;
    if (!open && !second && metres >= 0.25) {
      second = [-1, 0, 1].some(turn => {
        const ray = rotateHeading(pose, turn);
        return terrain.blocked(ray.up, w.travel(ray, 0.1).up, bodyRadius)?.obstacle === proof.second;
      });
    }
    if (goalStudy && (stage !== 'G6' || (second && adjusted && metres >= 0.65)) &&
      w.distance(pose.up, marker) <= 0.18 && blocked <= 3) {
      success = true;
      stepsToGoal ??= ticks;
    }
    if (!goalStudy && second && adjusted && w.distance(pose.up, proof.goal.up) <= 0.19 && metres >= 0.65 && blocked <= 3) {
      success = true;
      stepsToGoal ??= ticks;
    }
    if (recording) trace.push({ tick: ticks, observation, decision, accepted: output.accepted,
      reason: output.diagnostic.reason ?? null, displacement: output.diagnostic.movedMetres, yaw: output.diagnostic.headingDelta,
      energy: input.observation.physiology.energy - output.physiology.energy, reward: output.reward, rewardParts,
      audit: { pose, distance: w.distance(pose.up, marker), second, adjusted, success, hash: (await env.checkpoint()).hash } });
    if (goalStudy && !training && arm === 'h1r6' && ticks <= 40) trace.push({
      tick: ticks, cue, selected: transition?.action, headingDelta: output.diagnostic.headingDelta,
      moved: output.diagnostic.movedMetres, blocked: output.blocked, reward: output.reward,
      terminated: output.terminated, truncated: output.truncated,
    });
    if (training) previous = { ...transition, reward: output.reward };
    if (output.truncated || output.terminated) update(0);
  }
  const obstaclePosition = (point, id) =>
    terrain.flora?.solids(point, 4).find(solid => solid.id === id)?.up;
  return { seed, kind, founder, arm, success, second, adjusted, stepsToGoal, ticks, accepted, metres, energy, blocked, updates, score,
    ...(goalStudy ? { stage, visibleTicks, remembered, unseen, visits, keyVisits, proposed, sensoryMs, memoryMs, encodingMs, trace, detour: detour?.snapshot(), memory: cognition.snapshot() } : {}),
    ...(mode === 'replay' ? { finalHash: (await env.checkpoint()).hash } : {}),
    ...(recording ? { initial, audit: { goal: marker, first: proof.first, second: proof.second, encounter: proof.approach.up,
      firstPosition: obstaclePosition(initial.pose.up, proof.first), secondPosition: obstaclePosition(proof.approach.up, proof.second),
      initialDistance: w.distance(initial.pose.up, marker) } } : {}),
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
    const round = Math.floor(index / (multistep ? 4 : 3));
    const item = goalStudy
      ? cases[(round % 2) * sequentialKinds.length + Math.floor(round / 2) % sequentialKinds.length]
      : cases[index % cases.length];
    const stage = goalStudy ? meta.schedules[Math.min(multistep ? 3 : 5, Math.floor(round / 2))] : 'G6';
    const result = await trial(item.seed, item.kind, item.founder,
      multistep ? variants[index % 4] : goalStudy ? ['cue','memory','full'][index % 3] : item.arm, index, stage, true);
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
    for (const arm of multistep ? ['h1r6','h1r7',...variants] : goalStudy ? ['h1r6','cue','memory','full'] : ['scripted', 'h1r4', 'h1r5', 'h1r6']) {
      results.push(verified.proof ? await trial(seed, kind, founder, arm) :
        { seed, kind, founder, arm, ...(goalStudy ? { stage: 'G6' } : {}), success: false, rejection, counts });
    }
  }
  if (goalStudy && !multistep) for (const seed of meta.evalSeeds) for (const stage of ['G1','G2','G3','G4','G5'])
    for (const arm of ['h1r6','cue','memory','full'])
      results.push(await trial(seed, 'O3-A', seed % 6, arm, 0, stage));
  assert.equal(digest(state.table), before);
  const candidate = results.filter(row => row.arm === (multistep ? 'combined' : goalStudy ? 'full' : 'h1r6') && (!goalStudy || row.stage === 'G6'));
  const rate = candidate.filter(row => row.success).length / candidate.length;
  state.evaluation = { parameterSha256: before, turns, fixtures, trainingFixtures, heldoutFixtures, results, rate,
    gatePassed: turns.every(row => row.success) && fixtures.filter(row => row.proof).length >= 4 && rate >= 0.75, promoted: false };
  persist();
  save('evaluation.json', state.evaluation);
}

if (mode === 'replay') {
  assert.ok(goalStudy && existsSync(checkpointPath), 'Use a goal checkpoint');
  const before = digest(state.table);
  const records = [];
  const replayCases = multistep ? [...study(meta.trainSeeds, ['combined'], 1), ...study(meta.evalSeeds, ['combined'])] : study(meta.trainSeeds, ['full'], 1);
  for (const item of replayCases) {
    const record = await trial(item.seed, item.kind, item.founder, item.arm);
    if (!record.rejection) {
      const repeated = await trial(item.seed, item.kind, item.founder, item.arm);
      assert.deepEqual(repeated.trace, record.trace, 'Committed replay mismatch');
      assert.deepEqual(repeated.initial, record.initial);
      const control = await trial(item.seed, item.kind, item.founder, item.arm, 0, 'G6', false, false);
      assert.equal(control.finalHash, record.finalHash, 'Recorder must not change committed state');
      record.controlWallMs = control.wallMs;
      record.replayWallMs = repeated.wallMs;
    }
    records.push(record);
    console.log(item.seed, item.kind, record.rejection ?? 'replayed');
  }
  assert.equal(digest(state.table), before);
  const data = { schema: 'o3-ticks-1', policy: state.meta, checkpointHash: digest(state), parameters: before, records };
  save('replay.json', { data, sha256: digest(data) });
}
