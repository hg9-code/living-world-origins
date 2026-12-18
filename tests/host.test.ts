import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { engine } from '../src/host/engine';
import { ClientReconnectionManager } from '../src/host/client';
import { id } from '../src/peer/fields';
const model = readFileSync('public/models/q1.json', 'utf8');
it('recovers committed public frames without private records, rejects stale or alien worlds', async () => {
  const sim = await engine(model),
    s = await sim.create(id()),
    client = new ClientReconnectionManager();
  const frame = async (snapshot: typeof s) => ({
    ...(await sim.view(snapshot)),
    term: 1,
    leader: 'A',
    paused: false,
  });
  const first = await frame(s);
  client.accept(first);
  let next = s;
  for (let n = 0; n < 40; n++) next = await sim.advance(next);
  client.accept(await frame(next));
  expect(JSON.stringify(client.current)).not.toContain('brain');
  expect(() => client.accept(first)).toThrow();
  const other = await frame(await sim.create(id()));
  expect(() => client.accept({ ...other, revision: 99 })).toThrow();
  const before = await sim.restore(next),
    after = await sim.restore(await sim.transfer(next, id()));
  expect(after.regions.map((r) => r.actors)).toEqual(
    before.regions.map((r) => r.actors),
  );
  expect(
    after.regions.every((r, i) => r.epoch === before.regions[i].epoch + 1),
  ).toBe(true);
  await expect(sim.advance({ ...next, data: s.data })).rejects.toThrow();
});
import { seasonAt, census } from '../src/host/ecology';
it('conserves stock under seasonal renewal, migration and restart', async () => {
  const sim = await engine(model);
  let s = await sim.create(id(), 72);
  const visited = new Set<string>();
  for (let i = 1; i <= 1801; i++) {
    const a = await sim.restore(s);
    if (i === 600)
      expect(await sim.advance(JSON.parse(JSON.stringify(s)))).toEqual(
        await sim.advance(s),
      );
    s = await sim.advance(s);
    const b = await sim.restore(s);
    let spent = 0;
    for (const [j, r] of a.regions.entries()) {
      const climate = seasonAt(i, r.seed, r.id);
      if (!j) visited.add(climate.season);
      for (const [k, p] of r.patches.entries()) {
        const after = b.regions[j].patches[k].stock;
        const available = Math.min(
          3,
          p.stock +
            Number(i % (p.kind === 'plant' ? climate.growthTicks : 30) === 0),
        );
        if (after < 0 || after > available) throw Error('Stock out of range');
        spent += available - after;
      }
    }
    if (spent !== census(b).intakes - census(a).intakes)
      throw Error('Resource imbalance');
  }
  expect(visited.size).toBe(4);
  expect((await sim.view(s)).census.intakes).toBeGreaterThan(0);
}, 30000);
