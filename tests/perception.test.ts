import { expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { NPCBrain } from '../src/agent/brain';
import {
  VisionSensor,
  HearingSensor,
  SensoryManager,
  TouchSensor,
  ProprioceptionSensor,
  InternalStateSensor,
} from '../src/simulation/sensors';
import {
  advance,
  configure,
  generate,
  type ObjectState,
} from '../src/simulation/world';

const c = configure({ sight: 6, hearing: 8, fov: Math.PI / 2 });
const rock = (x: number, y = 0): ObjectState => ({
  x,
  y,
  radius: 0.5,
  kind: 'rock',
  hue: 0.1,
  sound: 0,
});
const plant = (x: number, y = 0) => ({
  kind: 'plant' as const,
  x,
  y,
  radius: 0.3,
  hue: 0.33,
  sound: 0,
  nutrition: 1,
  toxicity: 0,
});
function scene(...objects: ObjectState[]) {
  return { ...generate(1), objects };
}
const vision = new VisionSensor();
const hearing = new HearingSensor();
const sensors = new SensoryManager();

test('vision respects range and apparent size', () => {
  expect(vision.read(scene(plant(6.01)), c)).toEqual([]);
  const near = vision.read(scene(plant(1)), c)[0];
  expect(near.angularSize).toBeGreaterThan(
    vision.read(scene(plant(6)), c)[0].angularSize,
  );
});
test('relative bearing and field of view track orientation', () => {
  const w = scene(plant(0, 2), plant(-1));
  expect(vision.read(w, c)).toEqual([]);
  advance(w, 'left', c);
  expect(vision.read(w, c)[0].bearing).toBeCloseTo(Math.PI / 4);
});
test('centre ray clips behind a blocker, not beside it or behind target', () => {
  expect(vision.read(scene(rock(2), plant(4)), c).map((v) => v.hue)).toEqual([
    0.1,
  ]);
  expect(vision.read(scene(rock(2, 1), plant(4)), c)).toHaveLength(2);
  expect(vision.read(scene(rock(5), plant(4)), c)[0].hue).toBe(0.33);
});
test('hearing range, attenuation, bearing and obstruction', () => {
  const water = (x: number) => ({
    kind: 'water' as const,
    x,
    y: 0,
    sound: 1,
    radius: 0.3,
    hue: 0.5,
  });
  const hear = (x: number) => hearing.read(scene(water(x)), c);
  expect(hear(8.1)).toEqual([]);
  expect(hear(8)[0].intensity).toBeLessThan(hear(4)[0].intensity);
  expect(Math.abs(hear(-3)[0].bearing)).toBeCloseTo(Math.PI);
  expect(hearing.read(scene(water(4), rock(2)), c)[0].intensity).toBeLessThan(
    hear(4)[0].intensity,
  );
});
test('contact events follow actual motion and reach', () => {
  const w = scene(rock(0.8));
  const touch = new TouchSensor(),
    body = new ProprioceptionSensor();
  advance(w, 'move', c);
  expect(touch.read(w)).toEqual(['ground', 'blocked']);
  expect(body.read(w).speed).toBe(0);
  expect(w.x).toBe(0);
  advance(w, 'interact', c);
  expect(touch.read(w)).toContain('interaction');
  for (let i = 0; i < 5; i++) advance(w, 'retreat', c);
  expect(body.read(w).direction).toBe(-1);
  advance(w, 'interact', c);
  expect(touch.read(w)).toEqual(['ground']);
});
test('physiology uses fixed seconds and movement/rest effort', () => {
  const w = scene();
  for (let i = 0; i < 20; i++) advance(w, 'move', c);
  const p = new InternalStateSensor().read(w);
  expect(p.hunger).toBeCloseTo(0.1 + c.hungerRate);
  expect(p.thirst).toBeCloseTo(0.1 + c.thirstRate);
  expect(p.temperature).toBeGreaterThan(37);
  expect(p.fatigue).toBeCloseTo(c.effort);
  advance(w, 'rest', c);
  expect(w.physiology.energy).toBeGreaterThan(p.energy);
});
test('hidden changes leave sensor bytes, private memories and choices identical', () => {
  const a = scene(rock(2), plant(4), plant(20), plant(2, 1.5));
  const b = scene({ ...plant(5), toxicity: 9 }, rock(2), plant(-21), {
    ...plant(2, 1.5),
    nutrition: 99,
  });
  const brains = [new NPCBrain(), new NPCBrain()];
  for (let i = 0; i < 10; i++) {
    const [one, two] = [a, b].map((w, j) => {
      const o = sensors.read(w, { ...c, noise: 0.15 });
      brains[j].receive(o);
      advance(w, 'rest', c);
      return JSON.stringify(o);
    });
    expect(one).toEqual(two);
    expect(one).not.toMatch(
      /nutrition|toxicity|seed|kind|objects|"x"|"y"|targetId/,
    );
    expect(brains[0].serialize()).toBe(brains[1].serialize());
    expect(brains[0].propose()).toBe(brains[1].propose());
  }
});
test('observations are bounded frozen serializable projections', () => {
  const w = scene(
    ...Array.from({ length: 20 }, (_, i) => ({
      kind: 'water' as const,
      x: 1,
      y: i * 0.02,
      radius: 0.1,
      sound: 0.8,
      hue: 0.6,
    })),
  );
  Object.assign(w.body, { map: 'secret' });
  Object.assign(w.physiology, { species: 'secret' });
  const o = sensors.read(w, c);
  expect(o.vision).toHaveLength(12);
  expect(o.hearing).toHaveLength(8);
  expect(JSON.stringify(o)).not.toContain('secret');
  expect(JSON.parse(JSON.stringify(o))).toEqual(o);
  for (const x of [o, ...Object.values(o), ...o.vision, ...o.hearing])
    expect(Object.isFrozen(x)).toBe(true);
});
test('agent modules depend only on local cognition and DTO files', () => {
  const files = readdirSync('src/agent');
  for (const file of files) {
    expect(file).toMatch(/\.ts$/);
    const code = readFileSync('src/agent/' + file, 'utf8');
    for (const dep of ts.preProcessFile(code, true, true).importedFiles)
      expect(['./protocol', './brain']).toContain(dep.fileName);
    expect(code).not.toMatch(/\b(require|eval|import)\s*\(/);
  }
});

test('warning is a one-tick world event and never supplies source coordinates to cognition', () => {
  const w = scene();
  advance(w, 'warn', c);
  expect(w.warning).toEqual({ x: 0, y: 0 });
  expect(sensors.read(w, c)).not.toHaveProperty('warning');
  advance(w, 'stop', c);
  expect(w.warning).toBeNull();
});

test('nearby unseen sound origins in the same acoustic bin are indistinguishable', () => {
  const hear = (x: number) =>
    hearing.read(
      scene({ kind: 'water', x, y: 0.01, sound: 0.8, radius: 0.4, hue: 0.5 }),
      c,
    );
  expect(hear(-4.01)).toEqual(hear(-4.02));
  expect(hear(-4)[0].intensity - hear(-4.01)[0].intensity).toBe(1 / 64);
});
