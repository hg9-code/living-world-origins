import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

const canonical = value => Array.isArray(value) ? value.map(canonical) :
  value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const counters = (start, cpu) => ({ wallMs: performance.now() - start, cpu: process.cpuUsage(cpu), peakRssKiB: process.resourceUsage().maxRSS });
const stageStatus = (row, stage) => {
  if (!row.ticks) return row.rejection ? 'INVALID_FIXTURE' : 'NOT_RUNNABLE';
  const won = stage === 'R1' ? row.success && row.recovery.stoppedAt !== null :
    stage === 'R2' ? row.recovery.arrivedAfterReacquisition : row.success;
  return won ? 'SUCCESS' : 'POLICY_FAILURE';
};

export function studentCheckpoint(file, read, api, width) {
  const envelope = read(file);
  assert.equal(hash(envelope.data), envelope.sha256, 'Student checkpoint checksum');
  assert.equal(envelope.data.schema, api.studentVersion);
  assert.equal(envelope.data.observation, api.observationSchema);
  if (width !== undefined) assert.equal(envelope.data.config.width, width);
  assert.equal(envelope.data.teacherVersion, api.teacherVersion);
  assert.ok(Array.isArray(envelope.data.history) && envelope.data.history.every((row, i) => row.epoch === i + 1));
  api.validateStudent(envelope.data.model, envelope.data.config.width);
  if (envelope.data.best) {
    assert.ok(Number.isFinite(envelope.data.best.loss) && envelope.data.best.epoch <= envelope.data.history.length);
    api.validateStudent(envelope.data.best.model, envelope.data.config.width);
  }
  return envelope.data;
}

const splitSeeds = { train: [73,11], validation: [83,97], heldOut: [53,67,101,103] };
const fixture = (seed, index) => ({ turn: index === 0 ? (seed % 4 === 1 ? 1 : -1) : index % 2 ? 1 : -1,
  distance: [0.3, 0.5, 0.7][index % 3] });

export async function distillationStudy({ mode, directory, meta, budget, interval, trial, retention, save, read, api,
  predictor, sourceDigest, random, student }) {
  const start = performance.now(), cpu = process.cpuUsage();
  const write = (name, data) => save(name, { data, sha256: hash(data) });
  const load = name => {
    const envelope = read(join(directory, name));
    assert.equal(hash(envelope.data), envelope.sha256, 'Distillation artifact checksum');
    return envelope;
  };
  const teacherBinding = { teacherVersion: api.teacherVersion, predictorSha256: hash(predictor), sourceDigest, ticks: meta.ticks };
  if (mode === 'audit') {
    const before = hash(predictor);
    const teacher = api.teacherPolicy(predictor);
    const x = Array(26).fill(0); x.fill(0.25, 21, 25); x[25] = 1;
    const input = api.localInput(x);
    const first = teacher.predict(input);
    assert.deepEqual(teacher.predict({ ...input, world: { future: true, goal: [1,2,3] } }), first);
    assert.deepEqual(input, api.localInput(x));
    assert.throws(() => teacher.predict(api.localInput(x.slice(1))));
    const results = [];
    for (const seed of splitSeeds.train) for (const arm of ['teacher','teacher-no-obstacles','teacher-no-goal','teacher-no-predictor']) {
      const row = await trial(seed, 'O3-A', seed % 6, arm, 0, 'R1', false);
      results.push({ seed, arm, status: stageStatus(row, 'R1'), actions: row.proposed, metres: row.metres, blocked: row.blocked,
        ticks: row.ticks, inferenceMs: row.belief?.inferenceMs });
      console.log('audit', seed, arm, results.at(-1).status);
    }
    assert.equal(hash(predictor), before);
    const full = results.filter(row => row.arm === 'teacher' && row.ticks);
    const actionDistribution = Object.fromEntries(api.actionNames.map((name, i) =>
      [name, full.reduce((sum, row) => sum + row.actions[i], 0)]));
    write('teacher-audit.json', { ...teacherBinding, passed: full.some(row => row.status === 'SUCCESS'),
      scopedAudit: 'isolated feature DTO; deterministic inference and argument/model immutability',
      observationLeakage: false, futureStateAccess: false, scriptedRouteDependency: false, actionDistribution, results,
      findings: ['Teacher scores use predicted progress, risk and energy with a near-goal STOP incentive.',
        'Ablations operate on the same local observations and authoritative starts.'], profile: counters(start, cpu) });
    return;
  }
  if (mode === 'collect') {
    const audit = load('teacher-audit.json');
    assert.ok(audit.data.passed && Object.entries(teacherBinding).every(([k,v]) => audit.data[k] === v), 'Teacher audit is missing or stale');
    assert.ok(budget >= 1 && budget <= 8, 'Collection requires 1–8 fixtures per world');
    const splits = {}, excluded = [];
    for (const [split, seeds] of Object.entries(splitSeeds)) {
      splits[split] = [];
      for (const seed of seeds) for (let i = 0; i < budget; i++) {
        const setup = fixture(seed,i), founder = (seed + i) % 6;
        const row = await trial(seed, 'O3-A', founder, 'teacher', i, 'R1', false, false, setup);
        const id = ['natural11','r1-v1',seed,founder,setup.turn,setup.distance].join('/');
        if (!row.ticks) {
          excluded.push({ id, seed, split, rejection: row.rejection });
          console.log('unavailable', split, seed, row.rejection);
          continue;
        }
        const recorder = api.demonstrationRecorder(id);
        assert.equal(row.teacherDecisions.length, row.motorAudit.length);
        row.teacherDecisions.forEach(({ input, decision }, index) => {
          const result = row.motorAudit[index];
          recorder.recordDecision(index + 1, input, decision);
          recorder.recordOutcome(index + 1, { accepted: result.accepted, blocked: result.blocked,
            displacementMeters: result.moved, headingDeltaRadians: result.headingDelta, energyDelta: result.energy,
            reward: result.reward, done: result.done });
        });
        splits[split].push({ id, seed, fixture: 'r1-v1', family: 'visible-goal', layout: id,
          rows: recorder.finishEpisode(), setup, founder, status: stageStatus(row,'R1'),
          inferenceMs: row.belief.inferenceMs, fixtureMs: row.fixtureMs });
        console.log('recorded', split, seed, i, row.ticks);
      }
    }
    api.validateDataset(splits, splitSeeds, meta.ticks);
    const episodes = Object.values(splits).flat();
    const manifest = { datasetId: 'h1r13-natural11-r1', schemaVersion: api.demonstrationSchema, ...teacherBinding,
      affordanceVersion: predictor.schema, worldPreset: 'natural11', splitSeeds, auditSha256: audit.sha256,
      episodeCount: episodes.length, transitionCount: episodes.reduce((sum,row) => sum + row.rows.length, 0) };
    write('demonstrations.json', { manifest, splits, excluded, profile: counters(start,cpu) });
    return;
  }
  const dataset = load('demonstrations.json');
  const { manifest, splits } = dataset.data;
  assert.equal(manifest.schemaVersion, api.demonstrationSchema);
  assert.ok(Object.entries(teacherBinding).every(([key,value]) => manifest[key] === value));
  assert.deepEqual(manifest.splitSeeds, splitSeeds);
  api.validateDataset(splits, splitSeeds, meta.ticks);
  const train = splits.train.flatMap(row => row.rows), val = splits.validation.flatMap(row => row.rows);
  let checkpoint = student;
  if (checkpoint) assert.equal(checkpoint.datasetChecksum, dataset.sha256, 'Student data changed');
  if (mode === 'train') {
    const config = { width: meta.width, batchSize: Number(process.env.STUDENT_BATCH_SIZE ?? 16),
      learningRate: Number(process.env.STUDENT_LEARNING_RATE ?? 0.035), seed: 703, patience: 20 };
    assert.ok(Number.isInteger(config.batchSize) && config.batchSize >= 1 && config.batchSize <= 256 &&
      Number.isFinite(config.learningRate) && config.learningRate > 0 && config.learningRate <= 1, 'Invalid BC configuration');
    checkpoint ??= { schema: api.studentVersion, observation: api.observationSchema, teacherVersion: api.teacherVersion,
      datasetChecksum: dataset.sha256, config, model: api.createStudent(config.width, random(config.seed)), history: [] };
    assert.deepEqual(checkpoint.config, config);
    assert.ok(budget >= checkpoint.history.length, 'Epoch budget below checkpoint');
    const counts = api.actionNames.map(a => train.filter(row => row.decision.action === a).length);
    const weights = counts.map(n => n ? Math.sqrt(train.length / (api.actionNames.length * n)) : 1);
    for (let epoch = checkpoint.history.length; epoch < budget; epoch++) {
      if (checkpoint.best && epoch - checkpoint.best.epoch >= config.patience) break;
      const rows = train.slice(), rng = random(config.seed + epoch * 97);
      for (let i=rows.length-1; i>0; i--) {
        const j=Math.floor(rng()*(i+1));
        [rows[i],rows[j]]=[rows[j],rows[i]];
      }
      let loss = 0;
      for (let i=0; i<rows.length; i+=config.batchSize) {
        const batch=rows.slice(i,i+config.batchSize);
        loss += batch.length * api.trainStudent(checkpoint.model,batch,config.learningRate,weights);
      }
      const validation = classify(api.studentPolicy(checkpoint.model),val,api.actionNames);
      checkpoint.history.push({ epoch: epoch+1, trainingLoss: loss/rows.length, ...validation });
      if (!checkpoint.best || validation.validationLoss < checkpoint.best.loss)
        checkpoint.best = { epoch: epoch+1, loss: validation.validationLoss, model: structuredClone(checkpoint.model) };
      if ((epoch+1)%interval===0) write('student.json', checkpoint);
    }
    checkpoint.trainingProfile = counters(start,cpu);
    write('student.json',checkpoint);
    console.log('trained', checkpoint.history.length, JSON.stringify(checkpoint.history.at(-1)));
    return;
  }
  assert.ok(checkpoint?.best && checkpoint.history.length, 'Train first');
  const before = hash(checkpoint.best.model), predictorBefore = hash(predictor);
  const turns = await retention();
  const arms = ['h1r8','teacher','r12-predictive','student'];
  const r1 = [];
  for (const episode of splits.heldOut) {
    for (const arm of arms) {
      const row = await trial(episode.seed,'O3-A',episode.founder,arm,0,'R1',false,false,episode.setup);
      r1.push(metrics(row,'R1',episode.id));
    }
    console.log('R1',episode.id,r1.slice(-4).map(r=>r.status).join(','));
  }
  const transfer = [];
  for (const seed of splitSeeds.heldOut.slice(0,2)) for (const kind of ['O3-A','O3-B','O3-C','O3-D']) {
    const proof = await trial(seed, kind, seed % 6, 'fixture',0,'G6',false);
    for (const arm of arms) {
      const row = proof.proof ? await trial(seed,kind,seed%6,arm,0,'G6',false) : { arm,seed,kind,rejection:proof.rejection };
      transfer.push({ ...metrics(row,'O3',seed+'/'+kind), r2: stageStatus(row,'R2') });
    }
    console.log('transfer',seed,kind,transfer.slice(-4).map(r=>r.status).join(','));
  }
  const example = splits.heldOut[0];
  const repeat = () => trial(example.seed,'O3-A',example.founder,'student',0,'R1',false,false,example.setup);
  const a = await repeat(), b = await repeat();
  assert.deepEqual(a.motorAudit,b.motorAudit);
  assert.deepEqual(a.belief.trace,b.belief.trace);
  assert.equal(hash(checkpoint.best.model),before);
  assert.equal(hash(predictor),predictorBefore);
  const gates = ['R1','R2','O3'].map(stage => api.curriculumGate(stage, (stage==='R1' ? r1 : transfer)
    .filter(row=>row.arm==='student').map(row=>stage==='R2' ? { status:row.r2 } : row)));
  write('evaluation.json',{ r1,transfer,gates,turns,modelSha256:before,deterministicTicks:a.ticks,
    imitation:classify(api.studentPolicy(checkpoint.best.model),splits.heldOut.flatMap(x=>x.rows),api.actionNames),
    profile:counters(start,cpu),promoted:false });
}

function classify(policy, rows, actions) {
  let loss=0, correct=0;
  for (const row of rows) {
    const decision=policy.predict(row.input);
    correct+=Number(decision.action===row.decision.action);
    loss-=Math.log(Math.max(1e-15,decision.actionProbabilities[actions.indexOf(row.decision.action)]));
  }
  return { samples:rows.length, validationLoss:loss/rows.length, accuracy:correct/rows.length };
}
function metrics(row, stage, fixtureId) {
  return { fixtureId,seed:row.seed,arm:row.arm,status:stageStatus(row,stage),rejection:row.rejection,
    ticks:row.ticks,blocked:row.blocked,metres:row.metres,energy:row.energy,actions:row.proposed,
    moves:row.motorAudit?.filter(step=>step.moved>0).length,inferenceMs:row.belief?.inferenceMs ?? row.inferenceMs,
    fixtureMs:row.fixtureMs,loops:row.loops };
}
