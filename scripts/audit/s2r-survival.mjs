// Phase 12A-S2R survival benchmark: natural8 (forage-1) against natural9
// (forage-2: private spatial memory, loop recovery, experience-based water
// navigation) on the real engine, for several seeds, R = 128.
// Per run:
//   - survival per actor (fate, cause, tick), per continent;
//   - loops detected, places remembered, walked tiles (natural9);
//   - largest single-tick displacement of any actor (no teleport: at most
//     one validated 0.1 m step);
//   - tick cost (p50, p95, max), snapshot bytes;
//   - checkpoint determinism (restore at tick 600 and replay 100 ticks).
// Plus the cold first tick of a fresh process restored from a checkpoint.
//   node scripts/audit/s2r-survival.mjs [out.json] [--ticks N] [--seeds 73,11,2026,5]
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { createServer } from "vite";

const args = process.argv.slice(2);
const out = args.find((a) => a.endsWith(".json")) ?? "s2r-survival.json";
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const TICKS = Number(opt("--ticks", 2400));
const SEEDS = opt("--seeds", "73,11,2026,5").split(",").map(Number);
const OWNER = "00000000-0000-4000-8000-0000000000a1";

// Child mode: cold first tick of a fresh process from a checkpoint file.
if (args[0] === "--cold") {
  const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
  const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
  await v.close();
  const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
  // --cold <file> [warm]: three ticks, optionally after engine.warm.
  let s = JSON.parse(readFileSync(args[1], "utf8"));
  const warmMs = args[2] === "warm" ? Math.round(await sim.warm(s)) : null;
  const ms = [];
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    s = await sim.advance(s);
    ms.push(Math.round(performance.now() - t));
  }
  const p = JSON.parse(s.data);
  p.session = "";
  console.log(JSON.stringify({ warmMs, ticksMs: ms, digest: createHash("sha256").update(JSON.stringify(p)).digest("hex").slice(0, 16) }));
  process.exit(0);
}

const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { models, worldOf } = await v.ssrLoadModule("/src/biosphere/authority.ts");
const { geography } = await v.ssrLoadModule("/src/biosphere/geography.ts");
await v.close();
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const r3 = (x) => Math.round(x * 1000) / 1000;
const q = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return { n: s.length, p50: r3(s[s.length >> 1]), p95: r3(s[Math.floor(s.length * 0.95)]), max: r3(s.at(-1)) };
};
/** Digest of a snapshot without its random session id. */
const digest = (s) => {
  const p = JSON.parse(s.data);
  p.session = "";
  return createHash("sha256").update(JSON.stringify(p)).digest("hex").slice(0, 16);
};
const scratch = mkdtempSync(join(tmpdir(), "s2r-"));
const report = { ticks: TICKS, seeds: SEEDS, node: process.version, radius: 128, runs: {}, summary: {} };

for (const seed of SEEDS) {
  for (const model of ["natural8", "natural9"]) {
    const w = worldOf(128, seed, models[model]);
    const g = geography(seed, models[model].geography);
    let s;
    try {
      s = await sim.create(OWNER, seed, false, { model: models[model], radius: 128 });
    } catch (e) {
      // founders-1 refuses seeds without a safe site on every continent.
      report.runs[`${model}:${seed}`] = { model, seed, refused: e.message };
      console.log(model, seed, "refused:", e.message);
      continue;
    }
    const tickMs = [],
      bytes = [];
    const prev = new Map(),
      fate = {};
    let maxStep = 0,
      at600 = null,
      loops = 0;
    for (let t = 1; t <= TICKS; t++) {
      const t0 = performance.now();
      s = await sim.advance(s);
      tickMs.push(performance.now() - t0);
      bytes.push(s.data.length);
      if (t === 600) at600 = s;
      const p = JSON.parse(s.data);
      loops += p.survival.log.filter((e) => e.tick === t && e.kind === "loop").length;
      for (const r of p.regions)
        for (const a of r.actors) {
          const before = prev.get(a.id);
          if (before && a.vitals.health > 0) maxStep = Math.max(maxStep, w.distance(before, a.up));
          prev.set(a.id, a.up);
          const f = (fate[a.id] ??= { policy: a.policy, continent: g.atlas?.continentAt(a.up) ?? null, region: r.id });
          if (a.vitals.health <= 0 && f.died === undefined) {
            f.died = t;
            f.cause = a.vitals.thirst >= 1 ? "thirst" : a.vitals.hunger >= 1 ? "hunger" : "other";
          }
          if (t === TICKS) {
            f.thirst = r3(a.vitals.thirst);
            f.hunger = r3(a.vitals.hunger);
            f.meals = a.meals;
            const m = a.forage.map;
            if (m) Object.assign(f, { places: m.places.map((x) => "wfb"[x[0]]).join(""), tiles: m.tiles.length, loops: m.loops });
          }
        }
    }
    // Checkpoint determinism: restore the tick-600 snapshot and replay 100 ticks.
    await sim.restore(JSON.parse(JSON.stringify(at600)));
    let a = at600,
      b = JSON.parse(JSON.stringify(at600));
    for (let i = 0; i < 100; i++) {
      a = await sim.advance(a);
      b = await sim.advance(b);
    }
    const end = JSON.parse(s.data);
    const alive = Object.entries(fate).filter(([, f]) => f.died === undefined).map(([id]) => id);
    // Cold first tick: a fresh process restores the final checkpoint.
    const file = join(scratch, `${model}-${seed}.json`);
    writeFileSync(file, JSON.stringify(s));
    const child = (...x) => {
      const r = spawnSync(process.execPath, [process.argv[1], "--cold", file, ...x], { encoding: "utf8" });
      return r.status === 0 ? JSON.parse(r.stdout.trim().split("\n").at(-1)) : { error: r.stderr.slice(0, 200) };
    };
    const cold = child(),
      warmed = child("warm");
    report.runs[`${model}:${seed}`] = {
      model,
      seed,
      alive: alive.length,
      actors: Object.keys(fate).length,
      survivors: alive,
      fate,
      loopsDetected: loops,
      maxStepM: r3(maxStep),
      stats: end.survival.stats,
      tickMs: q(tickMs),
      snapshotBytes: { end: bytes.at(-1), max: Math.max(...bytes), limit: 64000 },
      replay: { restoredEqual: digest(a) === digest(b), digest: digest(a) },
      cold,
      warmed,
      warmSameResult: cold.digest !== undefined && cold.digest === warmed.digest,
    };
    console.log(model, seed, "alive", alive.length + "/" + Object.keys(fate).length, "loops", loops, "maxStep", r3(maxStep), "tick p50", q(tickMs).p50, "cold", JSON.stringify(cold), "warmed", JSON.stringify(warmed));
  }
}
for (const model of ["natural8", "natural9"]) {
  const runs = Object.values(report.runs).filter((r) => r.model === model && !r.refused);
  report.summary[model] = {
    alive: runs.reduce((n, r) => n + r.alive, 0),
    actors: runs.reduce((n, r) => n + r.actors, 0),
    perSeed: Object.fromEntries(runs.map((r) => [r.seed, `${r.alive}/${r.actors}`])),
    perContinent: runs.reduce((acc, r) => {
      for (const f of Object.values(r.fate)) {
        const c = (acc[f.continent ?? "?"] ??= { alive: 0, actors: 0 });
        c.actors++;
        if (f.died === undefined) c.alive++;
      }
      return acc;
    }, {}),
    tickP50: runs.map((r) => r.tickMs.p50),
    coldFirstTickMs: runs.map((r) => r.cold.ticksMs?.[0]),
    warmMs: runs.map((r) => r.warmed.warmMs),
    warmedFirstTickMs: runs.map((r) => r.warmed.ticksMs?.[0]),
    warmSameResult: runs.every((r) => r.warmSameResult),
    refusedSeeds: Object.values(report.runs).filter((r) => r.model === model && r.refused).map((r) => r.seed),
    maxStepM: Math.max(...runs.map((r) => r.maxStepM)),
    maxSnapshotBytes: Math.max(...runs.map((r) => r.snapshotBytes.max)),
    replayEqual: runs.every((r) => r.replay.restoredEqual),
  };
}
writeFileSync(out, JSON.stringify(report, null, 1));
console.log(JSON.stringify(report.summary, null, 1));
console.log("wrote", out);
