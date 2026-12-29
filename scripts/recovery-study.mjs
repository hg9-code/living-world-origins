import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const canonical = value => Array.isArray(value) ? value.map(canonical) :
  value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])) : value;
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const evidence = 'docs/performance/h1r14/';
const profile = (time,cpu) => ({ ms:performance.now()-time,cpu:process.cpuUsage(cpu),rssKiB:process.resourceUsage().maxRSS });
const indices = [0,1,2,3,4];
const flat = episodes => episodes.flatMap(x=>x.rows);
const starts = (seeds, distances) => seeds.flatMap(seed=>distances.map((distance,i)=>({
  seed, distance, founder:(seed+i)%6, turn:i===1 || i===0 && seed%4===1 ? 1 : -1,
})));

export async function recoveryStudy15({ directory, mode, meta, trial, retention, save, read, api, neural, random,
  compassApi, confusionApi, predictor }) {
  const group=read('scripts/h1r15-cohort.json');
  const seeds=[...group.training,...group.validation,...group.fresh];
  assert.equal(seeds.length,new Set(seeds).size);
  assert.equal(meta.ticks,group.horizon);
  const load = path => {
    const a=read(path);
    assert.equal(a.sha256,hash(a.data),'Recovery artifact checksum');
    return a;
  };
  const put = (name,data) => save(name,{data,sha256:hash(data)});
  const h14=load(evidence+'dagger.json');
  const prior=load(evidence+'dagger-evaluation.json');
  const legacy=load('docs/performance/h1r13/student.json');
  assert.equal(prior.data.checkpointSha256,h14.sha256);
  const audited=load('docs/performance/h1r13/teacher-audit.json').data;
  assert.ok(audited.passed && audited.predictorSha256===hash(predictor));
  const teacher=api.teacherPolicy(predictor);
  const oldModel=h14.data.iterations.at(-1).balanced.best.model;
  const predict=(model,x)=>api.softmax(neural.actionValues(model,x));
  const width=h14.data.config.width;
  const config={ schema:'h1r15-recovery-v1', model:h14.sha256, teacher:teacher.version,
    compass:compassApi.compassSchema, hmm:'navigation-belief-4-v1', group, width, seed:15151,
    epochs:60, batches:36, batch:16, patience:12, lr:Number(process.env.RECOVERY_LR??0.035) };
  assert.ok(Number.isFinite(config.lr)&&config.lr>0&&config.lr<=0.1);
  const checkpoint=join(directory,'recovery.json');
  const old=existsSync(checkpoint)?load(checkpoint).data:null;
  if(old) assert.deepEqual(old.config,config);
  const teacherScores=(_x,_input,label)=>label.actionScores;
  const net=model=>x=>predict(model,x);
  const choose = action => indices.map(i=>Number(i===action));

  async function run(fixture, name, controller, collect=false) {
    const rows=[];
    let teacherMs=0, inferenceMs=0;
    const setup={...fixture};
    if(controller) setup.controller=(input,compass,{tick})=>{
      const x=[...api.validateInput(input),...compassApi.compassFeatures(compass)];
      const t=performance.now();
      const label=teacher.predict(input);
      let expert=api.actionNames.indexOf(label.action);
      if(collect && x[8] && x[4]*4>0.15) {
        if (!x[7] || !x[9]) expert=x[7]?2:x[9]?1:x[2]<0?2:1;
        else expert=rows.at(-1)?.label===2?2:1;
      } else if(collect && x[8] && x[0]===0) {
        expert=!x[7]?1:!x[9]?2:rows.at(-1)?.label===2?2:1;
      }
      teacherMs+=performance.now()-t;
      const p=performance.now();
      const scores=collect && tick===1 ? choose(0) : controller(x,input,label);
      inferenceMs+=performance.now()-p;
      rows.push({tick,x,compass,label:expert, action:neural.argmax(scores), scores,
        sampledProbe:collect&&tick===1});
      return scores;
    };
    const row=await trial(fixture.seed,'O3-A',fixture.founder,name==='flat-Q'?'h1r8':name,0,'R1',false,false,setup);
    if(controller && row.ticks) {
      assert.equal(rows.length,row.ticks);
      rows.forEach((r,i)=>Object.assign(r,{outcome:row.motorAudit[i], distance:row.goalDistances[i],
        progress:(row.goalDistances[i-1]??row.scenarioAudit.initialDistance)-row.goalDistances[i]}));
      assert.deepEqual(indices.map(i=>rows.filter(r=>r.action===i).length),row.proposed);
    }
    const escaping=fixture.family && row.ticks && row.metres>=0.4 &&
      row.recovery.finalDistance<=(row.scenarioAudit.initialDistance-0.2);
    const won=fixture.family?escaping:row.success&&row.recovery?.stoppedAt!==null;
    return {fixture,name,rows,status:row.ticks?(won?'SUCCESS':'POLICY_FAILURE'):'INVALID_FIXTURE',
      rejection:row.rejection,ticks:row.ticks??0,fixtureMs:row.fixtureMs,initial:row.scenarioAudit,
      moves:row.motorAudit?.filter(o=>o.moved>0).length,loops:row.loops,metres:row.metres,
      blocked:row.blocked,energy:row.energy,teacherMs,inferenceMs,compassMs:row.compassMs,filterMs:row.belief?.filterMs };
  }

  function matrices(episodes) {
    const subsets={all:[],visible:[],occluded:[],obstacle:[],afterRejected:[],afterError:[],near:[],mid:[],far:[],blocked:[],pocket:[]};
    for(const e of episodes) for(const [i,r] of e.rows.entries()) {
      const prior=e.rows[i-1], pair={teacher:api.actionNames[r.label],student:api.actionNames[r.action]};
      subsets.all.push(pair);
      subsets[e.fixture.family??({'0.3':'near','0.5':'mid','0.7':'far'}[e.fixture.distance])].push(pair);
      if(r.compass.goalVisible) subsets.visible.push(pair);
      if(r.compass.goalRemembered) subsets.occluded.push(pair);
      if(r.x.slice(7,10).some(Boolean)) subsets.obstacle.push(pair);
      if(prior?.action===0&&!prior.outcome.accepted) subsets.afterRejected.push(pair);
      if(prior&&prior.action!==prior.label) subsets.afterError.push(pair);
    }
    return Object.fromEntries(Object.entries(subsets).map(([k,v])=>[k,confusionApi.confusion(v)]));
  }

  if(mode==='audit') {
    const replay=[];
    const arms={ 'h1r13-bc':(_x,input)=>api.studentPolicy(legacy.data.best.model).predict(input).actionProbabilities,
      'balanced-bc':net(h14.data.balanced.best.model), dagger:net(h14.data.iterations.at(-1).unbalanced.best.model),
      'balanced-dagger':net(oldModel) };
    for(const seed of [53,67,101]) for(const [name,controller] of Object.entries(arms)) {
      for(const episode of prior.data.evaluation[name].episodes.filter(e=>e.fixture.seed===seed&&e.status==='POLICY_FAILURE')) {
        const row=await run(episode.fixture,name,controller);
        assert.equal(row.status,'POLICY_FAILURE');
        assert.deepEqual(row.rows.map(r=>r.action),episode.rows.map(r=>r.action));
        for(const [i,r] of row.rows.entries()) {
          assert.equal(hash(r.x),hash(episode.rows[i].x));
          assert.equal(hash(r.outcome),hash(episode.rows[i].outcome));
        }
        const first=row.rows.find(r=>r.label!==r.action);
        replay.push({...row,firstDivergence:first?.tick,firstBlocked:row.rows.find(r=>r.outcome.blocked)?.tick,
          firstStop:row.rows.find(r=>r.action===3)?.tick,closest:Math.min(...row.rows.map(r=>r.distance))});
      }
      console.log('audit',seed,name,replay.length);
    }
    put('r1-replay.json',{source:prior.sha256,replay,matrices:matrices(replay)});
    return;
  }

  const baserows=flat(h14.data.base), val=flat(h14.data.validation);
  const accumulated=[...baserows,...h14.data.iterations.flatMap(i=>flat(i.rollouts))];
  function validate(episodes, family) {
    const keys=new Set();
    for(const e of episodes) {
      assert.ok(group.training.includes(e.fixture.seed));
      assert.equal(e.fixture.family,family);
      assert.ok(Number.isInteger(e.fixture.founder) && e.fixture.founder>=0 && e.fixture.founder<6);
      const key=e.fixture.seed+'/'+e.fixture.founder;
      assert.ok(!keys.has(key),'Duplicate recovery episode');
      keys.add(key);
      assert.ok(Number.isInteger(e.ticks) && e.ticks>=0 && e.ticks<=group.horizon);
      assert.equal(e.rows.length,e.ticks);
      for(const [i,row] of e.rows.entries()) {
        assert.equal(row.tick,i+1);
        assert.ok(indices.includes(row.action)&&indices.includes(row.label)&&row.x.length===37&&row.x.every(Number.isFinite));
        assert.equal(row.compass.schemaVersion,config.compass);
        assert.deepEqual(row.x.slice(26),compassApi.compassFeatures(row.compass));
        assert.equal(row.outcome.done,i===e.ticks-1);
        assert.ok([row.outcome.accepted,row.outcome.blocked].every(v=>typeof v==='boolean'));
        assert.ok([row.outcome.moved,row.outcome.energy,row.outcome.reward,row.outcome.headingDelta].every(Number.isFinite));
        assert.equal(row.sampledProbe,i===0);
      }
    }
  }
  function fit(rows) {
    const model=neural.createDQN(37,width,1,random(config.seed));
    const counts=indices.map(i=>rows.filter(r=>r.label===i).length);
    const weights=counts.map(n=>n?Math.sqrt(rows.length/(5*n)):1);
    let best,history=[];
    for(let epoch=0;epoch<config.epochs;epoch++) {
      if(best&&epoch-best.epoch>=config.patience) break;
      const rng=random(config.seed+epoch*97);
      const order=rows.slice();
      for(let i=order.length-1;i>0;i--) {
        const j=Math.floor(rng()*(i+1));
        [order[i],order[j]]=[order[j],order[i]];
      }
      let loss=0;
      for(let i=0;i<config.batches;i++) {
        const batch=Array.from({length:config.batch},(_,j)=>order[(i*config.batch+j)%order.length])
          .map(r=>({x:r.x,action:r.label,weight:weights[r.label]}));
        loss+=neural.trainClassification(model,batch,config.lr);
      }
      const v=val.reduce((n,r)=>n-Math.log(Math.max(1e-15,predict(model,r.x)[r.label])),0)/val.length;
      history.push({train:loss/config.batches,validation:v});
      if(!best||v<best.loss) best={epoch:epoch+1,loss:v,model:structuredClone(model)};
    }
    neural.validateDQN(model,37,width,1,[]);
    return {model,best,counts,history};
  }

  const collections=old?.collections??{};
  const models=old?.models??{};
  const metrics=old?.metrics??{};
  const pools=()=>({ bc:baserows, dagger:accumulated, blocked:[...accumulated,...flat(collections.blocked??[])],
    combined:[...accumulated,...flat(collections.blocked??[]),...flat(collections.pocket??[])] });
  const persist=()=>put('recovery.json',{config,collections,models,metrics,
    iterations:Object.keys(collections).length,manifest:hash(collections)});
  if(old) {
    assert.equal(old.manifest,hash(collections));
    for(const [family,value] of Object.entries(collections)) validate(value,family);
    for(const value of Object.values(models)) {
      neural.validateDQN(value.model,37,width,1,[]);
      neural.validateDQN(value.best.model,37,width,1,[]);
    }
  }
  if(mode==='verify') {
    assert.ok(old && models.combined);
    for(const [name,rows] of Object.entries(pools())) assert.deepEqual(fit(rows),models[name]);
    console.log('Exact checkpoint refit',Object.keys(models).length);
    return;
  }
  if(mode==='recovery-eval') assert.ok(models.combined,'Train before recovery evaluation');
  if(!models.combined) {
    for(const family of ['blocked','pocket']) {
      if(collections[family]) continue;
      const t=performance.now(),cpu=process.cpuUsage(), episodes=[];
      const driver=models.blocked?.best.model??oldModel;
      for(const seed of group.training) for(const founder of [0,1,2]) {
        const fixture={seed,founder,family};
        const witness=await trial(seed,'O3-A',founder,'recovery-witness',0,'R1',false,false,fixture);
        const result=witness.proof ? await run(fixture,'recovery-student',net(driver),true) :
          {fixture, status:'INVALID_FIXTURE', rejection:witness.rejection??'INVALID_EXIT_WITNESS', rows:[], ticks:0};
        episodes.push({...result,witness});
        console.log('collect',family,seed,founder,result.status,result.rejection??'');
      }
      validate(episodes,family);
      assert.ok(flat(episodes).length, 'No authoritative '+family+' recovery examples');
      collections[family]=episodes;
      metrics[family]=profile(t,cpu);
      if(family==='blocked') models.blocked=fit(pools().blocked);
      persist();
    }
    const t=performance.now(),cpu=process.cpuUsage();
    for(const [name,rows] of Object.entries(pools())) models[name]??=fit(rows);
    metrics.fit=profile(t,cpu);
    persist();
  }

  const contenders={ 'flat-Q':null, teacher:teacherScores, h14:net(oldModel),
    ...Object.fromEntries(Object.entries(models).map(([name,m])=>[name,net(m.best.model)])) };
  async function evaluateRecovery(founders) {
    const cases=[];
    for(const family of ['blocked','pocket']) for(const seed of group.validation) for(const founder of founders) {
      const fixture={seed,founder,family};
      const witness=await trial(seed,'O3-A',founder,'recovery-witness',0,'R1',false,false,fixture);
      if(witness.proof) for(const [name,controller] of Object.entries(contenders)) cases.push(await run(fixture,name,controller));
      else cases.push({fixture,status:'INVALID_FIXTURE',rejection:witness.rejection??'INVALID_EXIT_WITNESS'});
    }
    return cases;
  }
  const t=performance.now(),cpu=process.cpuUsage(), evaluation=[];
  if(mode==='recovery-eval') {
    const cases=await evaluateRecovery([0,1,2]);
    put('local-recovery-evaluation.json',{checkpoint:load(checkpoint).sha256,cases,profile:profile(t,cpu)});
    return;
  }
  for(const seed of group.fresh) {
    for(const fixture of starts([seed],group.r1Distances)) {
      const witness=await trial(seed,'O3-A',fixture.founder,'r1-witness',0,'R1',false,false,fixture);
      for(const [name,controller] of Object.entries(contenders)) evaluation.push(witness.proof
        ? await run(fixture,name,controller)
        : { fixture,name,rows:[],ticks:0,status:'INVALID_FIXTURE',
          initial:witness.scenarioAudit,fixtureMs:witness.fixtureMs,rejection:witness.rejection??'INVALID_R1_STOP_WITNESS' });
    }
    console.log('fresh',seed,evaluation.filter(r=>r.fixture.seed===seed&&r.name==='combined').map(r=>r.status).join(','));
  }
  const recovery=await evaluateRecovery([2]);
  const results=Object.fromEntries(Object.keys(contenders).map(name=>{
    const all=evaluation.filter(e=>e.name===name), valid=all.filter(e=>e.ticks);
    return [name,{planned:all.length,runnable:valid.length,worlds:new Set(valid.map(e=>e.fixture.seed)).size,
      won:valid.filter(e=>e.status==='SUCCESS').length,diagnostics:matrices(valid)}];
  }));
  const gate=results.combined;
  const R1=gate.runnable>=group.minimumRunnableR1 && gate.worlds>=group.minimumWorlds && gate.won/gate.runnable>=0.9;
  const replay=evaluation.find(e=>e.name==='combined'&&e.ticks);
  if(replay) assert.deepEqual((await run(replay.fixture,replay.name,contenders.combined)).rows,replay.rows);
  put('fresh-evaluation.json',{checkpoint:load(checkpoint).sha256,evaluation,recovery,results,
    gates:{R1:R1?'PASS':'FAIL',R2:R1?'NOT RUN':'BLOCKED',O3:'BLOCKED'},turning:await retention(),profile:profile(t,cpu)});
}
