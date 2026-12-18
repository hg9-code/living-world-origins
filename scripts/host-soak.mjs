import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { engine } = await server.ssrLoadModule('/src/host/engine.ts');
const sim = await engine(readFileSync('public/models/q1.json', 'utf8'));
await server.close();
let snapshot = await sim.create(crypto.randomUUID());
const start = performance.now(),
  cpu = process.cpuUsage();
let maxBytes = 0,
  peakRss = 0;
for (let i = 1; i <= 10000; i++) {
  snapshot = await sim.advance(snapshot);
  maxBytes = Math.max(snapshot.data.length, maxBytes);
  if (i % 1000 === 0) {
    const world = await sim.restore(JSON.parse(JSON.stringify(snapshot)));
    assert.equal(world.regions[0].tick, i);
    const list = world.regions.flatMap((x) => x.actors);
    assert.equal(list.length, 5);
    const minds = list.filter((x) => x.brain);
    assert.equal(minds.length, 2);
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
    console.log(
      i,
      minds.map((x) => [x.id, x.meals, x.vitals.health, x.brain.attempts]),
    );
  }
}
const cost = process.cpuUsage(cpu);
console.log({
  wallMs: performance.now() - start,
  cpuMs: (cost.user + cost.system) / 1000,
  maxBytes,
  peakRss,
});
