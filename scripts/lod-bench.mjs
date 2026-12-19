// Headless LOD cost and latency benchmark (Phase 12A.1R.2-OPT.4).
//
// Drives the real terrain quadtree (src/biosphere/mesh.ts) without WebGL,
// with a deterministic 16 ms clock, and reports two things:
//
//   cost     Main-thread select() time with every patch already built
//            (a first pass builds them; the measured replay builds none), so
//            only LOD work is timed: marking, 2:1 balance, cover/coarsen,
//            job planning, morph/stitch updates and eviction. Profiler
//            stages give the balance and morph shares.
//   latency  Streaming with `--builds` patch builds per frame: simulated
//            time and frames from a camera jump until nothing is pending or
//            morphing, the builds it took, and the shown set at the end.
//            Scenarios: orbit → ground teleport, ground → orbit → ground
//            revisit, and a 600-frame ground walk.
//
//   node scripts/lod-bench.mjs [--radii 32,128,512] [--world natural]
//     [--res 24] [--depth auto|N] [--seed 73] [--out file.json] [--repeat 3]
//
// `--depth auto` uses the radius-aware depth of the code under test when it
// exports one (lodDepth), otherwise 4. Runs on any checkout with the same
// tile API (OPT.3 and later), so before/after numbers come from one script.
import { createServer } from "vite";
import { writeFileSync } from "node:fs";

const flags = new Map([
  ["--radii", "32,128,512"],
  ["--world", "natural"],
  ["--res", "24"],
  ["--depth", "auto"],
  ["--seed", "73"],
  ["--out", ""],
  ["--repeat", "3"],
  ["--tier", "high"],
  ["--builds", "3"],
]);
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!flags.has(argv[i]) || argv[i + 1] === undefined)
    throw new Error("Unknown or incomplete option: " + argv[i]);
  flags.set(argv[i], argv[i + 1]);
}
const list = (k) => flags.get(k).split(",").filter(Boolean);
const loader = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const load = (n) => loader.ssrLoadModule("/src/" + n + ".ts");
const mesh = await load("biosphere/mesh");
const auth = await load("biosphere/authority");
const { terrainProfiler: P } = await load("biosphere/terrain-profiler");
const T = await import("three");
const res = Number(flags.get("--res"));
const seed = Number(flags.get("--seed"));
const repeat = Number(flags.get("--repeat"));
// Builds per frame in the latency pass: select() runs this many times per
// 16 ms frame (the clock only advances once), one build each, like a small
// worker pool finishing several patches per frame.
const buildsPerFrame = Number(flags.get("--builds"));
const frame = (tiles, cam, depth, clock) => {
  for (let k = 0; k < buildsPerFrame; k++) tiles.select(cam, 0, depth);
  clock.t += 16;
};
const model = auth.models?.[flags.get("--world")] ?? auth.naturalModel;
const depthOf = (R) =>
  flags.get("--depth") !== "auto"
    ? Number(flags.get("--depth"))
    : mesh.lodDepth
      ? mesh.lodDepth(R, flags.get("--tier"))
      : 4;
const q = (xs, p) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};
// Median over repeats of each stage's p50 and p95; max of maxima.
const stage = (xs) =>
  xs.length
    ? { p50: r3(q(xs.map((x) => x.p50), 0.5)), p95: r3(q(xs.map((x) => x.p95), 0.5)), max: r3(Math.max(...xs.map((x) => x.max))) }
    : null;
const r3 = (x) => (x === null || x === undefined ? x : Math.round(x * 1000) / 1000);

function paths(tiles, R) {
  const spot = new T.Vector3(0.93, 0.12, 0.34).normalize();
  const surface = (u, metres) =>
    u.clone().multiplyScalar(1 + (tiles.heightAt(u.toArray()) + metres) / R);
  const alt = (u, k) => u.clone().multiplyScalar(k);
  const lerpLog = (a, b, t) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * t);
  const ground = surface(spot, 1.7);
  const orbit = alt(spot, 3);
  const descent = [];
  for (let f = 0; f <= 600; f++) descent.push(alt(spot, 1 + lerpLog(2, ground.length() - 1, f / 600)));
  for (let f = 0; f <= 600; f++) descent.push(alt(spot, 1 + lerpLog(ground.length() - 1, 2, f / 600)));
  // Ground walk: 60 m at 1.4 m/s-ish pace compressed to 600 frames.
  const walk = [];
  const east = new T.Vector3(0, 1, 0).cross(spot).normalize();
  for (let f = 0; f <= 600; f++) {
    const u = spot.clone().addScaledVector(east, ((f / 600) * 60) / R).normalize();
    walk.push(surface(u, 1.7));
  }
  return { spot, ground, orbit, descent, walk };
}

function bytesOf(tiles) {
  let b = 0;
  for (const m of tiles.group.children) {
    const g = m.geometry;
    for (const a of new Set(Object.values(g.attributes).map((x) => x.array))) b += a.byteLength;
    if (g.index) b += g.index.array.byteLength;
  }
  return b;
}
function converge(tiles, cam, depth, clock, limit = 20000) {
  const t0 = clock.t;
  let frames = 0;
  const builds0 = tiles.stats().builds ?? 0;
  for (; frames < limit; frames++) {
    frame(tiles, cam, depth, clock);
    const s = tiles.stats();
    if (!s.pending && !s.morphing && frames > 3) break;
  }
  const s = tiles.stats();
  return {
    frames,
    simMs: clock.t - t0,
    builds: (s.builds ?? 0) - builds0,
    shown: s.shown,
    triangles: s.triangles,
    shownBytes: bytesOf(tiles),
  };
}

const results = { seed, res, buildsPerFrame, world: flags.get("--world"), tier: flags.get("--tier"), runs: [] };
for (const R of list("--radii").map(Number)) {
  const depth = depthOf(R);
  const world = auth.worldOf(R, seed, model);
  // ---------------- cost: prebuilt replay ----------------
  const cost = { selectMs: [], balanceMs: [], morphMs: [], planMs: [] };
  for (let k = 0; k < repeat; k++) {
    const clock = { t: 0 };
    const tiles = mesh.terrainTiles(world, { budget: Infinity, cache: 100000, resolution: res, now: () => clock.t });
    const p = paths(tiles, R);
    const cams = [...p.descent, ...p.walk];
    for (const c of cams) {
      tiles.select(c, 0, depth);
      clock.t += 16;
    }
    for (const c of cams) {
      tiles.select(c, 0, depth);
      clock.t += 16;
    }
    P.reset(true);
    P.enable();
    for (const c of cams) {
      const t0 = performance.now();
      tiles.select(c, 0, depth);
      cost.selectMs.push(performance.now() - t0);
      clock.t += 16;
    }
    const st = P.summary().stages;
    const pick = (name, into) => {
      const s = st[name];
      if (s) into.push({ p50: s.median, p95: s.p95 ?? s.max, max: s.max });
    };
    pick("lod.balance", cost.balanceMs);
    pick("lod.morph", cost.morphMs);
    pick("select.plan", cost.planMs);
    P.disable();
    tiles.dispose();
  }
  // ---------------- latency: streaming, one build per frame ----------------
  const latency = [];
  {
    const clock = { t: 0 };
    const tiles = mesh.terrainTiles(world, { budget: 0, cache: 64, resolution: res, now: () => clock.t });
    const p = paths(tiles, R);
    const orbit0 = converge(tiles, p.orbit, depth, clock);
    latency.push({ scenario: "orbit", ...orbit0 });
    latency.push({ scenario: "orbitToGround", ...converge(tiles, p.ground, depth, clock) });
    latency.push({ scenario: "groundToOrbit", ...converge(tiles, p.orbit, depth, clock) });
    latency.push({ scenario: "groundRevisit", ...converge(tiles, p.ground, depth, clock) });
    // Walk: frames that end with nothing pending, and total builds.
    const builds0 = tiles.stats().builds;
    let pendingFrames = 0, maxShown = 0;
    for (const c of p.walk) {
      frame(tiles, c, depth, clock);
      const s = tiles.stats();
      if (s.pending) pendingFrames++;
      maxShown = Math.max(maxShown, s.shown);
    }
    const end = converge(tiles, p.walk.at(-1), depth, clock);
    latency.push({
      scenario: "groundWalk",
      pendingFrames,
      maxShown,
      builds: tiles.stats().builds - builds0,
      settleFrames: end.frames,
      shown: end.shown,
      triangles: end.triangles,
      shownBytes: end.shownBytes,
    });
    tiles.dispose();
  }
  const run = {
    radius: R,
    depth,
    select: {
      frames: cost.selectMs.length,
      p50: r3(q(cost.selectMs, 0.5)),
      p95: r3(q(cost.selectMs, 0.95)),
      max: r3(Math.max(...cost.selectMs)),
      mean: r3(cost.selectMs.reduce((a, b) => a + b, 0) / cost.selectMs.length),
    },
    balance: stage(cost.balanceMs),
    morph: stage(cost.morphMs),
    plan: stage(cost.planMs),
    latency,
  };
  results.runs.push(run);
  console.log(JSON.stringify(run));
}
if (flags.get("--out")) writeFileSync(flags.get("--out"), JSON.stringify(results, null, 1));
await loader.close();
