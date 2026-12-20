// Host cost of the natural4 world against natural3 (Phase 12A.1R.2-OPT.4R):
// through the real engine (create, advance, restore) at one radius, the
// median advance time per tick over a run of ticks, restore time, snapshot
// size, wildlife counts by species and by state, region crossings and the
// number of entities that ever ended a tick below the ground. Times are
// wall clock on this machine (Node, one thread).
// M1: an optional third argument lists the worlds (default natural3,natural4;
// e.g. natural3,natural4,natural5).
//   node scripts/wildlife-bench.mjs [radius=128] [ticks=120] [worlds=natural3,natural4]
import { createServer } from "vite";
import { readFileSync } from "node:fs";

const [R = "128", T = "120", W = "natural3,natural4"] = process.argv.slice(2);
const radius = Number(R),
  ticks = Number(T);
const v = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { models, authority, worldOf } = await v.ssrLoadModule("/src/biosphere/authority.ts");
await v.close();
const owner = "11111111-2222-4333-8444-555555555555";
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const p95 = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];
const out = { radius, ticks, worlds: {} };
const worlds = W.split(",");
for (const world of worlds) if (!models[world]) throw Error("Unknown world " + world);
for (const world of worlds) {
  const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
  const t0 = performance.now();
  let s = await sim.create(owner, 73, true, { model: models[world], radius });
  const createMs = performance.now() - t0;
  const A = authority(worldOf(radius, 73, models[world]));
  const times = [];
  let below = 0;
  const states = {};
  for (let i = 0; i < ticks; i++) {
    const t = performance.now();
    s = await sim.advance(s);
    times.push(performance.now() - t);
    if (models[world].fauna && i % 10 === 9) {
      const p = await sim.restore(s);
      for (const r of p.regions)
        for (const x of r.wildlife ?? []) {
          states[x.state] = (states[x.state] ?? 0) + 1;
          const g = A.relief.sample(x.up);
          const ground = g.land < 0 ? Math.max(g.height, g.water ?? 0) : g.height;
          if (x.alt < ground - 0.05) below++;
        }
    }
  }
  const tr = performance.now();
  const p = await sim.restore(s);
  const restoreMs = performance.now() - tr;
  const wild = p.regions.flatMap((r) => r.wildlife ?? []);
  const species = {};
  for (const x of wild) species[x.species] = (species[x.species] ?? 0) + 1;
  out.worlds[world] = {
    createMs: Math.round(createMs),
    advanceMedianMs: +med(times.slice(10)).toFixed(2),
    advanceP95Ms: +p95(times.slice(10)).toFixed(2),
    restoreMs: +restoreMs.toFixed(2),
    snapshotBytes: JSON.stringify(p).length,
    wildlife: wild.length,
    species,
    statesSampled: states,
    crossings: p.fauna?.crossings ?? 0,
    belowGround: below,
  };
}
console.log(JSON.stringify(out, null, 1));
