// Headless terrain patch benchmark (Phase 12A.1R.2-OPT.1).
//
// Measures the CPU cost of the real terrain code (src/biosphere/mesh.ts)
// in Node, without WebGL: relief/flora initialisation, per-patch build
// stages, per-frame select() blocking, cold vs warm caches and repeated
// load/unload cycles. GLB props and GPU upload need a browser and are
// measured by scripts/profile-terrain-browser.py instead.
//
// Every cold run is a fresh child process, so module caches (relief,
// flora, geography) start empty. Authoritative state is never touched.
//
//   node --expose-gc scripts/bench-terrain.mjs [--runs 5]
//     [--worlds legacy,natural] [--radii 32,128,512]
//     [--lods low,medium,high] [--views orbital,regional,ground]
//     [--cycles 6] [--seed 73] [--out file.json]
//     [--workers 0] [--frame-ms 0]
//
// OPT.2: --workers N generates patches in N Node worker threads through the
// real scheduler and terrain worker runtime (0 = main-thread path, as in
// OPT.1). --frame-ms F waits F ms between select() calls, simulating a
// render loop at 1000/F fps, to show whether convergence depends on the
// frame rate.
import { createServer } from "vite";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { cpus, totalmem, release, platform } from "node:os";
import { fileURLToPath } from "node:url";

const flags = new Map([
  ["--runs", "5"],
  ["--worlds", "legacy,natural"],
  ["--radii", "32,128,512"],
  ["--lods", "low,medium,high"],
  ["--views", "orbital,regional,ground"],
  ["--cycles", "6"],
  ["--seed", "73"],
  ["--out", ""],
  ["--one", ""],
  ["--workers", "0"],
  ["--frame-ms", "0"],
]);
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!flags.has(argv[i]) || argv[i + 1] === undefined)
    throw new Error("Unknown or incomplete option: " + argv[i]);
  flags.set(argv[i], argv[i + 1]);
}
const list = (k) => flags.get(k).split(",").filter(Boolean);

// Terrain LOD tiers. low and high are the two tiers render.ts actually
// uses (lowProfile vs others); medium is a synthetic intermediate used
// only to separate the effect of resolution from quadtree depth.
const lods = {
  low: { resolution: 16, depth: 3, budget: 5, cache: 24, sparse: true },
  medium: { resolution: 24, depth: 3, budget: 8, cache: 64, sparse: false },
  high: { resolution: 24, depth: 4, budget: 8, cache: 64, sparse: false },
};
// Camera distance from the centre, in planet radii (render.ts units).
const views = {
  orbital: () => 3.15,
  regional: () => 1.25,
  ground: (R, h) => 1 + (h + 1.7) / R,
};
// Fixed viewing direction (a land region on the seed-73 natural world).
const dir = [0.12, 0.31, 0.94];

const pct = (v, q) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null;
};
const stats = (v) => ({
  n: v.length,
  median: pct(v, 0.5),
  min: v.length ? Math.min(...v) : null,
  max: v.length ? Math.max(...v) : null,
  p95: v.length >= 20 ? pct(v, 0.95) : null,
});

async function one(spec) {
  const loader = await createServer({
    configFile: false,
    logLevel: "error",
    server: { middlewareMode: true, ws: false, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  const load = (n) => loader.ssrLoadModule("/src/" + n + ".ts");
  const { terrainTiles } = await load("biosphere/mesh");
  const { terrainProfiler: P } = await load("biosphere/terrain-profiler");
  const { worldOf, legacyModel, naturalModel } = await load(
    "biosphere/authority",
  );
  const T = await import("three");
  const { terrainNodePort } = await import("./terrain-port.mjs");
  const tileOptions = (lod) => ({
    ...lod,
    ...(spec.workers
      ? { workers: { count: spec.workers, factory: terrainNodePort } }
      : {}),
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const model = spec.world === "natural" ? naturalModel : legacyModel;
  const world = worldOf(spec.radius, spec.seed, model);
  const lod = lods[spec.lod];
  const gc = globalThis.gc
    ? () => (globalThis.gc(), globalThis.gc())
    : () => {};
  gc();
  const heap0 = process.memoryUsage();
  P.reset(true);
  P.enable();

  // Converge one view: call select() like the render loop until no mesh
  // job remains. Each call is one "frame" of main-thread terrain work.
  // With workers, generation continues between calls; a simulated frame
  // interval (--frame-ms) separates frame-rate effects from CPU cost.
  async function converge(tiles, camera, label) {
    const frames = [];
    const t0 = performance.now();
    let guard = 0;
    for (;;) {
      const t = performance.now();
      tiles.select(camera, 0, lod.depth);
      frames.push(performance.now() - t);
      if (tiles.stats().pending === 0 && frames.length > 1) break;
      if (++guard > 20000) throw new Error("did not converge: " + label);
      if (spec.frameMs) await sleep(spec.frameMs);
      else if (spec.workers) await sleep(0);
    }
    return { wallMs: performance.now() - t0, frames };
  }
  const cameraFor = (tiles, view, d = dir) => {
    const u = new T.Vector3(...d).normalize();
    const h = tiles.heightAt(u.toArray());
    return u.multiplyScalar(views[view](spec.radius, h));
  };

  const initStart = performance.now();
  const tiles = terrainTiles(world, tileOptions(lod));
  const initMs = performance.now() - initStart;
  const out0 = {};
  // Worker threads load their own module graph and relief; wait until they
  // are ready so worker start-up is reported apart from streaming time.
  if (spec.workers) {
    for (let i = 0; i < 4000; i++) {
      if (tiles.stats().streaming.workersReady === spec.workers) break;
      await sleep(5);
    }
    out0.workerInitMs = performance.now() - initStart;
  }
  gc();
  const heapInit = process.memoryUsage();
  const out = { spec, initMs, ...out0, views: {} };
  for (const view of spec.views) {
    P.reset();
    const r = await converge(tiles, cameraFor(tiles, view), view);
    const s = tiles.stats();
    out.views[view] = {
      streaming: s.streaming,
      wallMs: r.wallMs,
      frames: r.frames.length,
      frameMs: stats(r.frames),
      longFrames50: r.frames.filter((f) => f > 50).length,
      shown: s.shown,
      built: s.built,
      triangles: s.triangles,
      profile: P.summary(),
    };
  }
  // Warm cache: a second tiles instance in the same process reuses the
  // relief/geography/flora caches but rebuilds every patch.
  P.reset();
  const warmStart = performance.now();
  const warm = terrainTiles(world, tileOptions(lod));
  const warmInit = performance.now() - warmStart;
  const wr = await converge(warm, cameraFor(warm, "ground"), "warm");
  out.warm = {
    initMs: warmInit,
    groundWallMs: wr.wallMs,
    frames: wr.frames.length,
    frameMs: stats(wr.frames),
    profile: P.summary(),
  };
  warm.dispose();

  // Load/unload cycles: ground A → orbit → ground B → orbit → ground A …
  P.reset();
  const other = [-0.6, 0.35, 0.72];
  const cycles = [];
  for (let c = 0; c < spec.cycles; c++) {
    for (const [view, d] of [
      ["ground", dir],
      ["orbital", dir],
      ["ground", other],
      ["orbital", other],
    ])
      await converge(tiles, cameraFor(tiles, view, d), "cycle");
    gc();
    const m = process.memoryUsage();
    const s = tiles.stats();
    cycles.push({
      cycle: c,
      heapUsed: m.heapUsed,
      arrayBuffers: m.arrayBuffers,
      liveTerrainBytes: P.liveBytes,
      built: s.built,
      cached: s.cached,
      pinned: s.pinned,
      evicted: s.evicted,
      builds: s.builds,
    });
  }
  // Stage timings over all cycles (includes eviction / dispose).
  out.cycleProfile = P.summary();
  // Revisit after the cycles: cached (warm) patches vs evicted ones.
  P.reset();
  const revisit = await converge(tiles, cameraFor(tiles, "ground"), "revisit");
  out.revisit = {
    wallMs: revisit.wallMs,
    frames: revisit.frames.length,
    builds: P.summary().stages["build.total"]?.count ?? 0,
  };
  out.cycles = cycles;
  tiles.dispose();
  gc();
  const heap1 = process.memoryUsage();
  out.memory = {
    heapBefore: heap0.heapUsed,
    heapAfterInit: heapInit.heapUsed,
    arrayBuffersAfterInit: heapInit.arrayBuffers,
    heapAfterDispose: heap1.heapUsed,
    arrayBuffersBefore: heap0.arrayBuffers,
    arrayBuffersAfterDispose: heap1.arrayBuffers,
    liveTerrainBytesAfterDispose: P.liveBytes,
    peakTerrainBytes: P.peakBytes,
  };
  await loader.close();
  return out;
}

if (flags.get("--one")) {
  const r = await one(JSON.parse(flags.get("--one")));
  process.stdout.write("\n@@RESULT@@" + JSON.stringify(r) + "\n");
  process.exit(0);
}

const runs = Number(flags.get("--runs"));
const me = fileURLToPath(import.meta.url);
const results = [];
const started = Date.now();
for (const world of list("--worlds"))
  for (const radius of list("--radii").map(Number))
    for (const lod of list("--lods")) {
      if (!lods[lod]) throw new Error("Unknown LOD " + lod);
      for (let run = 0; run < runs; run++) {
        const spec = {
          world,
          radius,
          lod,
          run,
          seed: Number(flags.get("--seed")),
          views: list("--views"),
          cycles: Number(flags.get("--cycles")),
          workers: Number(flags.get("--workers")),
          frameMs: Number(flags.get("--frame-ms")),
        };
        const p = spawnSync(
          process.execPath,
          ["--expose-gc", me, "--one", JSON.stringify(spec)],
          { encoding: "utf8", maxBuffer: 1 << 28 },
        );
        const line = p.stdout
          .split("\n")
          .find((l) => l.startsWith("@@RESULT@@"));
        if (p.status !== 0 || !line) {
          process.stderr.write(p.stderr);
          throw new Error("Benchmark run failed: " + JSON.stringify(spec));
        }
        const r = JSON.parse(line.slice(10));
        results.push(r);
        const g = r.views.ground ?? Object.values(r.views)[0];
        console.log(
          [world, "R=" + radius, lod, "w" + spec.workers, "f" + spec.frameMs, "run " + run].join(" "),
          "| init",
          r.initMs.toFixed(0),
          "ms | ground",
          g.wallMs.toFixed(0),
          "ms, frame p50/max",
          g.frameMs.median.toFixed(1) + "/" + g.frameMs.max.toFixed(1),
          "| build median",
          g.profile.stages["build.total"]?.median?.toFixed(2) ?? "-",
          "ms",
        );
      }
    }
const env = {
  node: process.version,
  platform: platform() + " " + release(),
  cpu: cpus()[0]?.model ?? "UNKNOWN",
  cores: cpus().length,
  memoryBytes: totalmem(),
  date: new Date().toISOString(),
  totalSeconds: (Date.now() - started) / 1000,
  direction: dir,
  lods,
};
if (flags.get("--out"))
  writeFileSync(flags.get("--out"), JSON.stringify({ env, results }, null, 1));
