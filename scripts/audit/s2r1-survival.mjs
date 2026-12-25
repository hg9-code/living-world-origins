// Phase 12A-S2R.1 evaluation: A natural9 (baseline), B natural10 (safe
// habitats, no reserves), C natural11 (safe habitats + finite reserves), on
// the real engine with identical seeds, physics and episode length (R128).
// Spawn positions differ between A and B/C by design (habitat-1 chooses the
// sites); B and C start identically (same sites, same minds), so B against
// C isolates the reserves.
// Per run:
//   - survival per actor and continent, causes and death ticks; animals;
//   - food acquisition (harvests, meals) and water discovery (actors that
//     drank; first natural drink and meal per actor, from their own vitals:
//     a drink is a thirst drop larger than the water reserve used that tick);
//   - reserve consumption (granted − remaining, actors and animals, uses);
//   - navigation failures (forage-2 loops);
//   - founder and shared habitat paths (host-side, not seen by NPCs);
//   - tick cost, creation time, largest step (no teleport), snapshot size,
//     replay determinism (restore at tick 600 + 100 ticks).
//   node scripts/audit/s2r1-survival.mjs [out.json] [--ticks N] [--seeds 73,11,5,2026]
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { createServer } from "vite";

const args = process.argv.slice(2);
const out = args.find((a) => a.endsWith(".json")) ?? "s2r1-survival.json";
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const TICKS = Number(opt("--ticks", 2400));
const SEEDS = opt("--seeds", "73,11,5,2026").split(",").map(Number);
const WORLDS = opt("--worlds", "natural9,natural10,natural11").split(",");
const OWNER = "00000000-0000-4000-8000-0000000000a1";

const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { models, worldOf } = await v.ssrLoadModule("/src/biosphere/authority.ts");
const { geography } = await v.ssrLoadModule("/src/biosphere/geography.ts");
const { founderSites, sharedSite } = await v.ssrLoadModule("/src/biosphere/founders.ts");
const { grantReserve, profileKind } = await v.ssrLoadModule("/src/survival/reserve.ts");
await v.close();
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const r3 = (x) => Math.round(x * 1000) / 1000;
const q = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? { n: s.length, p50: r3(s[s.length >> 1]), p95: r3(s[Math.floor(s.length * 0.95)]), max: r3(s.at(-1)) } : { n: 0 };
};
const digest = (s) => {
  const p = JSON.parse(s.data);
  p.session = "";
  return createHash("sha256").update(JSON.stringify(p)).digest("hex").slice(0, 16);
};
const report = { ticks: TICKS, seeds: SEEDS, worlds: WORLDS, node: process.version, radius: 128, runs: {}, summary: {} };

for (const seed of SEEDS) {
  for (const model of WORLDS) {
    const key = `${model}:${seed}`;
    const w = worldOf(128, seed, models[model]);
    const g = geography(seed, models[model].geography);
    let s;
    const c0 = performance.now();
    try {
      s = await sim.create(OWNER, seed, false, { model: models[model], radius: 128 });
    } catch (e) {
      report.runs[key] = { model, seed, refused: e.message, reasons: e.report?.reasons ?? null };
      console.log(key, "refused:", e.message);
      continue;
    }
    const createMs = Math.round(performance.now() - c0);
    const habitat = models[model].habitat
      ? [...founderSites(seed, 128, models[model]), ...["E", "F"].map((f) => sharedSite(seed, 128, models[model], f)).filter(Boolean)].map((x) => ({
          continent: x.continent,
          face: x.face,
          biome: x.biome,
          foodPathM: x.paths.food.metres,
          waterPathM: x.paths.water.metres,
          founders: x.founders.map((f) => f.id),
        }))
      : null;
    const tickMs = [],
      bytes = [];
    const prev = new Map(),
      fate = {};
    let maxStep = 0,
      at600 = null,
      loops = 0,
      reserveUses = 0;
    const animalsAtStart = JSON.parse(s.data).regions.reduce((n, r) => n + (r.wildlife?.length ?? 0), 0);
    // State at creation (tick 0), so tick-1 changes (drinks, reserve uses) count.
    for (const r of JSON.parse(s.data).regions)
      for (const a0 of r.actors) prev.set(a0.id, { up: a0.up, thirst: a0.vitals.thirst, meals: a0.meals, reserve: a0.reserve });
    for (let t = 1; t <= TICKS; t++) {
      const t0 = performance.now();
      s = await sim.advance(s);
      tickMs.push(performance.now() - t0);
      bytes.push(s.data.length);
      if (t === 600) at600 = s;
      const p = JSON.parse(s.data);
      for (const e of p.survival.log) if (e.tick === t && e.kind === "loop") loops++;
      for (const r of p.regions)
        for (const a of r.actors) {
          const before = prev.get(a.id);
          if (before && a.vitals.health > 0) maxStep = Math.max(maxStep, w.distance(before.up, a.up));
          const f = (fate[a.id] ??= { policy: a.policy, continent: g.atlas?.continentAt(a.up) ?? null, region: r.id, drinks: 0, reserveUsed: { food: 0, water: 0, energy: 0 } });
          if (before && a.vitals.health > 0) {
            const usedWater = before.reserve && a.reserve ? before.reserve.water - a.reserve.water : 0;
            if (before.reserve && a.reserve)
              for (const k of ["food", "water", "energy"]) {
                const d = before.reserve[k] - a.reserve[k];
                if (d > 1e-9) {
                  f.reserveUsed[k] = r3(f.reserveUsed[k] + d);
                  reserveUses++;
                  f.firstReserve ??= t;
                }
              }
            // A drink: thirst fell by more than the water reserve used (one tick of thirst rise is < 0.001).
            if (before.thirst - a.vitals.thirst > usedWater + 0.01) {
              f.drinks++;
              f.firstDrink ??= t;
            }
            if (a.meals > before.meals) f.firstMeal ??= t;
          }
          prev.set(a.id, { up: a.up, thirst: a.vitals.thirst, meals: a.meals, reserve: a.reserve });
          if (a.vitals.health <= 0 && f.died === undefined) {
            f.died = t;
            f.cause = a.vitals.thirst >= 1 ? "thirst" : a.vitals.hunger >= 1 ? "hunger" : "other";
          }
          if (t === TICKS) Object.assign(f, { thirst: r3(a.vitals.thirst), hunger: r3(a.vitals.hunger), meals: a.meals, loops: a.forage.map?.loops, reserveLeft: a.reserve ?? null });
        }
    }
    await sim.restore(JSON.parse(JSON.stringify(at600)));
    let a = at600,
      b = JSON.parse(JSON.stringify(at600));
    for (let i = 0; i < 100; i++) {
      a = await sim.advance(a);
      b = await sim.advance(b);
    }
    const end = JSON.parse(s.data);
    const wild = end.regions.flatMap((r) => r.wildlife ?? []);
    const animalReserve = { food: 0, water: 0, energy: 0, animalsUsing: 0 };
    for (const x of wild)
      if (x.reserve) {
        const full = grantReserve(profileKind(x));
        let any = false;
        for (const k of ["food", "water", "energy"]) {
          const d = full[k] - x.reserve[k];
          if (d > 1e-9) any = true;
          animalReserve[k] = r3(animalReserve[k] + d);
        }
        if (any) animalReserve.animalsUsing++;
      }
    const fates = Object.values(fate);
    const alive = Object.entries(fate).filter(([, f]) => f.died === undefined).map(([id]) => id);
    const med = (xs) => (xs.length ? xs.sort((x, y) => x - y)[xs.length >> 1] : null);
    report.runs[key] = {
      model,
      seed,
      createMs,
      habitat,
      alive: alive.length,
      actors: fates.length,
      survivors: alive,
      fate,
      animals: { start: animalsAtStart, end: wild.length, deaths: end.fauna?.deaths ?? null, births: end.fauna?.births ?? null },
      stats: end.survival.stats,
      water: { actorsThatDrank: fates.filter((f) => f.drinks > 0).length, firstDrinkMedian: med(fates.map((f) => f.firstDrink).filter((x) => x !== undefined)) },
      food: { actorsThatAte: fates.filter((f) => f.firstMeal !== undefined).length, firstMealMedian: med(fates.map((f) => f.firstMeal).filter((x) => x !== undefined)) },
      reserves: {
        actorUses: reserveUses,
        actorUsed: fates.reduce((acc, f) => ({ food: r3(acc.food + f.reserveUsed.food), water: r3(acc.water + f.reserveUsed.water), energy: r3(acc.energy + f.reserveUsed.energy) }), { food: 0, water: 0, energy: 0 }),
        actorsUsing: fates.filter((f) => f.firstReserve !== undefined).length,
        animals: animalReserve,
      },
      loopsDetected: loops,
      maxStepM: r3(maxStep),
      tickMs: q(tickMs),
      snapshotBytes: { end: bytes.at(-1), max: Math.max(...bytes), limit: 64000 },
      replay: { restoredEqual: digest(a) === digest(b), digest: digest(a) },
    };
    const R = report.runs[key];
    console.log(key, "alive", R.alive + "/" + R.actors, "animals", R.animals.start + "→" + R.animals.end, "drank", R.water.actorsThatDrank, "ate", R.food.actorsThatAte, "reserve uses", reserveUses, "loops", loops, "p50", R.tickMs.p50, "create", createMs, "replay", R.replay.restoredEqual);
  }
}
for (const model of WORLDS) {
  const runs = Object.values(report.runs).filter((r) => r.model === model && !r.refused);
  const perContinent = {};
  for (const r of runs)
    for (const f of Object.values(r.fate)) {
      const c = (perContinent[f.continent ?? "?"] ??= { alive: 0, actors: 0 });
      c.actors++;
      if (f.died === undefined) c.alive++;
    }
  report.summary[model] = {
    alive: runs.reduce((n, r) => n + r.alive, 0),
    actors: runs.reduce((n, r) => n + r.actors, 0),
    perSeed: Object.fromEntries(runs.map((r) => [r.seed, `${r.alive}/${r.actors}`])),
    perContinent,
    animalsEnd: runs.map((r) => `${r.animals.start}→${r.animals.end}`),
    harvests: runs.map((r) => r.stats.harvests),
    meals: runs.map((r) => r.stats.meals),
    drinks: runs.map((r) => r.stats.drinks),
    actorsThatDrank: runs.map((r) => r.water.actorsThatDrank),
    firstDrinkMedian: runs.map((r) => r.water.firstDrinkMedian),
    firstMealMedian: runs.map((r) => r.food.firstMealMedian),
    reserveUses: runs.map((r) => r.reserves.actorUses),
    loops: runs.map((r) => r.loopsDetected),
    tickP50: runs.map((r) => r.tickMs.p50),
    createMs: runs.map((r) => r.createMs),
    maxStepM: Math.max(...runs.map((r) => r.maxStepM)),
    maxSnapshotBytes: Math.max(...runs.map((r) => r.snapshotBytes.max)),
    replayEqual: runs.every((r) => r.replay.restoredEqual),
    refusedSeeds: Object.values(report.runs).filter((r) => r.model === model && r.refused).map((r) => r.seed),
  };
}
writeFileSync(out, JSON.stringify(report, null, 1));
console.log(JSON.stringify(report.summary, null, 1));
console.log("wrote", out);
