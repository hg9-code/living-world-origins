// Byte-exact prop placement reference (Phase 12A.1R.2-OPT.2R).
//
// Streams terrain through the real terrainTiles() code with a stand-in GLB
// library (one or two parts per catalog asset, plain box geometry: the
// placement code only reads the part list, the bounding sphere and the
// material) and records, for every shown patch with props, every
// InstancedMesh in scene order: asset, LOD and part, instance count, the
// SHA-256 of the exact instanceMatrix bytes, the bounding sphere and the
// shadow flags. Worlds legacy and natural, radii 32/128/512, dense and
// sparse (mobile) profiles, every cube face plus a seam and a corner, at
// ground level and from 60 m (other layer sets and LODs).
//
// The reference was written from the OPT.2 code before any OPT.2R change
// and must never be regenerated to hide a mismatch.
//
//   node scripts/props-reference.mjs --write tests/fixtures/props-reference.json.gz
//   node scripts/props-reference.mjs --check tests/fixtures/props-reference.json.gz
//
// --check additionally compares the pure prop builder
// (src/biosphere/prop-build.ts) when present.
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
  pure = await load("biosphere/prop-build");
} catch {
  pure = null;
}
const T = await import("three");

const digest = (a) =>
  createHash("sha256")
    .update(Buffer.from(a.buffer, a.byteOffset, a.byteLength))
    .digest("hex")
    .slice(0, 16);

// Stand-in library: deterministic part lists; trees carry two parts.
const assets = [
  "pine-01", "pine-02", "oak-01", "oak-02", "stone-01", "boulder-01",
  "talus-01", "cliff-01", "grass-01", "grass-02", "shrub-01",
  "broadleaf-01", "berry-01", "log-01", "branch-01",
  // trunks-4 alpine vegetation (M1); appended so earlier parts are unchanged.
  "flower-01", "flower-02", "alpine-shrub-01", "cushion-01", "tussock-01",
];
const material = new T.MeshBasicMaterial();
const partsOf = new Map();
for (const [k, id] of assets.entries())
  for (const lod of ["high", "medium", "low"]) {
    const n = /pine|oak|broadleaf/.test(id) ? 2 : 1;
    const list = [];
    for (let p = 0; p < n; p++) {
      const g = new T.BoxGeometry(0.5 + k * 0.1, 1 + p, 0.4 + p * 0.2);
      g.name = id + ":" + lod + ":" + p;
      g.computeBoundingSphere();
      list.push({ geometry: g, material });
    }
    partsOf.set(id + ":" + lod, list);
  }
// The layer set of each patch's props is observed through the shared flora
// instance (the source is not instrumented); the LOD from the part names.
let current = null;
const library = { parts: (id, lod) => partsOf.get(id + ":" + lod) ?? [] };
const { floraOf } = await load("biosphere/authority");

const seed = Number(flags.get("--seed"));
const directions = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
  [1, 1, 0.05], // seam between two faces
  [1, 1, 1], // cube corner
  [0.12, 0.31, 0.94], // benchmark direction
];
const profiles = [
  { name: "dense", resolution: 24, depth: 4, sparse: false },
  { name: "sparse", resolution: 16, depth: 3, sparse: true },
];
const heights = [1.7, 60];
const worlds = Object.fromEntries(
  flags.get("--worlds").split(",").map((n) => {
    if (!models[n]) throw new Error("Unknown world " + n);
    return [n, models[n]];
  }),
);
const keyOf = (u) => [u.face, u.depth, u.a0, u.a1, u.b0, u.b1].join(":");

function record(props) {
  return props.children.map((m) => {
    const s = m.boundingSphere;
    return [
      m.geometry.name,
      m.count,
      digest(m.instanceMatrix.array),
      [s.center.x, s.center.y, s.center.z, s.radius].join(","),
      (m.castShadow ? 1 : 0) + (m.receiveShadow ? 2 : 0),
    ];
  });
}

function collect(world, profile) {
  const out = new Map();
  const f = floraOf(world);
  const within = f.within;
  const calls = new Map();
  f.within = (face, a0, a1, b0, b1, layers) => {
    current = { layers: layers.join(","), lod: "low" };
    calls.set([face, a0, a1, b0, b1].join(":"), current);
    return within(face, a0, a1, b0, b1, layers);
  };
  const tiles = terrainTiles(world, {
    resolution: profile.resolution,
    budget: Infinity,
    cache: 0,
    // OPT.3: unmorphed geometry and the pre-OPT.3 selection (no merge
    // hysteresis, no morph-delayed coarsening), as the reference was taken.
    geomorph: false,
    mergeFactor: 1,
    library,
    sparse: profile.sparse,
  });
  for (const d of directions)
    for (const above of heights) {
      const u = new T.Vector3(...d).normalize();
      const h = tiles.heightAt(u.toArray());
      const camera = u.multiplyScalar(1 + (h + above) / world.radius);
      // Converge: geometry, then props for the shown patches.
      for (let i = 0; i < 4; i++) tiles.select(camera, 0, profile.depth);
      for (const m of tiles.group.children) {
        const props = m.children.find((c) => c.isGroup);
        if (!props || !props.children.length) continue;
        const u = m.userData;
        const c = calls.get([u.face, u.a0, u.a1, u.b0, u.b1].join(":"));
        // LOD of the patch: from the scene's part names (grass and pebbles
        // always use "low"); "low" when only those are present.
        const named = props.children
          .map((m) => m.geometry.name.split(":"))
          .find(([id]) => !/^grass|^stone-01/.test(id));
        const k = keyOf(u) + "|" + c.layers + ":" + (named ? named[1] : "low");
        out.set(k, record(props));
      }
    }
  tiles.dispose();
  f.within = within;
  current = null;
  return out;
}

const started = performance.now();
const reference = flags.get("--check")
  ? JSON.parse(gunzipSync(readFileSync(flags.get("--check"))).toString("utf8"))
  : null;
const output = { seed, worlds: {} };
let compared = 0,
  pureCompared = 0,
  instances = 0,
  failures = 0;
const fail = (msg) => {
  failures++;
  if (failures <= 20) console.error("MISMATCH", msg);
};
for (const [name, model] of Object.entries(worlds))
  for (const radius of [32, 128, 512])
    for (const profile of profiles) {
      const world = worldOf(radius, seed, model);
      const label = name + ":" + radius + ":" + profile.name;
      const got = collect(world, profile);
      output.worlds[label] = Object.fromEntries(got);
      for (const list of got.values()) for (const m of list) instances += m[1];
      if (reference) {
        const ref = reference.worlds[label] ?? {};
        for (const [k, v] of Object.entries(ref)) {
          compared++;
          const g = got.get(k);
          if (!g) fail(label + " " + k + " missing");
          else if (JSON.stringify(g) !== JSON.stringify(v))
            fail(label + " " + k + " differs");
        }
        if (got.size !== Object.keys(ref).length)
          fail(label + " patch count " + got.size + " vs " + Object.keys(ref).length);
        // Pure builder: same matrices, groups and order without Three.js.
        if (pure) {
          const f = floraOf(worldOf(radius, seed, model));
          for (const [k, v] of Object.entries(ref)) {
            const [where, propsKey] = k.split("|");
            const [face, , a0, a1, b0, b1] = where.split(":");
            const [layers, lod] = propsKey.split(":");
            const built = pure.buildProps(f, {
              face, a0: +a0, a1: +a1, b0: +b0, b1: +b1,
              layers: layers.split(","), lod, radius,
            });
            pureCompared++;
            const rows = [];
            for (const [gi, g] of built.groups.entries()) {
              const m = built.matrices.subarray(g.offset * 16, (g.offset + g.count) * 16);
              for (const part of library.parts(g.asset, g.lod))
                rows.push([part.geometry.name, g.count, digest(m)]);
              void gi;
            }
            const expect = v.map((r) => r.slice(0, 3));
            if (JSON.stringify(rows) !== JSON.stringify(expect))
              fail(label + " " + k + " pure builder differs");
          }
        }
      }
      console.log(label, got.size, "patches with props");
    }
if (flags.get("--write")) {
  writeFileSync(flags.get("--write"), gzipSync(JSON.stringify(output)));
  console.log("wrote", flags.get("--write"));
}
console.log(
  "seconds",
  ((performance.now() - started) / 1000).toFixed(1),
  "instances",
  instances,
  reference ? `compared ${compared} (mesh) + ${pureCompared} (pure), failures ${failures}` : "",
);
await loader.close();
process.exit(failures ? 1 : 0);
