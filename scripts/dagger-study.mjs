import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const canonical = value => Array.isArray(value) ? value.map(canonical) :
  value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const path = 'docs/performance/h1r13/';
const groups = { train: [73, 11], validation: [83], heldOut: [53, 67, 101] };
const starts = seeds => seeds.flatMap(seed => [0.3, 0.5, 0.7].map((distance,i) =>
  ({ seed, founder: (seed+i)%6, turn: i === 1 || (i === 0 && seed%4 === 1) ? 1 : -1, distance })));
const profile = (start,cpu) => ({ wallMs: performance.now()-start, cpu: process.cpuUsage(cpu), peakRssKiB: process.resourceUsage().maxRSS });

export async function daggerStudy({ mode, directory, meta, budget, epochs, trial, retention, save, read, api,
  predictor, sourceDigest, random, neural, compassApi, confusionApi, daggerData, affordanceApi }) {
  const seeds = Object.values(groups).flat();
  assert.equal(new Set(seeds).size, seeds.length, 'Overlapping DAgger seed groups');
  assert.ok(budget <= 8 && epochs <= 200, 'DAgger budget must be bounded');
  const load = file => {
    const artifact = read(file);
    assert.equal(artifact.sha256, hash(artifact.data), 'DAgger artifact checksum');
    return artifact;
  };
  const put = (name,data) => save(name,{ data, sha256: hash(data) });
  const audit = load(path+'teacher-audit.json');
  const previous = load(path+'student.json');
  const corpus = load(path+'demonstrations.json');
  assert.equal(corpus.sha256,previous.data.datasetChecksum);
  assert.equal(audit.sha256,corpus.data.manifest.auditSha256);
  assert.equal(audit.data.sourceDigest,sourceDigest);
  assert.equal(audit.data.predictorSha256,hash(predictor));
  assert.ok(audit.data.passed && audit.data.teacherVersion === api.teacherVersion);
  const teacher = api.teacherPolicy(predictor);
  const legacy = api.studentPolicy(previous.data.best.model);
  const config = { schema: 'natural11-dagger-v1', compass: compassApi.compassSchema, teacher: teacher.version,
    student: 'h1r14-compass-cloning-v1', actionOrder: api.actionNames, inputs: 37, width: meta.width,
    ticks:meta.ticks, epochs, seed:1441, lr:0.035, batch:16, patience:20, groups,
    source: sourceDigest, teacherAudit: audit.sha256, previous: previous.sha256 };
  const checkpoint = join(directory,'dagger.json');
  const old = existsSync(checkpoint) ? load(checkpoint).data : null;
  if (mode!=='run') assert.ok(old,'No DAgger checkpoint to verify');
  if (old) assert.deepEqual(old.config, config);
  const start = performance.now(), cpu = process.cpuUsage();
  const policies = new Map();
  const predict = (model,x) => api.softmax(neural.actionValues(model,x));
  const recovery = rows => ({
    incorrectTurn: rows.filter(r => r.action !== r.label && [1,2].includes(r.action)).length,
    blockedWalk: rows.filter(r => r.action === 0 && r.outcome.blocked).length,
    occluded: rows.filter(r => r.compass.goalRemembered).length,
    repeatedTurn: rows.filter((r,i) => i >= 2 && [1,2].includes(r.action) && rows[i-1].action === r.action && rows[i-2].action === r.action).length,
    unnecessaryStop: rows.filter(r => r.action === 3 && r.label !== 3).length,
    reorientedAfterBlock: rows.filter((r,i) => rows[i-1]?.outcome.blocked && [1,2].includes(r.action) && r.outcome.accepted).length,
    regainedVisible: rows.filter((r,i) => r.compass.goalVisible && rows[i-1]?.compass.goalRemembered).length,
  });
  async function rollout(fixture, arm, controller, iteration=0, stage='R1', kind='O3-A') {
    const rows = [];
    let teacherMs=0, studentMs=0;
    const setup = controller && { ...fixture, controller(input, compass, sample) {
      const x = [...api.validateInput(input),...compassApi.compassFeatures(compass)];
      assert.equal(x.length, config.inputs);
      assert.ok(x.every(Number.isFinite));
      const t = performance.now(), label = teacher.predict(input);
      teacherMs += performance.now()-t;
      const p = performance.now(), scores = controller(input,x,label);
      studentMs += performance.now()-p;
      rows.push({ tick:sample.tick, x, compass, label:api.actionNames.indexOf(label.action),
        action:neural.argmax(scores) });
      return scores;
    } };
    const result = await trial(fixture.seed,kind,fixture.founder,arm,iteration,stage==='R1'?'R1':'G6',false,false,setup ?? fixture);
    if (controller && result.ticks) {
      assert.equal(rows.length,result.motorAudit.length);
      rows.forEach((row,i) => { row.outcome=result.motorAudit[i]; });
      assert.equal(rows.at(-1).outcome.done,true);
      assert.deepEqual(api.actionNames.map((_,i)=>rows.filter(r=>r.action===i).length),result.proposed);
    }
    const status = !result.ticks ? result.rejection ?? 'INVALID_FIXTURE' :
      (stage==='R1' ? result.success && result.recovery.stoppedAt!==null :
        stage==='R2' ? result.recovery.arrivedAfterReacquisition : result.success) ? 'SUCCESS' : 'POLICY_FAILURE';
    return { fixture, stage, kind, status, rows, recovery:recovery(rows), ticks:result.ticks ?? 0,
      metres:result.metres, blocked:result.blocked, proposed:result.proposed,
      compassMs:result.compassMs, filterMs:result.belief?.filterMs, teacherMs, studentMs };
  }
  const teacherScores = (_input,_x,label) => label.actionScores;
  async function cohort(fixtures, arm, controller, iteration) {
    const list=[];
    for(const fixture of fixtures) list.push(await rollout(fixture,arm,controller,iteration));
    return list;
  }
  function flatten(episodes) { return episodes.flatMap(e=>e.rows); }
  function metrics(rows, model) {
    let loss=0;
    for(const row of rows) loss -= Math.log(Math.max(1e-15,predict(model,row.x)[row.label]));
    return loss/rows.length;
  }
  function train(rows, val, balanced) {
    assert.ok(rows.length && val.length);
    const model=neural.createDQN(config.inputs, config.width,1,random(config.seed));
    const counts=api.actionNames.map((_,i)=>rows.filter(r=>r.label===i).length);
    const weights=counts.map(n=>balanced&&n ? Math.sqrt(rows.length/(5*n)) : 1);
    let best, history=[];
    for(let epoch=0;epoch<epochs;epoch++) {
      if(best && epoch-best.epoch>=config.patience) break;
      const order=rows.slice(), rng=random(config.seed+epoch*97);
      for(let i=order.length-1;i>0;i--) {
        const j=Math.floor(rng()*(i+1));
        [order[i],order[j]]=[order[j],order[i]];
      }
      let loss=0;
      for(let i=0;i<order.length;i+=config.batch) {
        const batch=order.slice(i,i+config.batch).map(r=>({x:r.x,action:r.label,weight:weights[r.label]}));
        loss+=batch.length*neural.trainClassification(model,batch,config.lr);
      }
      const validation=metrics(val,model);
      history.push({ trainingLoss:loss/rows.length, validationLoss:validation });
      if(!best||validation<best.loss) best={epoch:epoch+1,loss:validation,model:structuredClone(model)};
    }
    neural.validateDQN(model,config.inputs,config.width,1,[]);
    assert.ok(model.steps>0);
    return { model, best, history, counts };
  }
  const measure = episodes => {
    const runnable = episodes.filter(e=>e.ticks);
    return { planned:episodes.length, runnable:runnable.length, won:runnable.filter(e=>e.status==='SUCCESS').length };
  };
  const trainFixtures = starts(groups.train), valFixtures = starts(groups.validation), held = starts(groups.heldOut);
  const base = old?.base ?? await cohort(trainFixtures,'compass-teacher',teacherScores);
  const validation = old?.validation ?? await cohort(valFixtures,'compass-teacher',teacherScores);
  daggerData.validateDaggerEpisodes(base,groups.train,config.ticks);
  daggerData.validateDaggerEpisodes(validation,groups.validation,config.ticks);
  const trainRows = flatten(base), valRows = flatten(validation);
  const balanced = old?.balanced ?? train(trainRows,valRows,true);
  const iterations = old?.iterations ?? [];
  for(const [index,entry] of iterations.entries()) {
    assert.equal(entry.iteration,index+1);
    daggerData.validateDaggerEpisodes(entry.rollouts,groups.train,config.ticks);
    for(const artifact of [entry.balanced,entry.unbalanced]) {
      neural.validateDQN(artifact.model,config.inputs,config.width,1,[]);
      neural.validateDQN(artifact.best.model,config.inputs,config.width,1,[]);
    }
  }
  if(old) {
    assert.equal(old.manifest.aggregatedSha256,hash([base,...iterations.map(i=>i.rollouts)]));
    neural.validateDQN(balanced.best.model,config.inputs,config.width,1,[]);
  }
  if(mode==='fit-affordance') {
    const t=performance.now(), c=process.cpuUsage();
    const schema=affordanceApi.compassAffordanceSchema;
    const labels=episodes=>episodes.flatMap((episode,i)=>episode.rows.map((row,j)=>{
      const o=row.outcome, p=row.x;
      const cue=p[0]||p[1] ? { status:p[0]?'VISIBLE_GOAL':'REMEMBERED_GOAL',
        bearing:Math.atan2(p[2],p[3]), metres:p[4]*4, confidence:p[5], age:16*(1-p[6]) } : { status:'UNKNOWN_GOAL' };
      return { x:p, next:episode.rows[j+1]?.x ?? p, action:row.action, reward:o.reward,
        done:o.done, seed:episode.fixture.seed, episode:i,
        outcome:affordanceApi.observedOutcome(cue,{...o,heading:o.headingDelta}) };
    }));
    const fit=labels([...base,...iterations.flatMap(entry=>entry.rollouts)]), test=labels(validation);
    for(const row of fit) affordanceApi.validateLabel(row,groups.train,schema);
    for(const row of test) affordanceApi.validateLabel(row,groups.validation,schema);
    const model=affordanceApi.newAffordance(config.width,random(config.seed),schema);
    const before=hash(model);
    for(let epoch=0;epoch<epochs;epoch++) for(let i=0;i<fit.length;i+=config.batch)
      affordanceApi.trainAffordance(model,fit.slice(i,i+config.batch),[1,1,1,1,1,1]);
    affordanceApi.validateAffordance(model);
    assert.notEqual(hash(model),before);
    const metrics={};
    for(const [index,name] of affordanceApi.headNames.entries()) {
      const errors=test.filter(row=>row.outcome[index]!==null).map(row=>{
        const prediction=affordanceApi.predictOutcome(model,row.x,row.action)[index];
        const error=prediction-row.outcome[index];
        return index===3?Math.abs(Math.atan2(Math.sin(error),Math.cos(error))):Math.abs(error);
      });
      metrics[name]={ samples:errors.length, mae:errors.length?errors.reduce((a,b)=>a+b,0)/errors.length:null };
    }
    put('compass-affordance.json',{ model, metrics, trainingSamples:fit.length,
      corpus:old.manifest.aggregatedSha256, compass:compassApi.compassSchema, profile:profile(t,c) });
    console.log('Compass affordance',fit.length,JSON.stringify(metrics));
    return;
  }
  if(mode==='verify') {
    assert.deepEqual(train(trainRows,valRows,true),balanced);
    const rows=trainRows.slice();
    for(const entry of iterations) {
      rows.push(...flatten(entry.rollouts));
      assert.deepEqual(train(rows,valRows,false),entry.unbalanced);
      assert.deepEqual(train(rows,valRows,true),entry.balanced);
    }
    console.log('Exact deterministic refit',iterations.length,rows.length,load(checkpoint).sha256);
    return;
  }
  assert.ok(iterations.length<=budget,'Resume budget below saved iteration');
  function saveIteration() {
    put('dagger.json',{ config, base, validation, balanced, iterations,
      manifest:{ train:groups.train, validation:groups.validation, heldOut:groups.heldOut,
        aggregatedSha256:hash([base,...iterations.map(i=>i.rollouts)]) } });
  }
  const chooseModel = model => (_input,x) => predict(model,x);
  for(let i=iterations.length;i<budget;i++) {
    const t=performance.now(), c=process.cpuUsage();
    const rollouts=await cohort(trainFixtures,'compass-student',chooseModel((iterations.at(-1)?.balanced ?? balanced).best.model),i);
    daggerData.validateDaggerEpisodes(rollouts,groups.train,config.ticks);
    const data=[...trainRows,...iterations.flatMap(entry=>flatten(entry.rollouts)),...flatten(rollouts)];
    const col=profile(t,c), ts=performance.now(), cs=process.cpuUsage();
    const plain=train(data,valRows,false), weighted=train(data,valRows,true);
    const fit=profile(ts,cs);
    const validationRollouts=await cohort(valFixtures,'compass-student',chooseModel(weighted.best.model),i);
    const result={ iteration:i+1, rollouts, unbalanced:plain, balanced:weighted, validationR1:measure(validationRollouts),
      recovery:rollouts.map(e=>e.recovery), collectionProfile:col, trainingProfile:fit };
    iterations.push(result);
    saveIteration();
    console.log('DAgger', i+1, data.length, JSON.stringify(result.validationR1));
  }
  const finalist=iterations.at(-1);
  policies.set('h1r8',null);
  policies.set('compass-teacher',teacherScores);
  policies.set('h1r13-bc',input=>legacy.predict(input).actionProbabilities);
  policies.set('balanced-bc',chooseModel(balanced.best.model));
  policies.set('dagger',chooseModel(finalist.unbalanced.best.model));
  policies.set('balanced-dagger',chooseModel(finalist.balanced.best.model));
  const t=performance.now(), c=process.cpuUsage(), evaluation={};
  for(const [name,controller] of policies) {
    const episodes=await cohort(held,name,controller,0);
    evaluation[name]={ episodes, ...measure(episodes) };
    console.log('R1', name, JSON.stringify(measure(episodes)));
  }
  const forced=await cohort(held,'compass-teacher',teacherScores);
  function matrices(episodes, model) {
    const subsets={ all:[], visible:[], occluded:[], obstacle:[], rejected:[], afterError:[], R1:[], R2:[], O3:[] };
    for(const episode of episodes) {
      let previous, previousPair;
      for(const row of episode.rows) {
        const action=model ? neural.argmax(model(row.x.slice(0,26),row.x)) : row.action;
        const pair={ teacher:api.actionNames[row.label], student:api.actionNames[action] };
        subsets.all.push(pair);
        subsets[episode.stage].push(pair);
        if(row.compass.goalVisible) subsets.visible.push(pair); else if(row.compass.goalRemembered) subsets.occluded.push(pair);
        if(row.x.slice(7,10).some(Boolean)) subsets.obstacle.push(pair);
        if(previous && !previous.outcome.accepted && previous.action===0) subsets.rejected.push(pair);
        if(previousPair && previousPair.student!==previousPair.teacher) subsets.afterError.push(pair);
        previous=row; previousPair=pair;
      }
    }
    return Object.fromEntries(Object.entries(subsets).map(([key,rows])=>[key,confusionApi.confusion(rows)]));
  }
  const diagnostic = {};
  for(const [name,controller] of policies) if(controller && name!=='compass-teacher') {
    const model=name==='h1r13-bc' ? base => legacy.predict(api.localInput(base)).actionProbabilities : controller;
    diagnostic[name]={ teacherForced:matrices(forced,model), studentControlled:matrices(evaluation[name].episodes) };
  }
  const r1=evaluation['balanced-dagger'];
  const gates={ R1:r1.runnable>0 && r1.won/r1.runnable>=0.9?'PASS':'FAIL', R2:'BLOCKED', O3:'BLOCKED' };
  const transfer={};
  if(gates.R1==='PASS') {
    const fixtures=groups.heldOut.slice(0,2).map(seed=>({seed,founder:seed%6}));
    for(const stage of ['R2','O3']) {
      let episodes=[];
      for(const fixture of fixtures) for(const kind of ['O3-A','O3-B','O3-C','O3-D']) {
        const proof=await trial(fixture.seed,kind,fixture.founder,'fixture',0,'G6',false);
        if(proof.proof) episodes.push(await rollout(fixture,'balanced-dagger',policies.get('balanced-dagger'),0,stage,kind));
      }
      transfer[stage]={ episodes,...measure(episodes) };
      const followedTeacher=[];
      for(const episode of episodes)
        followedTeacher.push(await rollout(episode.fixture,'compass-teacher',teacherScores,0,stage,episode.kind));
      diagnostic['balanced-dagger'].teacherForced[stage]=matrices(followedTeacher,policies.get('balanced-dagger'))[stage];
      diagnostic['balanced-dagger'].studentControlled[stage]=matrices(episodes)[stage];
      const { runnable,won }=transfer[stage];
      gates[stage]=runnable>0&&won/runnable>=0.75?'PASS':'FAIL';
      if(gates[stage]!=='PASS') break;
    }
  }
  const probe=r1.episodes.find(e=>e.ticks);
  if(probe) assert.deepEqual((await rollout(probe.fixture,'balanced-dagger',policies.get('balanced-dagger'))).rows,probe.rows);
  const turning=await retention();
  const evidence={ evaluation, diagnostic, gates, transfer, turning, evaluationProfile:profile(t,c), profile:profile(start,cpu),
    checkpointSha256:load(checkpoint).sha256 };
  put('dagger-evaluation.json',evidence);
}
