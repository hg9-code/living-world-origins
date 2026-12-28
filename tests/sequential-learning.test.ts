import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { models, authority, worldOf } from '../src/biosphere/authority';
import { environment } from '../src/training/environment';
import { navigationMemory } from '../src/training/navigation-memory';
import type { ExperimentInput, ExperimentOutcome } from '../src/survival/experiment';
import { characterShape } from '../src/biosphere/body';

test('natural O3-B proof replays through the authoritative engine without entering policy inputs', async () => {
  const env = await environment(readFileSync('public/models/q1.json', 'utf8'));
  const options = { seed: 73, world: 'natural11', founder: 1, ticks: 40, reserve: true, sequential: 'O3-B' } as const;
  const actor = await env.reset(options);
  const proof = env.sequentialProof()!;
  const w = worldOf(128, 73, models.natural11);
  const blocked = (pose: typeof proof.spawn) =>
    authority(w).blocked(pose.up, w.travel(pose, 0.1).up, characterShape(actor).radius);
  expect(blocked(proof.spawn)).toMatchObject({ obstacle: proof.first, reason: 'tree' });
  expect(blocked(proof.approach)).toMatchObject({ obstacle: proof.second, reason: 'rock' });
  expect(proof.first).not.toEqual(proof.second);
  expect(proof.steps).toBeGreaterThanOrEqual(3);

  const turns = (n: number) => Array.from({ length: Math.abs(n) }, () => n < 0 ? 'right' as const : 'left' as const);
  const walks = (n: number) => Array.from({ length: n }, () => 'move' as const);
  const commands = [...turns(proof.firstTurn), ...walks(proof.steps), ...turns(proof.secondTurn), ...walks(proof.finishSteps)];
  let endHash = '';
  for (let repeat = 0; repeat < 2; repeat++) {
    await env.reset(options);
    expect(env.sequentialProof()).toEqual(proof);
    for (const command of commands) {
      const outcome = await env.step((input) => {
        expect(Object.keys(input.locomotion!).sort()).toEqual(['blocked', 'slope']);
        expect(input).not.toHaveProperty('sequentialProof');
        expect(input).not.toHaveProperty('goal');
        return command;
      });
      expect(outcome.accepted).toBe(true);
    }
    expect(w.distance((await env.pose()).up, proof.goal.up)).toBeLessThan(0.001);
    const hash = (await env.checkpoint()).hash;
    if (repeat) expect(hash).toEqual(endHash);
    endHash = hash;
  }
}, 180_000);

test('episode-private memory penalizes repeated blocks and does not pay for opposite stationary turns', () => {
  const input = { locomotion: { blocked: [false,true,false], slope: 0 },
    observation: { physiology: { energy: 1 } } } as unknown as ExperimentInput;
  const outcome = (turn: number, metres: number, blocked = false) => ({
    blocked, accepted: !blocked, physiology: { energy: 1 },
    diagnostic: { headingDelta: turn, movedMetres: metres },
  }) as ExperimentOutcome;
  const memory = navigationMemory();
  const isolated = navigationMemory();
  const first = memory.record(input, outcome(0, 0, true));
  expect(memory.record(input, outcome(0, 0, true))).toBeLessThan(first);
  expect(memory.key(input, 'base')).not.toEqual(isolated.key(input, 'base'));
  expect(memory.record(input, outcome(Math.PI / 4, 0))).toBeLessThan(0);
  expect(memory.record(input, outcome(-Math.PI / 4, 0))).toBeLessThan(0);
  expect(memory.record(input, outcome(0, 0.1))).toBeGreaterThan(0);
});
