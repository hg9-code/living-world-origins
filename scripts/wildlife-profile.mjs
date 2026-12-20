// Wildlife cost profile (Phase 12A.1R.2-OPT.4R.4-M1): where a natural4 tick
// spends its time. Runs the real engine at one radius and, separately,
// stepWildlife alone on the same founders, counting the authoritative
// queries it makes (relief samples, flora obstacle queries and the
// placements they scan) and timing every species. Deterministic inputs;
// times are wall clock on this machine (Node, one thread).
//   node scripts/wildlife-profile.mjs [world=natural4] [radius=128] [ticks=120]
import { createServer } from "vite";
import { readFileSync } from "node:fs";

const [world = "natural4", R = "128", T = "120"] = process.argv.slice(2);
const radius = Number(R),
  ticks = Number(T);
const v = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { models, authority, worldOf, floraOf } = await v.ssrLoadModule("/src/biosphere/authority.ts");
const W = await v.ssrLoadModule("/src/biosphere/wildlife.ts");
const { region } = await v.ssrLoadModule("/src/planet/geometry.ts");
await v.close();
const owner = "11111111-2222-4333-8444-555555555555";
const q = (a, p) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
const stats = (a) => ({ p50: +q(a, 0.5).toFixed(2), p95: +q(a, 0.95).toFixed(2), max: +Math.max(...a).toFixed(2) });

// 1. The engine tick, end to end.
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
let s = await sim.create(owner, 73, true, { model: models[world], radius });
const advance = [];
for (let i = 0; i < ticks; i++) {
  const t = performance.now();
  s = await sim.advance(s);
  advance.push(performance.now() - t);
}

// 2. stepWildlife alone, region by region, with query counters.
const w = worldOf(radius, 73, models[world]);
const A = authority(w);
const counts = { sample: 0, obstacles: 0, scanned: 0 };
const relief = A.relief,
  flora = floraOf(w);
// Flora queries: obstacles (rectangle, before M1) and, where the build has
// them, the M1 exact-disc queries solids and trees; all counted together.
const sample = relief.sample;
const queries = ["obstacles", "solids", "trees"].filter((k) => typeof flora[k] === "function");
const original = Object.fromEntries(queries.map((k) => [k, flora[k]]));
relief.sample = (x) => (counts.sample++, sample(x));
for (const k of queries)
  flora[k] = (x, m, inc) => {
    counts.obstacles++;
    const r = original[k](x, m, inc);
    counts.scanned += r.length;
    return r;
  };
const list = W.spawnWildlife(w);
const regions = new Map();
for (const x of list) {
  const f = region(x.up);
  if (!regions.has(f)) regions.set(f, []);
  regions.get(f).push(x);
}
const wildTick = [];
const perSpecies = {};
const perQuery = {};
const heap0 = process.memoryUsage().heapUsed;
for (let t = 1; t <= ticks; t++) {
  const t0 = performance.now();
  for (const x of list) {
    const c0 = { ...counts };
    const a = performance.now();
    W.stepWildlife([x], w, t);
    const ms = performance.now() - a;
    const k = x.species + (W.airborne(x.state) ? ":air" : ":ground");
    perSpecies[x.species] = (perSpecies[x.species] ?? 0) + ms;
    const pq = (perQuery[k] ??= { steps: 0, ms: 0, sample: 0, obstacles: 0, scanned: 0 });
    pq.steps++;
    pq.ms += ms;
    for (const key of ["sample", "obstacles", "scanned"]) pq[key] += counts[key] - c0[key];
  }
  wildTick.push(performance.now() - t0);
}
relief.sample = sample;
for (const k of queries) flora[k] = original[k];
const out = {
  world,
  radius,
  ticks,
  engineAdvanceMs: stats(advance.slice(10)),
  wildlifeOnlyTickMs: stats(wildTick.slice(10)),
  entities: list.length,
  perSpeciesMsPerTick: Object.fromEntries(Object.entries(perSpecies).map(([k, x]) => [k, +(x / ticks).toFixed(3)])),
  floraQueries: queries,
  queriesPerTick: { sample: Math.round(counts.sample / ticks), obstacles: Math.round(counts.obstacles / ticks), placementsReturned: Math.round(counts.scanned / ticks) },
  perState: Object.fromEntries(
    Object.entries(perQuery).map(([k, x]) => [
      k,
      { steps: x.steps, msPerStep: +(x.ms / x.steps).toFixed(3), samplesPerStep: +(x.sample / x.steps).toFixed(1), obstaclesPerStep: +(x.obstacles / x.steps).toFixed(1) },
    ]),
  ),
  heapGrowthMB: +((process.memoryUsage().heapUsed - heap0) / 1048576).toFixed(1),
  rssMB: +(process.memoryUsage().rss / 1048576).toFixed(0),
};
console.log(JSON.stringify(out, null, 1));
