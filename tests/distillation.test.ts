import { expect, test } from 'vitest';
import { createStudent, teacherPolicy, localInput, studentPolicy, trainStudent } from '../src/npc/learning/distillation/policy';
import { curriculumGate, demonstrationRecorder, validateDataset, type Episode } from '../src/npc/learning/distillation/dataset';
import { newAffordance } from '../src/training/affordance-model';
import { random } from '../src/rl/policy';

const local = Array<number>(26).fill(0);
local.fill(0.25, 21, 25);
local[25] = 1;
const input = () => localInput(local);
const teacher = () => teacherPolicy(newAffordance(8, random(45)));
const terminal = { accepted: true, blocked: false, displacementMeters: 0.1, headingDeltaRadians: 0,
  energyDelta: 0.01, reward: 0.2, done: true };
function episode(seed: number): Episode {
  const id = String(seed);
  const recorder = demonstrationRecorder(id);
  recorder.recordDecision(1, input(), teacher().predict(input()));
  recorder.recordOutcome(1, terminal);
  return { id, seed, fixture: 'r1', family: 'visible', layout: id, rows: [...recorder.finishEpisode()] };
}

test('teacher is deterministic pure and ignores privileged extra fields', () => {
  const model = newAffordance(8, random(45)), pre = structuredClone(model);
  const policy = teacherPolicy(model), features = input();
  const extra = { ...features, world: { optimum: 'STOP', future: 1 } };
  expect(policy.predict(extra)).toEqual(policy.predict(features));
  expect(features).toEqual(input());
  expect(model).toEqual(pre);
  expect(() => policy.predict({ ...features, observation: { ...features.observation, features: [1] } })).toThrow();
  expect(() => policy.predict(localInput(local.map((x,i) => i===24 ? -1 : x)))).toThrow('Invalid belief');
});

test('demonstrations require paired ordered immutable data and a terminal outcome', () => {
  const r = demonstrationRecorder('episode');
  expect(() => r.recordOutcome(1,terminal)).toThrow();
  const localFeatures = input();
  r.recordDecision(1,localFeatures,teacher().predict(localFeatures));
  expect(() => r.recordDecision(1,input(),teacher().predict(input()))).toThrow();
  expect(() => r.finishEpisode()).toThrow();
  r.recordOutcome(1,terminal);
  expect(() => r.recordOutcome(1,terminal)).toThrow();
  expect(r.finishEpisode()[0].outcome).toEqual(terminal);
});

test('dataset groups by seed and layout and excludes invalid fixtures from curriculum policy totals', () => {
  const splits = { train: [episode(73)], validation: [episode(83)], heldOut: [episode(53)] };
  validateDataset(splits, { train:[73],validation:[83],heldOut:[53] }, 40);
  expect(() => validateDataset(splits, { train:[73],validation:[73],heldOut:[53] }, 40)).toThrow();
  expect(() => validateDataset({ ...splits, heldOut:[{...episode(53),layout:'73'}] },
    { train:[73],validation:[83],heldOut:[53] }, 40)).toThrow();
  const gate = curriculumGate('R1',[{status:'SUCCESS'},{status:'INVALID_FIXTURE'},{status:'POLICY_FAILURE'}]);
  expect(gate).toMatchObject({ runnable:2, completed:1, passed:false });
});

test('cross entropy updates and restores the lightweight student deterministically', () => {
  const rows = episode(73).rows, model=createStudent(8,random(703));
  const initial = studentPolicy(model).predict(input());
  const label = rows[0].decision.action;
  for(let i=0;i<12;i++) trainStudent(model,rows,0.03,[1,1,1,1,1]);
  const policy=studentPolicy(model), before=structuredClone(model);
  const prediction=policy.predict(input());
  expect(prediction.action).toBe(label);
  expect(prediction.actionProbabilities).not.toEqual(initial.actionProbabilities);
  expect(prediction.actionProbabilities.reduce((a,b)=>a+b,0)).toBeCloseTo(1);
  expect(model).toEqual(before);
  const restored=JSON.parse(JSON.stringify(model));
  trainStudent(restored,rows,0.03,[1,1,1,1,1]);
  trainStudent(model,rows,0.03,[1,1,1,1,1]);
  expect(restored).toEqual(model);
});
