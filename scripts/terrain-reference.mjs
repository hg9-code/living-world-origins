// Byte-exact terrain patch reference (Phase 12A.1R.2-OPT.2).
//
// Builds terrain patches through the real terrainTiles() code for a fixed
// set of worlds, radii, resolutions and camera directions (every cube face,
// a face seam and a cube corner) and records a SHA-256 digest of the exact
// bytes of every geometry array: positions, normals, colours, splat weights,
// indices and the water surface. The reference file was written from the
// OPT.1 builder before any OPT.2 change and must never be regenerated to
// hide a mismatch.
//
//   node scripts/terrain-reference.mjs --write tests/fixtures/terrain-reference.json.gz
//   node scripts/terrain-reference.mjs --check tests/fixtures/terrain-reference.json.gz
//
// --check rebuilds every patch through terrainTiles() and, when present,
// through the pure builder (src/biosphere/patch-build.ts), and fails on the
// first differing byte digest.
import { createServer } from "vite";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";

const flags = new Map([
  ["--write", ""],
  ["--check", ""],
  ["--seed", "73"],
  // OPT.4: one fixture per world version. The legacy fixture holds
  // legacy+natural (relief-1); natural2 (continents-2/relief-2/trunks-2)
  // has its own file and never overwrites the legacy one.
  ["--worlds", "legacy,natural"],
]);
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!flags.has(argv[i]) || argv[i + 1] === undefined)
    throw new Error("Unknown or incomplete option: " + argv[i]);
  flags.set(argv[i], argv[i + 1]);
}
if (!flags.get("--write") === !flags.get("--check"))
  throw new Error("Give exactly one of --write or --check");

const loader = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const load = (n) => loader.ssrLoadModule("/src/" + n + ".ts");
const { terrainTiles } = await load("biosphere/mesh");
const { worldOf, models } = await load("biosphere/authority");
let pure = null;
try {
  pure = await load("biosphere/patch-build");
} catch {
  pure = null;
}
const T = await import("three");

export const digest = (a) =>
  createHash("sha256")
    .update(Buffer.from(a.buffer, a.byteOffset, a.byteLength))
    .digest("hex")
    .slice(0, 16);

const seed = Number(flags.get("--seed"));
const directions = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  [1, 1, 0.05], // seam between two faces
  [1, 1, 1], // cube corner (three faces)
  [0.12, 0.31, 0.94], // OPT.1 benchmark direction
];
const tiers = [
  { resolution: 24, depth: 4 },
  { resolution: 16, depth: 3 },
];
const worlds = Object.fromEntries(
  flags.get("--worlds").split(",").map((n) => {
    if (!models[n]) throw new Error("Unknown world " + n);
    return [n, models[n]];
  }),
);

function record(mesh) {
  const g = mesh.geometry;
  const out = { ...mesh.userData };
  for (const name of ["position", "normal", "color", "splatA", "splatB"])
    out[name] = digest(g.getAttribute(name).array);
  out.index = digest(g.index.array);
  out.vertices = g.getAttribute("position").count;
  out.indices = g.index.count;
  const s = g.boundingSphere;
  out.sphere = [s.center.x, s.center.y, s.center.z, s.radius].join(",");
  const water = mesh.children.find((c) => c.isMesh);
  if (water) {
    const w = water.geometry;
    out.water = {};
    for (const name of ["position", "normal", "color", "info"])
      out.water[name] = digest(w.getAttribute(name).array);
    out.water.index = digest(w.index.array);
    out.water.indices = w.index.count;
  }
  return out;
}
const keyOf = (u) =>
  [u.face, u.depth, u.a0, u.a1, u.b0, u.b1, u.res].join(":");

// Grid resolution from the vertex count: (res + 1)² grid vertices plus
// 4·res skirt vertices.
function resOf(count) {
  for (let r = 1; r <= 256; r++) if ((r + 1) ** 2 + 4 * r === count) return r;
  throw new Error("Unexpected vertex count " + count);
}
// Every patch visible after converging each camera (budget Infinity builds
// all wanted leaves in one select()), plus the legacy single-level roots
// (the nearest one at double resolution).
function collect(world, tier) {
  const patches = new Map();
  const tiles = terrainTiles(world, {
    resolution: tier.resolution,
    budget: Infinity,
    cache: 0,
    // OPT.3: unmorphed geometry and the pre-OPT.3 selection (no merge
    // hysteresis, no morph-delayed coarsening), as the reference was taken.
    geomorph: false,
    mergeFactor: 1,
  });
  const take = () => {
    for (const m of tiles.group.children) {
      const res = resOf(m.geometry.getAttribute("position").count);
      patches.set(keyOf({ ...m.userData, res }), record(m));
    }
  };
  for (const d of directions) {
    const u = new T.Vector3(...d).normalize();
    const h = tiles.heightAt(u.toArray());
    const camera = u.multiplyScalar(1 + (h + 1.7) / world.radius);
    tiles.select(camera, 0, tier.depth);
    tiles.select(camera, 0, tier.depth);
    take();
  }
  tiles.select(
    new T.Vector3(0.12, 0.31, 0.94).normalize().multiplyScalar(1.2),
    0,
    0,
  );
  take();
  tiles.dispose();
  return patches;
}

const started = performance.now();
const reference = flags.get("--check")
  ? JSON.parse(gunzipSync(readFileSync(flags.get("--check"))).toString("utf8"))
  : null;
const output = { seed, worlds: {} };
let compared = 0,
  pureCompared = 0,
  failures = 0;
const fail = (msg) => {
  failures++;
  if (failures <= 20) console.error("MISMATCH " + msg);
};
for (const [name, model] of Object.entries(worlds))
  for (const radius of [32, 128, 512])
    for (const tier of tiers) {
      const id = name + ":" + radius + ":r" + tier.resolution;
      const world = worldOf(radius, seed, model);
      const patches = collect(world, tier);
      output.worlds[id] = Object.fromEntries(
        [...patches.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
      );
      console.log(id, patches.size, "patches");
      if (!reference) continue;
      const ref = reference.worlds[id] ?? {};
      for (const [key, rec] of patches) {
        if (!ref[key]) continue;
        compared++;
        const a = JSON.stringify(rec),
          b = JSON.stringify(ref[key]);
        if (a !== b) fail(id + " " + key + "\n  got " + a + "\n  ref " + b);
      }
      const missing = Object.keys(ref).filter((k) => !patches.has(k));
      if (missing.length)
        fail(id + ": " + missing.length + " reference patches not produced");
      // The pure builder must reproduce every reference patch on its own.
      if (pure?.buildPatch) {
        const { relief } = await load("biosphere/relief");
        const ground = relief(seed, model.geography, model.terrain, radius);
        for (const [key, rec] of Object.entries(ref)) {
          const p = pure.buildPatch(ground, {
            face: rec.face,
            a0: rec.a0,
            a1: rec.a1,
            b0: rec.b0,
            b1: rec.b1,
            res: Number(key.split(":").at(-1)),
            radius,
          });
          pureCompared++;
          const got = {
            position: digest(p.position),
            normal: digest(p.normal),
            color: digest(p.color),
            splatA: digest(p.splatA),
            splatB: digest(p.splatB),
            index: digest(p.index),
          };
          for (const k of Object.keys(got))
            if (got[k] !== rec[k]) fail(id + " pure " + key + " " + k);
          if (!!p.water !== !!rec.water) fail(id + " pure " + key + " water");
          else if (p.water)
            for (const k of ["position", "normal", "color", "info", "index"])
              if (digest(p.water[k]) !== rec.water[k])
                fail(id + " pure " + key + " water." + k);
        }
      }
    }
if (flags.get("--write"))
  writeFileSync(
    flags.get("--write"),
    gzipSync(JSON.stringify(output) + "\n", { level: 9 }),
  );
await loader.close();
console.log(
  "seconds",
  ((performance.now() - started) / 1000).toFixed(1),
  reference
    ? `compared ${compared} (mesh) + ${pureCompared} (pure), failures ${failures}`
    : "written",
);
process.exit(failures ? 1 : 0);
