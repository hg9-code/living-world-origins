import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';

import { recoveryController } from './recovery-controller.mjs';

import { affordanceStudy, featureWidth, predictiveArms } from './affordance-study.mjs';

import { distillationStudy, studentCheckpoint } from './distillation-study.mjs';

import { daggerStudy } from './dagger-study.mjs';

import { recoveryStudy15 } from './recovery-study.mjs';

const robust = process.argv[2] === 'robust';
const dagger = process.argv[2] === 'dagger' || robust;
const distill = process.argv[2] === 'distillation' || dagger;
const predictionStudy = process.argv[2] === 'affordance' || distill;
const actionStudy = process.argv[2] === 'action-recovery' || predictionStudy;
const beliefStudy = process.argv[2] === 'belief' || actionStudy;
const recoveryStudy = process.argv[2] === 'recovery' || beliefStudy;
const multistep = process.argv[2] === 'multistep' || recoveryStudy;
const goalStudy = process.argv[2] === 'goal' || multistep;
const recoveryArms = ['recovery-only', 'hierarchy-only', 'recovery-hierarchy'];
const variants = ['state-only','reward-only','memory-only','combined'];
const [mode, directory = robust ? 'runs/h1r15' : dagger ? 'runs/h1r14' : distill ? 'runs/h1r13' : predictionStudy ? 'runs/h1r12' : actionStudy ? 'runs/h1r11' : beliefStudy ? 'runs/h1r10' : recoveryStudy ? 'runs/h1r9' : multistep ? 'runs/h1r8' : goalStudy ? 'runs/h1r7' : 'runs/h1r6', episodeArg = dagger ? '2' : goalStudy ? '48' : '32', intervalArg = dagger ? '80' : '1', tickArg = dagger ? '32' : '40', widthArg = dagger ? '32' : '24', headWeightArg = '1,1,1,2,0.35,1'] =
  process.argv.slice(goalStudy ? 3 : 2);
assert.ok((robust ? ['audit','run','verify','recovery-eval'] : dagger ? ['run','verify','fit-affordance'] : distill ? ['audit', 'collect', 'train', 'eval'] : predictionStudy ? ['collect', 'fit', 'train', 'eval'] : actionStudy ? ['train', 'eval', 'diagnose'] : beliefStudy ? ['train', 'eval'] : recoveryStudy ? ['train', 'eval', 'replicate'] : ['train', 'eval', 'fixtures', 'replay']).includes(mode));
const episodes = Number(episodeArg);
const interval = Number(intervalArg);
assert.ok(Number.isSafeInteger(interval) && interval > 0 && interval <= 10000);
assert.ok(Number.isSafeInteger(episodes) && episodes > 0 && episodes <= 10000);
const tickBudget = Number(tickArg);
const width = Number(widthArg);
assert.ok(Number.isSafeInteger(tickBudget) && tickBudget >= 16 && tickBudget <= 200);
assert.ok(Number.isSafeInteger(width) && width >= 4 && width <= 64);
const headWeights = predictionStudy ? headWeightArg.split(',').map(Number) : [];
if (predictionStudy) assert.ok(headWeights.length === 6 && headWeights.every(w => Number.isFinite(w) && w >= 0) &&
  headWeights.some(w => w > 0), 'Invalid affordance head weights');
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
const { HabitatError } = await vite.ssrLoadModule('/src/biosphere/habitat.ts');
const { sequentialKinds, FixtureError, rotateHeading } = await vite.ssrLoadModule('/src/training/sequential-fixture.ts');
const { decodeMovement, movementActions, movementTask } = await vite.ssrLoadModule('/src/training/movement.ts');
const { turningTask } = await vite.ssrLoadModule('/src/training/turning.ts');
const { random } = await vite.ssrLoadModule('/src/rl/policy.ts');
const { goalMemory, goalKey, goalReward } = goalStudy ? await vite.ssrLoadModule('/src/training/goal-memory.ts') : {};
const { senseMarker } = goalStudy ? await vite.ssrLoadModule('/src/training/goal-sensor.ts') : {};
const { compactNavigationKey, detourMemory, detourReward } = multistep ? await vite.ssrLoadModule('/src/training/multistep.ts') : {};
const recoveryApi = recoveryStudy ? await vite.ssrLoadModule('/src/training/goal-recovery.ts') : null;
const beliefApi = beliefStudy ? await vite.ssrLoadModule('/src/training/belief-navigation.ts') : null;
const actionApi = actionStudy ? await vite.ssrLoadModule('/src/training/action-recovery.ts') : null;
const actionArms = actionStudy ? Object.keys(actionApi.recoveryVariants) : [];
const affordanceApi = predictionStudy ? await vite.ssrLoadModule('/src/training/affordance-model.ts') : null;
const actionBaselines = ['h1r8', 'r10-local', 'r10-hmm'];
const { models, worldOf, authority } = await vite.ssrLoadModule('/src/biosphere/authority.ts');
const { characterShape } = await vite.ssrLoadModule('/src/biosphere/body.ts');
const { navigationMemory } = await vite.ssrLoadModule('/src/training/navigation-memory.ts');
const distillPolicy = distill ? await vite.ssrLoadModule('/src/npc/learning/distillation/policy.ts') : null;
const distillDataset = distill ? await vite.ssrLoadModule('/src/npc/learning/distillation/dataset.ts') : null;
const distillApi = distill ? { ...distillPolicy, ...distillDataset, actionNames: movementActions } : null;
const compassApi = dagger ? await vite.ssrLoadModule('/src/npc/learning/distillation/compass.ts') : null;
const confusionApi = dagger ? await vite.ssrLoadModule('/src/npc/learning/distillation/confusion.ts') : null;
const daggerData = dagger ? await vite.ssrLoadModule('/src/npc/learning/distillation/dagger-data.ts') : null;
const neural = dagger ? await vite.ssrLoadModule('/src/training/double-dqn.ts') : null;
await vite.close();
const q1 = readFileSync('public/models/q1.json', 'utf8');
assert.equal(JSON.parse(q1).sha256, prior.data.base);
const env = await environment(q1);
const sequentialBase = goalStudy ? read('docs/performance/h1r6/sequential-policy.json') : null;
if (sequentialBase) assert.equal(digest(sequentialBase.data), sequentialBase.sha256);
const goalBase = multistep ? read('docs/performance/h1r7/goal-policy.json') : null;
if (goalBase) assert.equal(digest(goalBase.data), goalBase.sha256);
const recoveryBase = recoveryStudy ? read('docs/performance/h1r8/multistep-policy.json') : null;
if (recoveryBase) assert.equal(digest(recoveryBase.data), recoveryBase.sha256);
const hierarchicalBase = beliefStudy ? read('docs/performance/h1r9/goal-recovery-policy.json') : null;
if (hierarchicalBase) assert.equal(digest(hierarchicalBase.data), hierarchicalBase.sha256);
const beliefBase = actionStudy ? read('docs/performance/h1r10/hmm-ddqn-policy.json') : null;
if (beliefBase) assert.equal(digest(beliefBase.data), beliefBase.sha256);
const actionBase = predictionStudy ? read('docs/performance/h1r11/action-recovery-policy.json') : null;
if (actionBase) assert.equal(digest(actionBase.data), actionBase.sha256);
const affordanceBase = distill ? read('docs/performance/h1r12/affordance-policy.json') : null;
if (affordanceBase) {
  assert.equal(digest(affordanceBase.data), affordanceBase.sha256);
  assert.equal(digest(affordanceBase.data.predictor.model), affordanceBase.data.evaluation.predictorSha256);
}
const student = distill && (mode === 'train' || mode === 'eval') && existsSync(join(directory, 'student.json')) ?
  studentCheckpoint(join(directory, 'student.json'), read, distillApi, width) : null;
const meta = { id: 'h1r6-sequential', algorithm: 'residual-tabular-1', observation: 'private-motion-1',
  action: 'planet-motor-1', reward: 'local-novelty-1', base: prior.sha256,
  trainSeeds: [73,11], evalSeeds: [5,19], ticks: 40, alpha: 0.26, gamma: 0.94, epsilon: 0.32,
  ...(goalStudy ? { id: 'h1r7-goal-memory', observation: 'local-marker-1', memory: 'private-goal-1',
    reward: 'local-projection-1', sequentialBase: sequentialBase.sha256, schedules: ['G1','G2','G3','G4','G5','G6'] } : {}),
  ...(multistep ? { id: 'h1r8-multistep', observation: 'local-marker-compact-1', memory: 'private-detour-1',
    reward: 'local-detour-1', goalBase: goalBase.sha256, schedules: ['G1','G2','G5','G6','G3','G4'] } : {}),
  ...(recoveryStudy ? { id: 'h1r9-goal-recovery', algorithm: 'residual-options-1', observation: 'egocentric-recovery-1',
    memory: 'private-recovery-1', skill: 'bounded-options-1', reward: 'local-stop-1', epsilon: 0.42,
    recoveryBase: recoveryBase.sha256, evalSeeds: [29, 41], validationSeeds: [83, 97],
    schedules: ['R1','R2','R3','R4','R5','R6','R7'] } : {}),
  ...(beliefStudy ? { id: 'h1r10-v1', algorithm: 'double-dqn-1', observation: 'local-nav-vector-1',
    belief: 'action-navigation-belief-1', reward: 'local-idling-1', ticks: tickBudget, width,
    hierarchicalBase: hierarchicalBase.sha256, evalSeeds: [53, 67],
    schedules: ['R1', 'R2', 'R3', 'G6', 'R6', 'R7'] } : {}),
  ...(actionStudy ? { id: 'h1r11-v1', beliefBase: beliefBase.sha256, variants: actionApi.recoveryVariants,
    schedules: ['R1', 'R2', 'R3', 'G6'], thresholds: [0.9, 0.75, 0.75, 0.75] } : {}),
  ...(predictionStudy ? { id: 'h1r12-v1', affordance: affordanceApi.affordanceSchema, features: predictiveArms,
    actionBase: actionBase.sha256, headWeights,
    schedules: ['R1','R2','G6'], thresholds: [0.9, 0.75, 0.75] } : {}) };
const policyFile = predictionStudy ? 'affordance-policy.json' : actionStudy ? 'action-recovery-policy.json' : beliefStudy ? 'hmm-ddqn-policy.json' : recoveryStudy ? 'goal-recovery-policy.json' : multistep ? 'multistep-policy.json' :
  goalStudy ? 'goal-policy.json' : 'sequential-policy.json';
const checkpointPath = join(directory, policyFile);
let state = { meta, table: {}, training: [], evaluation: null };
if (existsSync(checkpointPath)) {
  const payload = read(checkpointPath);
  assert.equal(digest(payload.data), payload.sha256, 'Checkpoint checksum');
  assert.deepEqual(payload.data.meta, meta);
  assert.ok(Array.isArray(payload.data.training));
  assert.ok(Object.values(payload.data.table).every(row =>
    Array.isArray(row) && (row.length === movementActions.length || recoveryStudy && row.length === recoveryApi.navigationSkills.length) && row.every(Number.isFinite)));
  if (beliefStudy) {
    assert.deepEqual(Object.keys(payload.data.models), predictionStudy ? Object.keys(predictiveArms) : actionStudy ? actionArms : beliefApi.beliefArms);
    for (const [arm, model] of Object.entries(payload.data.models))
      beliefApi.validateArm(model, width, meta.trainSeeds, meta.id, predictionStudy ? featureWidth(predictiveArms[arm]) : undefined);
    if (predictionStudy && payload.data.predictor) affordanceApi.validateAffordance(payload.data.predictor.model);
  }
  state = payload.data;
} else assert.ok(distill || !['eval','replicate'].includes(mode), 'Train before evaluating');
if (beliefStudy && !distill && !state.models) {
  const names = predictionStudy ? Object.keys(predictiveArms) : actionStudy ? actionArms : beliefApi.beliefArms;
  state.models = Object.fromEntries(names.map(arm => {
    const model = beliefApi.newArm(width, random(997), actionApi?.recoveryVariants[arm]?.neutralBiases,
      predictionStudy ? featureWidth(predictiveArms[arm]) : undefined);
    if (predictionStudy) model.hmm = structuredClone(beliefBase.data.models['hmm-ddqn'].hmm);
    return [arm, model];
  }));
}
const persist = () => save(policyFile, { data: state, sha256: digest(state) });

const uninhabitable = new Map();

async function trial(seed, kind, founder, arm, index = 0, stage = 'G6', training = arm === 'train', recording = mode === 'replay', setup) {
  const t0 = performance.now();
  let actor;
  const family = robust ? setup?.family : undefined;
  const recoveryFixture = family === 'blocked' || family === 'pocket';
  const open = goalStudy && ['G1','G2','G4','R1'].includes(stage);
  try {
    if (uninhabitable.has(seed)) throw uninhabitable.get(seed);
    actor = await env.reset({ seed, world: 'natural11', reserve: true, ticks: meta.ticks, founder, sequential: open ? undefined : kind, recovery: recoveryFixture ? family : undefined, movement: open && !recoveryFixture ? 'flat' : undefined, walkwayMetres: open ? 0.8 : 0, reuseInitial: true });
  } catch (error) {
    if (error instanceof HabitatError) {
      uninhabitable.set(seed, error);
      return { seed, kind, founder, arm, ...(goalStudy ? { stage } : {}), success: false,
        fixtureMs: performance.now() - t0, rejection: 'INVALID_WORLD_HABITAT', habitat: error.report };
    }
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
    if (beliefStudy && commands.length > meta.ticks) return { seed, kind, founder, fixtureMs,
      rejection: 'FIXTURE_EXCEEDS_HORIZON', requiredTicks: commands.length };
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
  const recoveryWitness = recoveryFixture ? env.recoveryProof() : undefined;
  if (recoveryWitness && arm === 'recovery-witness') {
    const initial = await env.pose();
    const forward = await env.step(() => 'move');
    if (!forward.blocked || forward.diagnostic.movedMetres > 1e-6)
      return { rejection: 'INVALID_BLOCK_WITNESS', fixtureMs };
    const { turn, steps, goal } = recoveryWitness;
    for (let i=0;i<Math.abs(turn);i++) {
      if (!(await env.step(() => turn>0?'left':'right')).accepted) return { rejection:'INVALID_TURN_WITNESS',fixtureMs };
    }
    for (let i=0;i<steps;i++) {
      const moved=await env.step(() => 'move');
      if (!moved.accepted || moved.blocked) return { rejection:'INVALID_EXIT_WITNESS',fixtureMs };
    }
    return { fixtureMs, initial, marker:goal.up, proof:w.distance((await env.pose()).up,goal.up)<0.001, geometry:recoveryWitness };
  }
  const prefix = turningTask(null);
  const legacy = movementTask(0, 1);
  const memory = navigationMemory();
  const scheduleIndex = actionStudy && training ? index - index % (predictionStudy ? Object.keys(predictiveArms).length : actionArms.length) : index;
  const rng = random(seed + scheduleIndex * 1307);
  let metres = 0, energy = 0, blocked = 0, ticks = 0, updates = 0, accepted = 0, score = 0;
  let validationMs = 0, integrationMs = 0, inferenceMs = 0, second = false, success = false;
  let previous, transition, adjusted = false, stepsToGoal = null;
  const terrain = authority(w);
  const bodyRadius = characterShape(actor).radius;
  const cognition = goalStudy ? goalMemory(actor) : null;
  const r12Predictive = distill && arm === 'r12-predictive';
  const featureMode = r12Predictive ? 'combined' : predictionStudy ? predictiveArms[arm] : undefined;
  const teacherDecisions = [];
  const compassController = dagger ? setup?.controller : undefined;
  const teacherArm = distill && (arm === 'teacher' || arm.startsWith('teacher-no-'));
  const studentArm = distill && arm === 'student';
  const frozenPredictor = distill ? affordanceBase.data.predictor.model : state.predictor?.model;
  const teacher = teacherArm ? distillApi.teacherPolicy(frozenPredictor, arm === 'teacher' ? 'full' : arm.slice(8)) : null;
  const frozenStudent = studentArm ? distillApi.studentPolicy(student.best.model) : null;
  const collecting = predictionStudy && arm === 'collector';
  const heuristic = predictionStudy && arm === 'affordance-only';
  const h1r11 = predictionStudy && arm === 'r11-hmm';
  const strategy = featureMode ? { ...actionApi.recoveryVariants['aligned-hmm'], noHMM: arm === 'predictive-no-hmm' } :
    h1r11 ? actionApi.recoveryVariants['aligned-hmm'] : actionStudy ? actionApi.recoveryVariants[arm] : undefined;
  const historical = actionStudy && (arm === 'r10-local' || arm === 'r10-hmm') ?
    arm === 'r10-local' ? 'ddqn-local' : 'hmm-ddqn' : null;
  const beliefArm = beliefStudy && (beliefApi.beliefArms.includes(arm) || strategy || historical || collecting || heuristic || teacherArm || studentArm || compassController);
  const learner = r12Predictive ? affordanceBase.data.models.predictive : h1r11 ? actionBase.data.models['aligned-hmm'] : historical ? beliefBase.data.models[historical] :
    collecting || heuristic || teacherArm || studentArm || compassController ? beliefBase.data.models['hmm-ddqn'] : state.models?.[arm];
  const experimentalRecovery = recoveryStudy && recoveryArms.includes(arm);
  const beliefAgent = beliefArm ? beliefApi.beliefNavigator(historical ?? (strategy ? 'hmm-ddqn' : arm), learner, {
    train: training, seed, rng, episode: index,
    epsilon: strategy ? actionApi.explorationRate(scheduleIndex, strategy) : Math.max(0.1, 0.45 / (1 + index / 48)),
    variant: strategy, diagnostics: actionStudy && !predictionStudy,
    collect: collecting, policyVersion: featureMode ? meta.id : undefined, freezeHMM: Boolean(featureMode),
    predictive: featureMode && featureMode !== 'none' ?
      x => affordanceApi.predictiveFeatures(frozenPredictor, x, featureMode) : undefined,
    score: compassController ? x => compassController(distillApi.localInput(x), compass, tickSample) : teacher ? x => {
      const input = distillApi.localInput(x);
      const decision = teacher.predict(input);
      if (mode === 'collect') teacherDecisions.push({ input, decision });
      return decision.actionScores;
    } : frozenStudent ? x => frozenStudent.predict(distillApi.localInput(x)).actionProbabilities : heuristic ? (x, cue) => movementActions.map((_, action) => {
      const [accept, blocked, , , energyCost, progress] = affordanceApi.predictOutcome(state.predictor.model, x, action);
      return 4 * progress + 0.3 * accept - 0.45 * blocked - energyCost +
        (action === 3 && cue.status === 'VISIBLE_GOAL' && cue.metres <= 0.15 ? 1 : 0) -
        (action >= 3 ? 0.1 : 0);
    }) : undefined,
  }) : null;
  const navigator = experimentalRecovery ? recoveryController(recoveryApi, {
    arm, table: beliefStudy ? hierarchicalBase.data.table : state.table, training, rng, alpha: meta.alpha, gamma: meta.gamma, epsilon: meta.epsilon / (1 + index / 32),
  }) : null;
  const inheritedCombined = recoveryStudy && (arm === 'h1r8' || experimentalRecovery || beliefArm);
  const intervention = multistep && (variants.includes(arm) || inheritedCombined);
  const changeState = intervention && (['state-only','combined'].includes(arm) || inheritedCombined);
  const changeReward = intervention && (['reward-only','combined'].includes(arm) || inheritedCombined);
  const changeMemory = intervention && (['memory-only','combined'].includes(arm) || inheritedCombined);
  const detour = intervention ? detourMemory() : null;
  const cueEnabled = goalStudy && (intervention || ['cue','full','h1r7'].includes(arm));
  const recall = goalStudy && (intervention || ['memory','full','h1r7'].includes(arm));
  let pose = goalStudy ? await env.pose() : null;
  const compassTracker = compassController ? compassApi.navigationCompass(pose) : null;
  let compass, tickSample, lastMotor, compassMs = 0;
  const marker = recoveryWitness ? recoveryWitness.goal.up : !goalStudy ? null : open ? w.travel(rotateHeading(pose, setup?.turn ?? (['R1','G2'].includes(stage) ? (seed % 4 === 1 ? 1 : -1) : stage === 'G4' ? 1 : 0)), setup?.distance ?? (['R1','G2','G4'].includes(stage) ? 0.3 : 0.75)).up :
    ['G5','R3'].includes(stage) ? proof.approach.up : proof.goal.up;
  const scenarioAudit = robust ? { pose, actor, marker, initialDistance:w.distance(pose.up,marker) } : undefined;
  if (robust && arm === 'r1-witness') {
    const turn = await env.step(() => setup.turn>0?'left':'right');
    if (!turn.accepted) return { scenarioAudit, fixtureMs, rejection:'INVALID_TURN_WITNESS' };
    for(let i=0;i<Math.round(setup.distance/0.1);i++) {
      const move = await env.step(()=>'move');
      if (!move.accepted || move.blocked) return { scenarioAudit, fixtureMs, rejection:'INVALID_R1_ROUTE_WITNESS' };
    }
    const end=await env.pose();
    const visible=senseMarker(w,end,marker);
    const stop=await env.step(()=>'stop');
    return { scenarioAudit, fixtureMs, proof:stop.accepted && !!visible && w.distance(end.up,marker)<=0.18,
      finalDistance:w.distance(end.up,marker) };
  }
  let cue, visits = 0, remembered = 0, visibleTicks = 0, unseen = 0, sensoryMs = 0, memoryMs = 0, encodingMs = 0;
  const keyVisits = {};
  const proposed = [0,0,0,0,0];
  const trace = [];
  const motorAudit = [];
  const goalDistances = [];
  let initial, rewardParts, decision, observation, localRecovery, localBelief;
  let encounteredTick, adjustedTick, reacquired = 0, postEncounterRecall = 0, afterInitialLoss = false;
  let arrivedAfterReacquisition = false, recalledAfterLoss = false, previousCue, stopCount = 0, stoppedAt = null, closestAfterTurn = null, distanceAfterTurn = null;
  if (recording) initial = { pose, hash: (await env.checkpoint()).hash, actor };
  let rewardedArrival = false, rewardedStop = false, idleCount = 0;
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
      const sample = cueEnabled ? senseMarker(w, pose, marker, ['G4','R4'].includes(stage) ? 0.7 : 4) : null;
      cue = cognition.observe(sample, recall);
      sensoryMs += performance.now() - start;
      if (cue.status !== 'VISIBLE_GOAL' && previousCue === 'VISIBLE_GOAL') afterInitialLoss = true;
      recalledAfterLoss ||= afterInitialLoss && cue.status === 'VISIBLE_GOAL';
      if (previousCue && previousCue !== 'VISIBLE_GOAL' && cue.status === 'VISIBLE_GOAL' && adjusted) reacquired++;
      if (adjusted && cue.status === 'REMEMBERED_GOAL') postEncounterRecall++;
      previousCue = cue.status;
      visibleTicks += Number(cue.status === 'VISIBLE_GOAL');
      remembered += Number(cue.status === 'REMEMBERED_GOAL');
    }
    if (compassTracker) {
      const start = performance.now();
      compass = compassTracker.sample(pose, terrain.relief.surfaceNormal(pose.up, w.radius), cue,
        lastMotor && { metres: lastMotor.diagnostic.movedMetres, accepted: lastMotor.accepted, seconds: 1 });
      compassMs += performance.now() - start;
      tickSample = { tick: ticks + 1, goalVisible: compass.goalVisible, goalRemembered: compass.goalRemembered };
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
          key = [inheritedCombined ? 'combined' : arm, changeState ? compactNavigationKey(cue, visible.locomotion.blocked, visible.observation.physiology.energy < 0.2) : priorKey,
            changeMemory ? detour.key() : ''].join('|');
        }
        if (inheritedCombined) {
          baseline = baseline.map((value, i) => value + (recoveryBase.data.table[key]?.[i] ?? 0));
          localRecovery = { cue, blocked: visible.locomotion.blocked,
            lowEnergy: visible.observation.physiology.energy < 0.2, failedBearing: context.failed };
          encodingMs += performance.now() - encoderStart;
          if (beliefAgent) {
            localBelief = { cue, blocked: localRecovery.blocked, energy: visible.observation.physiology.energy,
              slope: visible.locomotion.slope, failed: context.failed, revisited: context.revisited };
            action = beliefAgent.pick(localBelief);
          } else if (navigator) action = navigator.pick(localRecovery, baseline);
          else action = baseline.indexOf(Math.max(...baseline));
          proposed[action]++;
          inferenceMs += performance.now() - started;
          return decodeMovement(movementActions[action]);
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
        const baseReward = Object.values(rewardParts).reduce((sum,value) => sum + value, 0);
        if (beliefStudy) {
          const shared = { ...rewardParts, idle: (proposed[3] + proposed[4]) > idleCount &&
            visible.observation.physiology.energy >= 0.2 && !(cue.status === 'VISIBLE_GOAL' && cue.metres <= 0.15) ? -0.22 : 0,
            stop: proposed[3] > stopCount && cue.status === 'VISIBLE_GOAL' && cue.metres <= 0.15 &&
              !result.blocked && !rewardedStop ? 1 : 0 };
          rewardedStop ||= shared.stop > 0;
          idleCount = proposed[3] + proposed[4];
          if (beliefAgent) {
            const recovered = beliefAgent.record(localBelief, result, baseReward, rewardParts, collecting ?
              { accepted: result.accepted, energy: visible.observation.physiology.energy - result.physiology.energy } : undefined);
            rewardParts = recovered.parts;
            return recovered.reward;
          }
          navigator?.record(localRecovery, result, baseReward, rewardParts);
          rewardParts = shared;
          return Object.values(shared).reduce((sum, value) => sum + value, 0);
        }
        if (!navigator) return baseReward;
        const recovered = navigator.record(localRecovery, result, baseReward, rewardParts);
        rewardParts = recovered.parts;
        return recovered.reward;
      }
      return reward * scale + rewardParts.goal + rewardParts.arrival;
    });
    lastMotor = output;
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
    if (goalStudy && (!['G6','R5','R6','R7'].includes(stage) || (second && adjusted && metres >= 0.65)) &&
      w.distance(pose.up, marker) <= 0.18 && blocked <= 3) {
      success = true;
      stepsToGoal ??= ticks;
      arrivedAfterReacquisition ||= recalledAfterLoss;
    }
    if (!goalStudy && second && adjusted && w.distance(pose.up, proof.goal.up) <= 0.19 && metres >= 0.65 && blocked <= 3) {
      success = true;
      stepsToGoal ??= ticks;
    }
    if (recoveryStudy) {
      const goalDistance = w.distance(pose.up, marker);
      if (actionStudy) {
        goalDistances.push(goalDistance);
        motorAudit.push({ accepted: output.accepted, reason: output.diagnostic.reason, moved: output.diagnostic.movedMetres,
          headingDelta: output.diagnostic.headingDelta, energy: input.observation.physiology.energy - output.physiology.energy,
          reward: output.reward, rewardParts, ...(distill ? { blocked: output.blocked, done: output.truncated || output.terminated } : {}) });
        arrivedAfterReacquisition ||= recalledAfterLoss && goalDistance <= 0.18 && blocked <= 3;
      }
      if (second) encounteredTick ??= ticks;
      if (adjusted) {
        adjustedTick ??= ticks;
        distanceAfterTurn ??= goalDistance;
        closestAfterTurn = Math.min(closestAfterTurn ?? goalDistance, goalDistance);
      }
      if (output.accepted && output.diagnostic.movedMetres === 0 &&
        goalDistance <= 0.18 && cue.status === 'VISIBLE_GOAL' && proposed[3] > stopCount) stoppedAt ??= ticks;
      stopCount = proposed[3];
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
    if (training && !navigator && !beliefAgent) previous = { ...transition, reward: output.reward };
    if (output.truncated || output.terminated) {
      if (beliefAgent) {
        const terminal = cognition.observe(senseMarker(w, pose, marker), recall);
        beliefAgent.finish(terminal);
      }
      else if (navigator) navigator.finish();
      else update(0);
    }
  }
  const obstaclePosition = (point, id) =>
    terrain.flora?.solids(point, 4).find(solid => solid.id === id)?.up;
  return { seed, kind, founder, arm, success, second, adjusted, stepsToGoal, ticks, accepted, metres, energy, blocked, updates, score,
    ...(goalStudy ? { stage, visibleTicks, remembered, unseen, visits, keyVisits, proposed, sensoryMs, memoryMs, encodingMs, trace, detour: detour?.snapshot(), memory: cognition.snapshot() } : {}),
    ...(mode === 'replay' ? { finalHash: (await env.checkpoint()).hash } : {}),
    ...(recording ? { initial, audit: { goal: marker, first: proof.first, second: proof.second, encounter: proof.approach.up,
      firstPosition: obstaclePosition(initial.pose.up, proof.first), secondPosition: obstaclePosition(proof.approach.up, proof.second),
      initialDistance: w.distance(initial.pose.up, marker) } } : {}),
    ...(recoveryStudy ? { recovery: { encounteredTick, adjustedTick, reacquired, postEncounterRecall, stoppedAt,
      afterInitialLoss, recalledAfterLoss, ...(beliefStudy ? { arrivedAfterReacquisition } : {}), distanceAfterTurn, closestAfterTurn, finalDistance: w.distance(pose.up, marker),
      ...navigator?.metrics() } } : {}),
    ...(beliefAgent ? { belief: beliefAgent.metrics() } : {}),
    ...(distill && teacherArm && mode === 'collect' ? { teacherDecisions } : {}),
    ...(actionStudy ? { goalDistances, motorAudit } : {}),
    ...(compassController ? { compassMs } : {}),
    ...(robust ? { scenarioAudit } : {}),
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
if (robust) await recoveryStudy15({ directory, mode, meta, trial, retention, save, read, api:distillApi, neural,
  random, compassApi, confusionApi, predictor:affordanceBase.data.predictor.model });
if (dagger && !robust) await daggerStudy({ mode, directory, meta, budget: episodes, epochs: interval, trial, retention, save, read,
  api: distillApi, predictor: affordanceBase.data.predictor.model, sourceDigest: affordanceBase.sha256,
  random, neural, compassApi, confusionApi, daggerData, affordanceApi });
if (distill && !dagger) await distillationStudy({ mode, directory, meta, budget: episodes, interval, trial, retention, save, read,
  api: distillApi, predictor: affordanceBase.data.predictor.model, sourceDigest: affordanceBase.sha256, random, student });

if (predictionStudy && !distill) await affordanceStudy({ mode, directory, meta, episodes, interval, trial, retention,
  state, persist, save, read, digest, random, api: affordanceApi });

if (mode === 'fixtures') save('fixtures.json', await cohort(study(meta.trainSeeds, ['fixture'], 1)));
if (actionStudy && mode === 'diagnose') {
  const results = [
    await trial(83, 'O3-A', 83 % 6, 'r10-hmm', 0, 'R1'),
    await trial(53, 'O3-A', 53 % 6, 'r10-hmm'),
  ];
  save('diagnosis.json', results);
}
if (actionStudy && !predictionStudy && mode === 'train') {
  const start = performance.now(), cpu = process.cpuUsage();
  state.curriculum ??= [];
  state.retention ??= await retention();
  assert.ok(state.retention.every(row => row.success), 'Inherited motor gate failed');
  const arms = actionArms.length;
  assert.ok(episodes >= state.training.length, 'Episode budget below checkpoint');
  for (let index = state.training.length; index < episodes; index++) {
    const passed = state.curriculum.filter(row => row.passed).length;
    if (passed >= meta.schedules.length) break;
    const stage = meta.schedules[passed];
    const round = Math.floor(index / arms);
    const seed = meta.trainSeeds[round % meta.trainSeeds.length];
    const kind = sequentialKinds[Math.floor(round / 2) % sequentialKinds.length];
    const arm = actionArms[index % arms];
    const row = await trial(seed, kind, seed % 6, arm, index, stage, true);
    state.training.push(row);
    state.evaluation = null;
    console.log(index + 1, stage, arm, row.ticks ?? row.rejection, Number(row.success));
    if ((index + 1) % (arms * 2) === 0) {
      const checks = [];
      for (const validationSeed of meta.validationSeeds) {
        const trialResult = await trial(validationSeed, 'O3-A', validationSeed % 6, 'aligned-hmm', 0, stage);
        checks.push({ seed: validationSeed, rejection: trialResult.rejection,
          success: actionGate(trialResult, stage) });
      }
      state.curriculum.push({ stage, after: index + 1, checks,
        passed: checks.filter(row => row.success).length / checks.length >= meta.thresholds[passed] });
      console.log('gate', JSON.stringify(state.curriculum.at(-1)));
      persist();
    } else if ((index + 1) % interval === 0) persist();
  }
  persist();
  save('profile-' + episodes + '.json', { wallMs: performance.now() - start,
    cpu: process.cpuUsage(cpu), peakRssKiB: process.resourceUsage().maxRSS });
}

function actionGate(row, stage) {
  if (!row.success) return false;
  if (stage === 'R1') return row.recovery.stoppedAt !== null && row.recovery.stoppedAt >= row.stepsToGoal;
  if (stage === 'R2') return row.recovery.arrivedAfterReacquisition;
  return true;
}

if (beliefStudy && !actionStudy && mode === 'train') {
  const start = performance.now();
  const cpu = process.cpuUsage();
  state.curriculum ??= [];
  if (!state.retention) state.retention = await retention();
  assert.ok(state.retention.every(row => row.success), 'Inherited motor gate failed');
  assert.ok(episodes >= state.training.length);
  for (let index = state.training.length; index < episodes; index++) {
    const passed = state.curriculum.filter(row => row.passed).length;
    const stage = meta.schedules[Math.min(passed, meta.schedules.length - 1)];
    if (passed >= 4) break; // Advanced trials require a separately reviewed O3 result.
    const round = Math.floor(index / beliefApi.beliefArms.length);
    const seed = meta.trainSeeds[round % meta.trainSeeds.length];
    const kind = sequentialKinds[Math.floor(round / 2) % sequentialKinds.length];
    const arm = beliefApi.beliefArms[index % beliefApi.beliefArms.length];
    const row = await trial(seed, kind, seed % 6, arm, index, stage, true);
    state.training.push(row);
    state.evaluation = null;
    console.log(index + 1, stage, arm, row.ticks ?? row.rejection, row.success);
    if ((index + 1) % 16 === 0) {
      const checks = [];
      for (const validationSeed of meta.validationSeeds) {
        const result = await trial(validationSeed, 'O3-A', validationSeed % 6, 'hmm-ddqn', 0, stage, false);
        checks.push({ seed: validationSeed, rejection: result.rejection,
          success: result.success && (stage !== 'R2' || result.recovery.arrivedAfterReacquisition) });
      }
      state.curriculum.push({ stage, after: index + 1, checks, passed: checks.filter(row => row.success).length / checks.length >= 0.75 });
      console.log('gate', JSON.stringify(state.curriculum.at(-1)));
      persist();
    } else if ((index + 1) % interval === 0) persist();
  }
  persist();
  save('profile-' + episodes + '.json', { wallMs: performance.now() - start, cpu: process.cpuUsage(cpu), peakRssKiB: process.resourceUsage().maxRSS });
}
if (!beliefStudy && mode === 'train') {
  const start = performance.now();
  const cpu = process.cpuUsage();
  const cases = study(meta.trainSeeds, ['train']);
  assert.ok(episodes >= state.training.length, 'Episode budget below saved history');
  for (let index = state.training.length; index < episodes; index++) {
    if (recoveryStudy) {
      const round = Math.floor(index / recoveryArms.length);
      const arm = recoveryArms[index % recoveryArms.length];
      const gateHistory = state.curriculum ??= [];
      const unlocked = Math.min(gateHistory.filter(gate => gate.passed).length, 6);
      const stage = meta.schedules[unlocked];
      if (unlocked >= 5 && !state.advancedAuthorization) {
        if (!state.evaluation?.gatePassed || state.evaluation.parameterSha256 !== digest(state.table)) break;
        state.advancedAuthorization = { parameterSha256: state.evaluation.parameterSha256, rate: state.evaluation.rate };
      }
      state.evaluation = null;
      const seed = meta.trainSeeds[round % meta.trainSeeds.length];
      const kind = sequentialKinds[Math.floor(round / 2) % sequentialKinds.length];
      const result = await trial(seed, kind, (seed + Math.floor(round / 4)) % 6, arm, index, stage, true);
      state.training.push(result);
      if ((index + 1) % 12 !== 0 && (index + 1) % interval === 0) persist();
      console.log(index + 1, stage, arm, result.ticks ?? result.rejection, result.success);
      if ((index + 1) % 12 === 0) {
        const checks = [];
        for (const validationSeed of meta.validationSeeds) {
          const row = await trial(validationSeed, 'O3-A', validationSeed % 6, 'recovery-hierarchy', 0, stage, false);
          const requirements = {
            R2: row.recovery?.recalledAfterLoss,
            R3: row.recovery?.recalledAfterLoss && row.metres >= 0.25,
            R4: row.remembered > 0,
            R6: row.recovery?.stoppedAt != null,
            R7: row.recovery?.stoppedAt != null,
          };
          checks.push({ seed: validationSeed, rejection: row.rejection, success: row.success && (requirements[stage] ?? true) });
        }
        const passed = checks.filter(row => row.success).length / checks.length >= 0.75;
        gateHistory.push({ stage, after: index + 1, passed, checks });
        persist();
        console.log('curriculum', stage, passed);
      }
      continue;
    }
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
if (actionStudy && !predictionStudy && mode === 'eval') {
  assert.ok(meta.evalSeeds.every(seed => ![...meta.trainSeeds, ...meta.validationSeeds].includes(seed)));
  const before = digest(state.models);
  const start = performance.now(), cpu = process.cpuUsage();
  const turns = await retention();
  const r1 = [];
  for (const seed of meta.evalSeeds) {
    for (const arm of [...actionBaselines, ...actionArms]) {
      const row = await trial(seed, 'O3-A', seed % 6, arm, 0, 'R1');
      r1.push({ ...row, arrival: row.success, success: actionGate(row, 'R1') });
    }
    console.log('R1', seed, r1.slice(-(actionArms.length + actionBaselines.length)).map(row => Number(row.success)).join(''));
  }
  const fixtures = await cohort(study(meta.evalSeeds, ['fixture']));
  const transfer = [];
  for (const { seed, kind, founder, proof, rejection } of fixtures) {
    for (const arm of [...actionBaselines, 'aligned-local', 'aligned-hmm']) {
      const row = proof ? await trial(seed, kind, founder, arm) :
        { seed, kind, founder, arm, rejection, success: false };
      transfer.push({ ...row, r2: row.recovery?.arrivedAfterReacquisition ?? false });
    }
    console.log('transfer', seed, kind, transfer.slice(-5).map(row => Number(row.success)).join(''));
  }
  const probe = r1.find(row => row.arm === 'aligned-hmm' && row.ticks);
  let deterministic;
  if (probe) {
    const rerun = await trial(probe.seed, probe.kind, probe.founder, probe.arm, 0, 'R1');
    assert.deepEqual(rerun.belief.trace, probe.belief.trace);
    assert.deepEqual(rerun.goalDistances, probe.goalDistances);
    assert.deepEqual(rerun.motorAudit, probe.motorAudit);
    deterministic = { seed: probe.seed, ticks: probe.ticks };
  }
  assert.equal(digest(state.models), before, 'Frozen evaluation mutated checkpoint');
  state.evaluation = { turns, r1, fixtures, transfer, deterministic, modelSha256: before, promoted: false,
    profile: { wallMs: performance.now() - start, cpu: process.cpuUsage(cpu), peakRssKiB: process.resourceUsage().maxRSS } };
  persist();
  save('evaluation.json', state.evaluation);
}
if (beliefStudy && !actionStudy && mode === 'eval') {
  assert.ok(meta.evalSeeds.every(seed => ![...meta.trainSeeds, ...meta.validationSeeds].includes(seed)));
  const before = digest(state.models);
  const start = performance.now();
  const cpu = process.cpuUsage();
  const turns = await retention();
  const fixtures = await cohort(study(meta.evalSeeds, ['fixture']));
  const results = [];
  for (const fixture of fixtures) for (const stage of ['R2', 'G6']) {
    for (const arm of ['h1r8', 'recovery-hierarchy', ...beliefApi.beliefArms]) {
      const { seed, kind, founder, rejection, habitat, counts } = fixture;
      const row = fixture.proof ? await trial(seed, kind, founder, arm, 0, stage, false) :
        { seed, kind, founder, arm, stage, rejection, habitat, counts, success: false };
      results.push({ ...row, arrival: row.success, success: row.success && (stage !== 'R2' || row.recovery.arrivedAfterReacquisition) });
    }
    console.log(fixture.seed, fixture.kind, stage, results.slice(-6).map(row => Number(row.success)).join(''));
  }
  const target = results.find(row => row.arm === 'hmm-ddqn' && row.ticks);
  let deterministic;
  if (target) {
    const repeat = await trial(target.seed, target.kind, target.founder, target.arm, 0, target.stage, false);
    assert.deepEqual(repeat.belief.trace, target.belief.trace);
    assert.deepEqual([repeat.score, repeat.metres, repeat.stepsToGoal], [target.score, target.metres, target.stepsToGoal]);
    deterministic = { seed: target.seed, kind: target.kind, stage: target.stage, ticks: target.ticks };
  }
  assert.equal(digest(state.models), before, 'Frozen evaluator mutated parameters or replay');
  const o3 = results.filter(row => row.stage === 'G6' && row.arm === 'hmm-ddqn');
  const rate = o3.filter(row => row.success).length / o3.length;
  state.evaluation = { turns, fixtures, results, deterministic, modelSha256: before, rate,
    gatePassed: rate >= 0.75 && turns.every(row => row.success), promoted: false,
    profile: { wallMs: performance.now() - start, cpu: process.cpuUsage(cpu), peakRssKiB: process.resourceUsage().maxRSS } };
  persist();
  save('evaluation.json', state.evaluation);
}
if (!beliefStudy && (mode === 'eval' || mode === 'replicate')) {
  const replicate = mode === 'replicate';
  const evaluationSeeds = replicate ? [53, 67] : meta.evalSeeds;
  assert.ok(evaluationSeeds.every(seed => !meta.trainSeeds.includes(seed) && !meta.validationSeeds?.includes(seed)));
  const turns = replicate ? [] : await retention();
  const before = digest(state.table);
  const fixtures = replicate ? [] : await cohort(study(meta.trainSeeds, ['fixture'], 1));
  const trainingFixtures = recoveryStudy ? [] : await cohort(study(meta.trainSeeds, ['fixture']));
  const heldoutFixtures = await cohort(study(evaluationSeeds, ['fixture']));
  const results = [];
  for (const verified of heldoutFixtures) {
    const { seed, kind, founder, rejection, counts, habitat } = verified;
    for (const arm of recoveryStudy ? ['h1r8', ...recoveryArms] : multistep ? ['h1r6','h1r7',...variants] : goalStudy ? ['h1r6','cue','memory','full'] : ['scripted', 'h1r4', 'h1r5', 'h1r6']) {
      results.push(verified.proof ? await trial(seed, kind, founder, arm) :
        { seed, kind, founder, arm, ...(goalStudy ? { stage: 'G6' } : {}), success: false, rejection, counts, ...(habitat ? { habitat } : {}) });
    }
  }
  if (goalStudy && !multistep) for (const seed of meta.evalSeeds) for (const stage of ['G1','G2','G3','G4','G5'])
    for (const arm of ['h1r6','cue','memory','full'])
      results.push(await trial(seed, 'O3-A', seed % 6, arm, 0, stage));
  assert.equal(digest(state.table), before);
  const candidate = results.filter(row => row.arm === (recoveryStudy ? 'recovery-hierarchy' : multistep ? 'combined' : goalStudy ? 'full' : 'h1r6') && (!goalStudy || row.stage === 'G6'));
  const rate = candidate.filter(row => row.success).length / candidate.length;
  let deterministic;
  if (recoveryStudy) {
    const target = candidate.find(row => row.ticks);
    if (target) {
      const stable = ({ wallMs, fixtureMs, validationMs, integrationMs, inferenceMs, encodingMs, memoryMs, sensoryMs, ...row }) => {
        const { selectionMs, ...recovery } = row.recovery;
        return { ...row, recovery };
      };
      const repeated = await trial(target.seed, target.kind, target.founder, target.arm);
      assert.deepEqual(stable(repeated), stable(target), 'Frozen recovery results must replay exactly');
      deterministic = { seed: target.seed, kind: target.kind, ticks: repeated.ticks };
    }
  }
  const report = { parameterSha256: before, turns, fixtures, trainingFixtures, heldoutFixtures, results, rate,
    ...(deterministic ? { deterministic } : {}), ...(replicate ? { evaluationSeeds, supplemental: true } : {}),
    gatePassed: !replicate && turns.every(row => row.success) && fixtures.filter(row => row.proof).length >= 4 && rate >= 0.75,
    promoted: false };
  if (!replicate) {
    state.evaluation = report;
    persist();
  }
  save(replicate ? 'replication.json' : 'evaluation.json', report);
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
