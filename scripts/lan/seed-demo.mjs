// Seeds the LAN demo world (M2R.1): runs `demoFleetScenario` (R512
// natural7: raft on a river with two founders and a hare, sailboat with
// crew and goods at sea, boat along the coast; all by authoritative
// commands) and writes the sealed snapshot for `sim:host fork --import`.
//   node scripts/lan/seed-demo.mjs <out.json>
import { openSync, writeFileSync, closeSync, fsyncSync, renameSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const out = process.argv[2];
if (!out) throw new Error('usage: seed-demo.mjs <out.json>');
const v = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule('/src/host/engine.ts');
const { demoFleetScenario } = await v.ssrLoadModule('/src/transport/scenarios.ts');
await v.close();
const sim = await engine(readFileSync('public/models/q1.json', 'utf8'));
const t0 = performance.now();
const d = await demoFleetScenario(sim);
const vessels = d.run.p.regions.flatMap((r) => r.vessels ?? []);
const summary = {
  tick: d.run.tick(),
  seconds: Math.round((performance.now() - t0) / 100) / 10,
  vessels: vessels.map((x) => ({ id: x.id, type: x.type, status: x.status, passengers: x.passengers.map((p) => p.id), animals: x.animals.map((a) => a.id), cargo: x.cargo.map((c) => c.type + '×' + c.qty) })),
  hares: d.run.p.regions.flatMap((r) => r.wildlife ?? []).filter((x) => vessels.some((v) => v.animals.some((a) => a.id === x.id))).map((x) => x.id + ' age ' + x.age),
  refused: Object.entries(d.results).filter(([, r]) => !r.ok).map(([k, r]) => k + ': ' + r.reason),
};
const tmp = out + '.' + process.pid + '.tmp';
const fd = openSync(tmp, 'wx', 0o600);
writeFileSync(fd, JSON.stringify(d.run.s));
fsyncSync(fd);
closeSync(fd);
renameSync(tmp, out);
console.log(JSON.stringify(summary));
await sim.planner.close();
process.exit(0);
