import { describe, expect, it } from 'vitest';
import { navigationCompass, compassFeatures } from '../src/npc/learning/distillation/compass';
import { confusion } from '../src/npc/learning/distillation/confusion';
import { goalMemory } from '../src/training/goal-memory';
import { normal, SphericalWorld, type Pose } from '../src/planet/geometry';

const initial: Pose = { up: [0,1,0], forward: [1,0,0] };
const unknown = { status: 'UNKNOWN_GOAL' } as const;

describe('egocentric navigation compass', () => {
  it('distinguishes a left turn from movement at the pole', () => {
    const compass = navigationCompass(initial);
    const first = compass.sample(initial, initial.up, unknown);
    expect(first.bodyHeadingCos).toBeCloseTo(1);
    expect(first.movementHeadingCos).toBeNull();
    const turned: Pose = { ...initial, forward: [0,0,-1] };
    const next = compass.sample(turned, initial.up, unknown, { accepted:true, metres:0, seconds:1 });
    expect(next.bodyHeadingSin).toBeCloseTo(1);
    expect(next.movementHeadingSin).toBeNull();
    expect(next.movementValid).toBe(false);
  });

  it('transports the reference near a pole and measures committed motion', () => {
    const world = new SphericalWorld(128);
    const compass = navigationCompass(initial);
    const next = world.travel(initial,0.1);
    const sample = compass.sample(next, next.up, unknown, { accepted:true, metres:0.1, seconds:0.5 });
    expect(sample.bodyHeadingCos).toBeCloseTo(1);
    expect(sample.movementHeadingCos).toBeCloseTo(1);
    expect(sample.movementSpeed).toBeCloseTo(0.2);
    expect(sample.movementValid).toBe(true);
    expect(compassFeatures(sample).every(Number.isFinite)).toBe(true);
  });

  it('uses the sensor sign convention and discards expired memory', () => {
    const compass=navigationCompass(initial), memory=goalMemory('npc-test');
    const sloped=normal([0.1,1,0]);
    const visible=compass.sample(initial,sloped,memory.observe({bearing:Math.PI/4,metres:1},true));
    expect(visible.goalBearingSin).toBeGreaterThan(0);
    expect(visible.goalVisible).toBe(true);
    memory.record(Math.PI/2,0,false);
    const turned: Pose = { ...initial, forward: [0,0,-1] };
    const recalled=compass.sample(turned,sloped,memory.observe(null,true));
    expect(recalled.goalBearingSin).toBeLessThan(0);
    expect(recalled.goalRemembered).toBe(true);
    expect(recalled.goalConfidence).toBeLessThan(1);
    for(let i=0;i<16;i++) memory.record(0,0,false);
    expect(compass.sample(turned,sloped,memory.observe(null,true)).goalBearingCos).toBeNull();
  });
});

it('counts actual labels and reports undefined metrics without fabricating support', () => {
  const result=confusion([{teacher:'STOP',student:'WALK_FORWARD'}, {teacher:'STOP',student:'STOP'},
    {teacher:'WALK_FORWARD',student:'WALK_FORWARD'}]);
  expect(result.matrix[3]).toEqual([1,0,0,1,0]);
  expect(result.accuracy).toBeCloseTo(2/3);
  expect(result.stopRate).toBeCloseTo(1/3);
  expect(result.turnRecall).toBeNull();
  expect(confusion([]).accuracy).toBeNull();
});

it('validates that an expert label and different executed action can share a committed outcome', async () => {
  const { validateDaggerEpisodes } = await import('../src/npc/learning/distillation/dagger-data');
  const compass = navigationCompass(initial).sample(initial,initial.up,unknown);
  const row = { tick:1, x:[...Array<number>(26).fill(0),...compassFeatures(compass)], compass, label:3, action:0,
    outcome:{accepted:true,blocked:false,done:true,moved:0.1,energy:0.002,headingDelta:0,reward:0} };
  const episode = { fixture:{ seed:73, founder:1, turn:1, distance:0.3 }, stage:'R1', ticks:1, rows:[row] };
  expect(()=>validateDaggerEpisodes([episode],[73],32)).not.toThrow();
  expect(()=>validateDaggerEpisodes([episode],[83],32)).toThrow('grouping');
  expect(()=>validateDaggerEpisodes([episode,episode],[73],32)).toThrow('grouping');
  expect(()=>validateDaggerEpisodes([{...episode, rows:[{...row,tick:2}]}],[73],32)).toThrow('outcome');
});

it('trains the versioned 37-feature affordance model without changing legacy model width', async () => {
  const a = await import('../src/training/affordance-model');
  const model = a.newAffordance(8,()=>0.6,a.compassAffordanceSchema);
  const legacy = a.newAffordance(8,()=>0.6);
  const x = Array<number>(37).fill(0);
  const before = a.predictOutcome(model,x,0);
  const row = { x, next:x, action:0, reward:0, done:true, seed:73, episode:0,
    outcome:a.observedOutcome(unknown,{ accepted:true, blocked:false, moved:0.1, heading:0, energy:0.001 }) };
  a.validateLabel(row,[73],a.compassAffordanceSchema);
  a.trainAffordance(model,[row],[1,1,1,1,1,1]);
  a.validateAffordance(model);
  expect(a.predictOutcome(model,x,0)).not.toEqual(before);
  expect(()=>a.predictOutcome(legacy,x,0)).toThrow();
  expect(a.predictOutcome(legacy,x.slice(0,26),0)).toHaveLength(6);
});
