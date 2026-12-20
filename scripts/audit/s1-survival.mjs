// Phase 12A-S1 survival audit probe (read-only).
//
// Runs the real authoritative engine (src/host/engine.ts) on fixed seeds and
// records what actually happens to food, water and survival state. It never
// changes a rule: worlds are created and advanced through the engine API;
// the only state edits are on throwaway copies for the competition,
// depletion and regeneration scenarios (re-sealed, never saved).
//   node scripts/audit/s1-survival.mjs [out.json] [--ticks N]
import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { createServer } from "vite";

const args = process.argv.slice(2);
const out = args.find((a) => a.endsWith(".json")) ?? "s1-survival.json";
const ticksArg = args.indexOf("--ticks");
const TICKS = ticksArg >= 0 ? Number(args[ticksArg + 1]) : 2400;
const SEED = 73;
const OWNER = "00000000-0000-4000-8000-0000000000a1";

const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { RegionSnapshotManager } = await v.ssrLoadModule("/src/planet/state.ts");
const { models, worldOf, authority } = await v.ssrLoadModule("/src/biosphere/authority.ts");
const { walkRoute } = await v.ssrLoadModule("/src/transport/route.ts");
const { walkerOf } = await v.ssrLoadModule("/src/transport/vessels.ts");
const { simulate, borders } = await v.ssrLoadModule("/src/planet/simulation.ts");
const { stepWildlife } = await v.ssrLoadModule("/src/biosphere/wildlife.ts");
const { seasonAt } = await v.ssrLoadModule("/src/host/ecology.ts");
const { faceCoordinates } = await v.ssrLoadModule("/src/biosphere/flora.ts");
await v.close();

const snaps = new RegionSnapshotManager();
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const report = { seed: SEED, ticks: TICKS, node: process.version, scenarios: {}, census: {}, continents: {}, perf: {}, checkpoint: {} };
const r3 = (x) => Math.round(x * 1000) / 1000;
const planet = (s) => JSON.parse(s.data);
const place = (a, up) => {
  const f = a.forward, k = f[0] * up[0] + f[1] * up[1] + f[2] * up[2];
  let g = [f[0] - k * up[0], f[1] - k * up[1], f[2] - k * up[2]];
  if (Math.hypot(...g) < 1e-6) g = Math.abs(up[0]) < 0.9 ? [1 - up[0] * up[0], -up[0] * up[1], -up[0] * up[2]] : [-up[1] * up[0], 1 - up[1] * up[1], -up[1] * up[2]];
  const n = Math.hypot(...g);
  a.up = [...up];
  a.forward = g.map((x) => x / n);
};
const reseal = async (p) => {
  try { return await snaps.seal(p); }
  catch (e) {
    for (const a of actorsOf(p)) console.error("debug", a.id, a.policy?.slice(0, 8), a.age, a.meals, a.action, a.memory, a.previous);
    throw e;
  }
};
const actorsOf = (p) => p.regions.flatMap((r) => r.actors.map((a) => ({ ...a, region: r.id })));
const wildOf = (p) => p.regions.flatMap((r) => r.wildlife ?? []);

// ------------------------------------------------------------ census ----
for (const world of ["natural5", "natural6", "natural7"])
  for (const ecology of [false, true]) {
    const s = await sim.create(OWNER, SEED, ecology, { model: models[world], radius: 128 });
    const p = planet(s);
    report.census[`${world}${ecology ? "+ecology" : ""}`] = {
      bytes: s.data.length,
      life: !!p.life,
      fauna: !!p.fauna,
      actors: actorsOf(p).map((a) => ({ id: a.id, region: a.region, policy: a.policy === "orbit" || a.policy === "grazer" || a.policy === "survey" ? a.policy : "pinned-rl", brain: !!a.brain, vitals: a.vitals })),
      wildlife: Object.fromEntries(Object.entries(wildOf(p).reduce((m, x) => ((m[x.species] = (m[x.species] ?? 0) + 1), m), {}))),
      patches: p.regions.map((r) => ({ region: r.id, patches: r.patches.map((x) => ({ kind: x.kind, stock: x.stock })) })),
      stores: p.regions.reduce((n, r) => n + (r.stores?.length ?? 0), 0),
    };
  }

// --------------------------------------------- long run, per world mode ----
async function longRun(world, ecology, ticks) {
  let s = await sim.create(OWNER, SEED, ecology, { model: models[world], radius: 128 });
  const p0 = planet(s);
  const w = worldOf(128, SEED, models[world]);
  const A = authority(w);
  const track = {};
  const actions = {};
  const wild = {};
  const stockLog = [];
  const deathsAt = {};
  let wetSteps = 0;
  const wetBy = {};
  const stress = {};
  const tickMs = [];
  for (let t = 1; t <= ticks; t++) {
    const t0 = performance.now();
    s = await sim.advance(s);
    tickMs.push(performance.now() - t0);
    const p = planet(s);
    for (const a of actorsOf(p)) {
      (actions[a.id] ??= {})[a.action] = (actions[a.id][a.action] ?? 0) + 1;
      if (a.vitals.health <= 0 && deathsAt[a.id] === undefined) deathsAt[a.id] = t;
      if (A.depth(a.up) > 0.5) (wetSteps++, (wetBy[a.id] = (wetBy[a.id] ?? 0) + 1));
      if (a.vitals.health > 0) {
        const v = a.vitals, o = (stress[a.id] ??= { hunger: 0, thirst: 0, energy: 0, temperature: 0, firstStress: null, maxTempDev: 0 });
        const st = [v.hunger >= 1 && "hunger", v.thirst >= 1 && "thirst", v.energy <= 0 && "energy", Math.abs(v.temperature - 37) > 2 && "temperature"].filter(Boolean);
        for (const k of st) o[k]++;
        if (st.length && o.firstStress === null) o.firstStress = { t, causes: st };
        o.maxTempDev = Math.max(o.maxTempDev, r3(Math.abs(v.temperature - 37)));
      }
      if (t % 200 === 0 || t === 1) (track[a.id] ??= []).push({ t, ...Object.fromEntries(Object.entries(a.vitals).map(([k, x]) => [k, r3(x)])), meals: a.meals, moved: r3(a.distance) });
    }
    for (const x of wildOf(p)) {
      const k = x.species;
      const o = (wild[k] ??= { states: {}, energyMin: 1, energyMax: 0, ids: new Set() });
      o.states[x.state] = (o.states[x.state] ?? 0) + 1;
      o.energyMin = Math.min(o.energyMin, x.energy);
      o.energyMax = Math.max(o.energyMax, x.energy);
      o.ids.add(x.id);
    }
    if (t % 50 === 0) stockLog.push({ t, stock: p.regions.map((r) => r.id + ":" + r.patches.map((x) => x.stock).join("/")).join(" ") });
  }
  const p = planet(s);
  const sorted = [...tickMs].sort((a, b) => a - b);
  return {
    final: s,
    start: p0,
    result: {
      world,
      ecology,
      ticks,
      tickMs: { p50: r3(sorted[sorted.length >> 1]), p95: r3(sorted[Math.floor(sorted.length * 0.95)]), max: r3(sorted.at(-1)) },
      vitals: track,
      actions,
      deathsAt,
      survivors: actorsOf(p).map((a) => a.id),
      actorStepsInDeepWater: wetSteps,
      deepWaterBy: wetBy,
      stressTicks: stress,
      wildlife: Object.fromEntries(Object.entries(wild).map(([k, o]) => [k, { states: o.states, energyMin: r3(o.energyMin), energyMax: r3(o.energyMax), entities: o.ids.size }])),
      wildlifeAtEnd: wildOf(p).length,
      faunaDeaths: p.fauna?.deaths ?? null,
      lifeDeaths: p.life?.deaths ?? null,
      lifeBirths: p.life?.births ?? null,
      stock: stockLog.filter((_, i) => i % 4 === 0),
    },
  };
}
const runs = {};
for (const [world, eco] of [["natural7", false], ["natural7", true], ["natural5", false]]) {
  const t0 = performance.now();
  const r = await longRun(world, eco, TICKS);
  r.result.wallS = r3((performance.now() - t0) / 1000);
  runs[`${world}${eco ? "+ecology" : ""}`] = r;
  report.scenarios[`long:${world}${eco ? "+ecology" : ""}`] = r.result;
  console.log("long run", world, eco ? "+ecology" : "", r.result.wallS, "s");
}

// ------------------------------------------- three continents: access ----
{
  const world = "natural7";
  const w = worldOf(128, SEED, models[world]);
  const A = authority(w);
  const p = runs["natural7"].start;
  const out = {};
  const ring = (c, maxM, step, test) => {
    for (let d = step; d <= maxM; d += step)
      for (let k = 0; k < 32; k++) {
        const a = (k * Math.PI) / 16;
        const f = w.travel({ up: c, forward: w.ground({ up: c, forward: [Math.cos(a), Math.sin(a), 0.37] }).forward }, d).up;
        if (test(f)) return { at: f, metres: d };
      }
    return null;
  };
  const { radius, cap } = walkerOf("Kin-A1");
  for (const r of p.regions)
    for (const a of r.actors) {
      if (!/^Kin-|^Fern|^Nova/.test(a.id)) continue;
      const plant = r.patches.find((x) => x.kind === "plant");
      const water = r.patches.find((x) => x.kind === "water");
      const terrainWater = ring(a.up, 400, 4, (f) => A.depth(f) > 0.05);
      const shore = terrainWater && ring(terrainWater.at, 20, 1, (f) => A.depth(f) === 0 && A.standable(f, radius, cap));
      const reach = (to) => {
        if (!to) return null;
        const t0 = performance.now();
        const res = walkRoute(w, A.blocked, radius, cap, a.up, to, 600);
        return { ok: res.ok, metres: res.ok ? r3(res.metres) : null, reason: res.ok ? null : res.reason, ms: r3(performance.now() - t0) };
      };
      out[a.id] = {
        region: r.id,
        plantPatch: plant && { metres: r3(w.distance(a.up, plant.up)), standable: A.standable(plant.up, radius, cap), depth: r3(A.depth(plant.up)), stock: plant.stock },
        waterPatch: water && { metres: r3(w.distance(a.up, water.up)), depthAtPatch: r3(A.depth(water.up)), isTerrainWater: A.depth(water.up) > 0, standable: A.standable(water.up, radius, cap) },
        nearestTerrainWater: terrainWater && { metres: terrainWater.metres, shoreWalk: reach(shore?.at) },
        plantPatchWalk: plant ? reach(plant.up) : null,
      };
    }
  report.continents = out;
}

// ----------------------------------- visible berry bushes vs food patch ----
{
  const w = worldOf(128, SEED, models.natural7);
  const A = authority(w);
  const p = runs["natural7"].start;
  const res = {};
  const q = performance.now();
  for (const r of p.regions)
    for (const a of r.actors) {
      if (!/^Kin-|^Fern|^Nova/.test(a.id)) continue;
      const c = faceCoordinates(a.up);
      const span = 80 / 128;
      const items = A.flora.within(c.face, c.a - span, c.a + span, c.b - span, c.b + span, ["shrub", "grass", "alpine"]).filter((o) => w.distance(o.up, a.up) <= 60);
      const byAsset = {};
      let nearestBerry = null;
      for (const o of items) {
        byAsset[o.asset] = (byAsset[o.asset] ?? 0) + 1;
        if (o.asset === "berry-01") nearestBerry = Math.min(nearestBerry ?? Infinity, w.distance(o.up, a.up));
      }
      const plant = r.patches.find((x) => x.kind === "plant");
      res[a.id] = { within60m: byAsset, nearestBerryBushM: nearestBerry === null ? null : r3(nearestBerry), plantPatchM: r3(w.distance(plant.up, a.up)), sampleBerryId: items.find((o) => o.asset === "berry-01")?.id ?? null };
    }
  report.flora = { perNpc: res, queryMs: r3(performance.now() - q) };
}

// --------------------------------- competition / depletion / regrowth ----
{
  // natural7 + ecology at tick 0: put two hungry grazers on region E's plant patch.
  const base = planet(await sim.create(OWNER, SEED, true, { model: models.natural7, radius: 128 }));
  const E = base.regions.find((r) => r.id === "E");
  const plant = E.patches.find((x) => x.kind === "plant");
  // The second grazer is Deer-F, moved from region F into E (as a
  // migration would): a synthetic copy of Deer-E is refused by validation.
  const F = base.regions.find((r) => r.id === "F");
  const deer = E.actors.find((a) => a.policy === "grazer");
  const twin = F.actors.splice(F.actors.findIndex((a) => a.policy === "grazer"), 1)[0];
  for (const a of [deer, twin]) {
    place(a, plant.up);
    a.vitals = { ...a.vitals, hunger: 0.9, thirst: 0.1 };
  }
  E.actors.push(twin);
  plant.stock = 1;
  let s = await reseal(base);
  const seq = [];
  for (let t = 1; t <= 3; t++) {
    s = await sim.advance(s);
    const r = planet(s).regions.find((x) => x.id === "E");
    seq.push({ t, stock: r.patches[0].stock, meals: r.actors.filter((a) => a.policy === "grazer").map((a) => a.id + ":" + a.meals + ":" + a.action) });
  }
  report.scenarios.competition = { setup: "two grazers on E plant patch, stock 1, hunger 0.9", seq };
  // Regrowth from 0.
  const p = planet(s);
  p.regions.find((x) => x.id === "E").patches[0].stock = 0;
  for (const a of p.regions.find((x) => x.id === "E").actors) if (a.policy === "grazer") place(a, p.regions.find((x) => x.id === "E").patches[1].up);
  s = await reseal(p);
  const regrow = [];
  let last = 0;
  for (let t = 1; t <= 200 && regrow.length < 3; t++) {
    s = await sim.advance(s);
    const r = planet(s).regions.find((x) => x.id === "E");
    if (r.patches[0].stock !== last) regrow.push({ tick: r.tick, stock: r.patches[0].stock, growthTicks: seasonAt(r.tick, r.seed, r.id).growthTicks });
    last = r.patches[0].stock;
  }
  report.scenarios.regrowth = regrow;
}

// ----------------------------------------------- checkpoint determinism ----
{
  let s = await sim.create(OWNER, SEED, true, { model: models.natural7, radius: 128 });
  for (let t = 0; t < 100; t++) s = await sim.advance(s);
  const mid = JSON.parse(JSON.stringify(s));
  let a = s;
  for (let t = 0; t < 100; t++) a = await sim.advance(a);
  let b = mid;
  for (let t = 0; t < 100; t++) b = await sim.advance(b);
  const pa = planet(a), pb = planet(b);
  const pick = (p) => JSON.stringify({ v: actorsOf(p).map((x) => [x.id, x.vitals, x.meals]), s: p.regions.map((r) => r.patches), w: wildOf(p).map((x) => [x.id, x.energy]), l: p.life });
  report.checkpoint = {
    uninterruptedHash: a.hash,
    restoredHash: b.hash,
    identical: a.hash === b.hash,
    survivalStateIdentical: pick(pa) === pick(pb),
    bytes: a.data.length,
    survivalBytes: pick(pa).length,
    note: "the mid checkpoint went through JSON and was restored by sim.advance (hash verified on restore)",
  };
}

// ---------------------------------------------------- per-step costs ----
{
  const p = runs["natural7+ecology"].start;
  const w = worldOf(128, SEED, models.natural7);
  const sR = [], wR = [];
  for (let k = 0; k < 50; k++)
    for (const r of p.regions) {
      const t0 = performance.now();
      simulate(r, JSON.parse(readFileSync("public/models/q1.json", "utf8")).model?.table ?? {}, borders(p.regions, r), seasonAt(r.tick + 1, r.seed, r.id), p.life, models.natural7, p.fauna);
      sR.push(performance.now() - t0);
      const list = structuredClone(r.wildlife ?? []);
      const t1 = performance.now();
      stepWildlife(list, w, r.tick + 1, undefined);
      wR.push(performance.now() - t1);
    }
  const q = (a) => { const s = [...a].sort((x, y) => x - y); return { p50: r3(s[s.length >> 1]), p95: r3(s[Math.floor(s.length * 0.95)]) }; };
  report.perf = { regionSimulateMs: q(sR), regionWildlifeMs: q(wR), memoryMB: r3(process.memoryUsage().rss / 1048576) };
}

writeFileSync(out, JSON.stringify(report, null, 1));
console.log("wrote", out);
process.exit(0);
