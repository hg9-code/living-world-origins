import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { authority, models, worldOf } from '../src/biosphere/authority';
import { walker } from '../src/biosphere/terrain';
import { dot, normal, tangent } from '../src/planet/geometry';
import { RegionSnapshotManager } from '../src/planet/state';
import { validateMove } from '../src/survival/step';
import { environment } from '../src/training/environment';
import { decodeMovement, movementActions, movementTask } from '../src/training/movement';

test('motor schema is explicit and rejects unsupported actions', () => {
  expect(movementActions.map(decodeMovement)).toEqual(['move', 'left', 'right', 'stop', 'rest']);
  expect(() => decodeMovement('constructor')).toThrow('Invalid locomotion action schema');
});

test('natural11 committed movement, tangent heading, local input, reward and replay', async () => {
  const env = await environment(readFileSync('public/models/q1.json', 'utf8'));
  const snapshots = new RegionSnapshotManager();
  const reset = { seed: 73, world: 'natural11', movement: 'flat', reserve: true, reuseInitial: true, ticks: 5 } as const;
  const actor = await env.reset(reset);
  const track = async () => {
    const planet = await snapshots.restore(await env.checkpoint());
    return planet.regions.flatMap((region) => region.actors).find((item) => item.id === actor)!;
  };
  const before = await track();
  const initialHash = (await env.checkpoint()).hash;
  const play = async () => {
    const task = movementTask(1, 1);
    const output = [];
    for (const proposal of ['left','move','move','stop','rest'] as const) {
      let input;
      const result = await env.step((o) => {
        input = o;
        expect(Object.keys(o.locomotion!).sort()).toEqual(['blocked', 'slope']);
        expect(JSON.stringify(o)).not.toMatch(/"(up|position|forward|world|source|route|seed|reserveUsed|reason)"/);
        return proposal;
      });
      expect(result.accepted).toBe(true);
      expect(result.diagnostic?.reason).toBeNull();
      output.push({ proposal, moved: result.diagnostic?.movedMetres, turn: result.diagnostic?.headingDelta, reward: task.record(input!, result) });
      const now = await track();
      expect(dot(now.up, now.forward)).toBeCloseTo(0, 9);
      if (proposal === 'left') {
        expect(now.up).toEqual(before.up);
        expect(dot(now.forward, before.forward)).toBeCloseTo(Math.SQRT1_2, 8);
      }
    }
    expect(task.metrics().postTurnMetres).toBeCloseTo(0.2, 8);
    return output;
  };
  const first = await play();
  expect(first[1].moved).toBeGreaterThan(0);
  expect(first[1].reward).toBeGreaterThan(first[3].reward);
  expect((await track()).distance - before.distance).toBeCloseTo(0.2, 8);
  const endHash = (await env.checkpoint()).hash;
  await env.reset(reset);
  expect((await env.checkpoint()).hash).toBe(initialHash);
  expect(await play()).toEqual(first);
  expect((await env.checkpoint()).hash).toBe(endHash);

  for (const sign of [-1, 1]) {
    await env.reset({ ...reset, turnSteps: 2, walkwayMetres: 0.8, ticks: 3 });
    const start = await track();
    const action = sign < 0 ? 'right' : 'left';
    for (let count = 0; count < 2; count++) {
      const turned = await env.step(() => action);
      expect(turned.diagnostic?.headingDelta).toBe(sign * Math.PI / 4);
      expect(turned.diagnostic?.movedMetres).toBe(0);
    }
    const turned = await track();
    expect(dot(start.forward, turned.forward)).toBeCloseTo(0, 9);
    const expected = worldOf(128, 73, models.natural11).travel(turned, 0.1);
    const moved = await env.step(() => 'move');
    expect(moved.accepted).toBe(true);
    const end = await track();
    expect(dot(end.forward, expected.forward)).toBeCloseTo(1, 9);
    expect(dot(end.up, expected.up)).toBeCloseTo(1, 9);
    expect(dot(end.forward, end.up)).toBeCloseTo(0, 9);
  }

  await env.reset({ ...reset, founder: 73 % 6, movement: 'obstacle', ticks: 1 });
  const tree = await env.step(() => 'move');
  expect(tree.diagnostic).toMatchObject({ movedMetres: 0, reason: 'tree' });
  expect(tree.accepted).toBe(false);

  await env.reset({ ...reset, founder: 73 % 6, movement: 'shore', ticks: 3 });
  await env.step(() => 'right');
  await env.step(() => 'right');
  const bank = await env.step(() => 'move');
  expect(bank.diagnostic).toMatchObject({ movedMetres: 0, reason: 'slope' });
  expect(bank.accepted).toBe(false);
}, 180_000);

test('continuous natural11 depth is enforced before integration', () => {
  const w = worldOf(128, 73, models.natural11);
  const A = authority(w);
  const deep = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
    .map((v) => normal(v as [number, number, number]))
    .find((v) => A.depth(v) > walker.wade + 0.2);
  expect(deep).toBeDefined();
  const actor = { id: 'Kin-test', up: deep!, forward: tangent(deep!, [1, 0.5, 0.25]) } as Parameters<typeof validateMove>[1];
  const reasons: string[] = [];
  expect(validateMove(w, actor, 0.1, undefined, (reason) => reasons.push(reason))).toBe(0);
  expect(validateMove(w, actor, 1, undefined, (reason) => reasons.push(reason))).toBe(0);
  expect(reasons).toEqual(['depth', 'invalid-distance']);
});
