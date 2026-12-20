// Phase 12A-S2 survival probe: the S1 scenarios rerun under natural8
// (survival-1, forage-1, fauna-diet-1) on the real engine, plus the three
// continents' food and water access, query latency, tick cost, memory and
// checkpoint size. Only throwaway copies are edited (competition and
// regrowth set-ups, re-sealed through the validator, never saved).
//   node scripts/audit/s2-survival.mjs [out.json] [--ticks N]
import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { createServer } from "vite";

const args = process.argv.slice(2);
const out = args.find((a) => a.endsWith(".json")) ?? "s2-survival.json";
const TICKS = args.includes("--ticks") ? Number(args[args.indexOf("--ticks") + 1]) : 2400;
const SEED = 73;
const OWNER = "00000000-0000-4000-8000-0000000000a1";
const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { RegionSnapshotManager } = await v.ssrLoadModule("/src/planet/state.ts");
const { models, worldOf, authority } = await v.ssrLoadModule("/src/biosphere/authority.ts");
const { foodNear, sourceById } = await v.ssrLoadModule("/src/survival/resources.ts");
const { drinkNear, reach } = await v.ssrLoadModule("/src/survival/water.ts");
const S = await v.ssrLoadModule("/src/transport/scenarios.ts");
await v.close();

const snaps = new RegionSnapshotManager();
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const r3 = (x) => Math.round(x * 1000) / 1000;
const planet = (s) => JSON.parse(s.data);
const actorsOf = (p) => p.regions.flatMap((r) => r.actors.map((a) => ({ ...a, region: r.id })));
const wildOf = (p) => p.regions.flatMap((r) => r.wildlife ?? []);
const q = (a) => { const s = [...a].sort((x, y) => x - y); return { n: s.length, p50: r3(s[s.length >> 1]), p95: r3(s[Math.floor(s.length * 0.95)]), max: r3(s.at(-1)) }; };
const place = (a, up) => {
  const f = a.forward, k = f[0] * up[0] + f[1] * up[1] + f[2] * up[2];
  let g = [f[0] - k * up[0], f[1] - k * up[1], f[2] - k * up[2]];
  if (Math.hypot(...g) < 1e-6) g = Math.abs(up[0]) < 0.9 ? [1 - up[0] * up[0], -up[0] * up[1], -up[0] * up[2]] : [-up[1] * up[0], 1 - up[1] * up[1], -up[1] * up[2]];
  const n = Math.hypot(...g);
  a.up = [...up];
  a.forward = g.map((x) => x / n);
};
const report = { seed: SEED, ticks: TICKS, node: process.version, world: "natural8", scenarios: {}, continents: {}, latency: {}, perf: {}, checkpoint: {} };

// -------------------------------------------------------- long run ----
{
  const w = worldOf(128, SEED, models.natural8);
  const A = authority(w);
  let s = await sim.create(OWNER, SEED, false, { model: models.natural8, radius: 128 });
  const start = planet(s);
  const tickMs = [], bytes = [];
  const deaths = {}, track = {}, actions = {};
  let wet = 0;
  const wildStart = Object.fromEntries(wildOf(start).map((x) => [x.id, x.species]));
  const heap0 = process.memoryUsage().heapUsed;
  for (let t = 1; t <= TICKS; t++) {
    const t0 = performance.now();
    s = await sim.advance(s);
    tickMs.push(performance.now() - t0);
    bytes.push(s.data.length);
    const p = planet(s);
    for (const a of actorsOf(p)) {
      (actions[a.id] ??= {})[a.action] = (actions[a.id][a.action] ?? 0) + 1;
      if (A.depth(a.up) > 0.5) wet++;
      if (a.vitals.health <= 0 && deaths[a.id] === undefined)
        deaths[a.id] = { tick: t, cause: a.vitals.thirst >= 1 ? "thirst" : a.vitals.hunger >= 1 ? "hunger" : a.vitals.energy <= 0 ? "energy" : "other", hunger: r3(a.vitals.hunger), thirst: r3(a.vitals.thirst) };
      if (t % 300 === 0 || t === 1) (track[a.id] ??= []).push({ t, hunger: r3(a.vitals.hunger), thirst: r3(a.vitals.thirst), energy: r3(a.vitals.energy), health: r3(a.vitals.health), carry: (a.carry ?? []).map((e) => e.qty + " " + e.type).join(", "), moved: r3(a.distance) });
    }
  }
  const p = planet(s);
  const wildEnd = wildOf(p);
  report.scenarios.long = {
    ticks: TICKS,
    tickMs: q(tickMs),
    snapshotBytes: { start: s.data.length && bytes[0], end: bytes.at(-1), max: Math.max(...bytes), limit: 64000 },
    heapGrowthMB: r3((process.memoryUsage().heapUsed - heap0) / 1048576),
    rssMB: r3(process.memoryUsage().rss / 1048576),
    stats: p.survival.stats,
    deaths,
    survivors: actorsOf(p).filter((a) => a.vitals.health > 0).map((a) => a.id),
    actorStepsInDeepWater: wet,
    vitals: track,
    actions,
    learnedCues: Object.fromEntries(actorsOf(p).map((a) => [a.id, a.forage?.cues ?? []])),
    wildlife: {
      start: Object.keys(wildStart).length,
      end: wildEnd.length,
      removed: Object.entries(wildStart).filter(([id]) => !wildEnd.some((x) => x.id === id)).map(([id, sp]) => id + ":" + sp),
      hunger: q(wildEnd.map((x) => x.hunger)),
      thirst: q(wildEnd.map((x) => x.thirst)),
      energy: q(wildEnd.map((x) => x.energy)),
    },
    foodDeltas: p.regions.map((r) => r.id + ":" + r.food.length).join(" "),
    biomassDeltas: p.regions.map((r) => r.id + ":" + r.biomass.length).join(" "),
  };
  report.start = start;
  console.log("long run", r3(tickMs.reduce((a, b) => a + b) / TICKS), "ms/tick; deaths", Object.keys(deaths).join(","));
}

// --------------------------------------------- three continents ----
{
  const w = worldOf(128, SEED, models.natural8);
  const start = report.start;
  delete report.start;
  for (const a of actorsOf(start)) {
    const tf = performance.now();
    const food = foodNear(w, a.up, 40).sort((x, y) => w.distance(a.up, x.position) - w.distance(a.up, y.position));
    const foodMs = performance.now() - tf;
    const td = performance.now();
    const fresh = drinkNear(w, a.up, 60);
    const drinkMs = performance.now() - td;
    const salt = drinkNear(w, a.up, 60, true).filter((x) => !x.fresh);
    const route = (to) => {
      if (!to) return null;
      const t0 = performance.now();
      const r = reach(w, a.up, to, 0.6, 4000);
      return { ok: r.ok, metres: r.ok ? r3(r.metres) : null, expanded: r.expanded, ms: r3(performance.now() - t0) };
    };
    const berry = food.find((f) => f.kind === "berry-bush");
    report.continents[a.id] = {
      region: a.region,
      food40m: { total: food.length, berry: food.filter((f) => f.kind === "berry-bush").length, nut: food.filter((f) => f.kind === "nut-tree").length, nearestM: food[0] ? r3(w.distance(a.up, food[0].position)) : null },
      nearestBerryRoute: berry ? { metres: r3(w.distance(a.up, berry.position)), ...route(berry.position) } : null,
      freshWater60m: fresh.length,
      nearestFresh: fresh[0] ? { metres: r3(fresh[0].metres), depth: r3(fresh[0].depth), current: r3(fresh[0].current), route: route(fresh[0].bank) } : null,
      nearestSaltM: salt[0] ? r3(salt[0].metres) : null,
      queryMs: { food40: r3(foodMs), drink60: r3(drinkMs) },
    };
  }
}

// --------------------------------------------------- query latency ----
{
  const w = worldOf(128, SEED, models.natural8);
  const pts = [];
  // 400 deterministic points on land around the founders (cold caches).
  const start = actorsOf(planet(await sim.create(OWNER, SEED, false, { model: models.natural8, radius: 128 })));
  for (let i = 0; i < 400; i++) {
    const a = start[i % start.length];
    const ang = i * 2.399963;
    pts.push(w.travel({ up: a.up, forward: w.ground({ up: a.up, forward: [Math.cos(ang), Math.sin(ang), 0.31] }).forward }, 5 + (i % 40) * 2).up);
  }
  const time = (f) => pts.map((v) => { const t = performance.now(); f(v); return performance.now() - t; });
  report.latency = {
    foodNear9mCold: q(time((v) => foodNear(w, v, 9))),
    foodNear9mWarm: q(time((v) => foodNear(w, v, 9))),
    drinkNear40mCold: q(time((v) => drinkNear(w, v, 40))),
    drinkNear40mWarm: q(time((v) => drinkNear(w, v, 40))),
    sourceById: q(time((v) => { const f = foodNear(w, v, 9)[0]; if (f) sourceById(w, f.id); })),
    s1Reference: { floraScanMs: 6300, walkRouteAStarMs: 13000, note: "S1 worst cases (docs/FOOD_SURVIVAL_AUDIT.md)" },
  };
}

// ---------------------------- competition / depletion / regrowth ----
{
  const base = planet(await sim.create(OWNER, SEED, false, { model: models.natural8, radius: 128 }));
  const w = worldOf(128, SEED, models.natural8);
  const W = base.regions.find((r) => r.id === "W");
  const [a, b] = W.actors.filter((x) => /^Kin-A/.test(x.id));
  const bush = foodNear(w, a.up, 9).find((f) => f.kind === "berry-bush" && f.position && w.distance(f.position, a.up) < 9);
  // One unit left; both hungry, both beside it.
  W.food = [[bush.id, 1, 0]];
  for (const x of [a, b]) {
    place(x, w.travel({ up: bush.position, forward: x === a ? x.forward : x.forward.map((c) => -c) }, 0.6).up);
    x.vitals = { ...x.vitals, hunger: 0.9, thirst: 0.1 };
  }
  let s = await snaps.seal(base);
  const seq = [];
  for (let t = 1; t <= 4; t++) {
    s = await sim.advance(s);
    const p = planet(s);
    const r = p.regions.find((x) => x.id === "W");
    seq.push({ t, units: (r.food.find(([id]) => id === bush.id) ?? [bush.id, bush.max])[1], carry: r.actors.filter((x) => x.id === a.id || x.id === b.id).map((x) => x.id + ":" + (x.carry ?? []).map((e) => e.qty + e.type).join("+")), harvests: p.survival.log.filter((e) => e.kind === "harvest" && e.target === bush.id).map((e) => e.entity + "@" + e.tick) });
  }
  report.scenarios.competition = { setup: `${a.id} and ${b.id} at ${bush.id} with 1 unit left, hunger 0.9`, seq };
  // Regrowth of the same bush from 0 (season- and habitat-aware).
  const p = planet(s);
  const regrow = [];
  let last = (p.regions.find((x) => x.id === "W").food.find(([id]) => id === bush.id) ?? [0, bush.max])[1];
  for (let t = 1; t <= 900 && regrow.length < 3; t++) {
    s = await sim.advance(s);
    const r = planet(s).regions.find((x) => x.id === "W");
    const u = (r.food.find(([id]) => id === bush.id) ?? [bush.id, bush.max])[1];
    if (u !== last) regrow.push({ tick: r.tick, units: u });
    last = u;
  }
  report.scenarios.regrowth = { source: bush.id, kind: bush.kind, max: bush.max, regrowTicks: bush.regrowTicks, habitat: bush.habitat, changes: regrow };
}

// ------------------------------------------------ transported food ----
{
  const t0 = performance.now();
  const fv = await S.foodVoyageScenario(sim);
  report.scenarios.transport = {
    results: Object.fromEntries(Object.entries(fv.results).map(([k, r]) => [k, r.ok ? "ok" : "refused: " + r.reason])),
    sailTicks: fv.ticks,
    ticksUntilEaten: fv.waited,
    ate: fv.ate,
    totals: fv.run.p.transport.totals,
    wallS: r3((performance.now() - t0) / 1000),
  };
}

// ----------------------------------------------- checkpoint determinism ----
{
  let s = await sim.create(OWNER, SEED, false, { model: models.natural8, radius: 128 });
  for (let t = 0; t < 200; t++) s = await sim.advance(s);
  const mid = JSON.parse(JSON.stringify(s));
  let a = s, b = mid;
  for (let t = 0; t < 200; t++) a = await sim.advance(a);
  for (let t = 0; t < 200; t++) b = await sim.advance(b);
  const t0 = performance.now();
  await sim.restore(a);
  report.checkpoint = { uninterruptedHash: a.hash, restoredHash: b.hash, identical: a.hash === b.hash, bytes: a.data.length, survivalBytes: JSON.stringify({ s: planet(a).survival, f: planet(a).regions.map((r) => [r.food, r.biomass, r.actors.map((x) => [x.carry, x.forage])]) }).length, restoreMs: r3(performance.now() - t0) };
}
report.perf = { rssMB: r3(process.memoryUsage().rss / 1048576), heapMB: r3(process.memoryUsage().heapUsed / 1048576) };
writeFileSync(out, JSON.stringify(report, null, 1));
console.log("wrote", out);
process.exit(0);
