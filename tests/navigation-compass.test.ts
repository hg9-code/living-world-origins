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
