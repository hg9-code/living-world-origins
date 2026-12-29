import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { environment } from '../src/training/environment';
import { models, worldOf } from '../src/biosphere/authority';

it('validates natural11 contact and walks out of both recovery fixture families', async () => {
  const env=await environment(readFileSync('public/models/q1.json','utf8'));
  const world=worldOf(128,73,models.natural11);
  for(const recovery of ['blocked','pocket'] as const) {
    const options={ seed:73, ticks:32, reserve:true, world:'natural11' as const, founder:0, recovery, reuseInitial:true };
    await env.reset(options);
    const proof=env.recoveryProof()!;
    const spawn=await env.pose();
    expect(proof.blockedDirections).toBeGreaterThanOrEqual(recovery==='pocket'?3:1);
    const contact=await env.step(()=> 'move');
    expect(contact.blocked).toBe(true);
    expect(contact.diagnostic?.movedMetres).toBe(0);
    const afterContact=await env.pose();
    expect(afterContact.up).toEqual(spawn.up);
    afterContact.forward.forEach((value,i)=>expect(value).toBeCloseTo(spawn.forward[i],10));
    for(let i=0;i<Math.abs(proof.turn);i++)
      expect((await env.step(()=>proof.turn>0?'left':'right')).accepted).toBe(true);
    for(let i=0;i<proof.steps;i++) expect((await env.step(()=> 'move')).blocked).toBe(false);
    expect(world.distance((await env.pose()).up,proof.goal.up)).toBeLessThan(0.001);
    await env.reset(options);
    expect(env.recoveryProof()).toEqual(proof);
    expect(await env.pose()).toEqual(spawn);
  }
},180_000);
