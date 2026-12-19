// Headless LOD transition benchmark (Phase 12A.1R.2-OPT.3).
//
// Drives the real terrain quadtree (src/biosphere/mesh.ts) along fixed
// camera paths with a 16 ms stepping clock and measures what a viewer would
// see change, without WebGL:
//
//   pop     The largest change of the *rendered* surface radius between two
//           consecutive frames at the same probe directions around the
//           camera (metres, and pixels at the reference 800 px / 42° view).
//           The rendered surface is evaluated exactly as the terrain vertex
//           shader draws it: per vertex mix(position, morph.xyz, factor),
//           factor = max(uMorph, uSide[side]) on odd border vertices, then
//           ray/triangle intersection along each probe direction.
//   crack   The largest gap between the rendered surfaces of two displayed
//           neighbours along shared borders (metres), i.e. what the skirts
//           would otherwise have to hide.
//   churn   Changes of the displayed patch set while the camera hovers at a
//           split threshold (LOD oscillation).
//   colour  (OPT.4) The largest change of the rendered vertex colour (linear
//           RGB, 0–1, interpolated over the hit triangle exactly as the
//           shader's mix(color, morphColor, factor)) at the same probes
//           between consecutive frames: material popping.
//
// Patch arrival is asynchronous in the browser; here builds are paced at one
// patch per select() (budget 0) so every run is deterministic. Mode "opt3"
// is the default configuration; mode "off" (geomorph: false, mergeFactor: 1)
// reproduces the pre-OPT.3 selection and instant swaps on the same arrays.
//
//   node scripts/lod-transitions.mjs [--radii 32,128,512] [--world natural]
//     [--modes opt3,off] [--res 24] [--depth 4] [--seed 73] [--out file.json]
import { createServer } from "vite";
import { writeFileSync } from "node:fs";

const flags = new Map([
  ["--radii", "32,128,512"],
  ["--world", "natural"],
  ["--modes", "opt3,off"],
  ["--res", "24"],
  ["--depth", "4"],
  ["--seed", "73"],
  ["--out", ""],
  ["--scenarios", ""],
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
const { terrainTiles, referenceScale } = await load("biosphere/mesh");
const { worldOf, models } = await load("biosphere/authority");
const mesh = await load("biosphere/mesh");
const { faceCoordinates, fromFace } = await load("biosphere/flora");
const T = await import("three");

const res = Number(flags.get("--res"));
// --depth auto: the radius-aware depth (OPT.4 lodDepth) when available.
const depthOf = (R) =>
  flags.get("--depth") === "auto" ? (mesh.lodDepth ? mesh.lodDepth(R, "high") : 4) : Number(flags.get("--depth"));
const seed = Number(flags.get("--seed"));
const row = res + 1;

// ---- rendered-surface evaluation (mirrors the terrain vertex shader) ----
function snapshot(tiles) {
  const lod = new Map(tiles.lod().map((x) => [x.key, x]));
  const byFace = new Map();
  for (const m of tiles.group.children) {
    const u = m.userData;
    const key = u.face + ":" + u.depth + ":" + u.a0 + ":" + u.b0;
    const x = lod.get(key);
    const g = m.geometry;
    const morph = g.getAttribute("morph")?.array;
    const colour = g.getAttribute("color").array;
    const p = {
      ...u,
      colour,
      morphColour: g.getAttribute("morphColor")?.array ?? colour,
      unit: colour instanceof Uint16Array ? 1 / 65535 : 1,
      position: g.getAttribute("position").array,
      index: g.index.array,
      morph,
      factor: x?.morph ?? 0,
      side: x?.side ?? [0, 0, 0, 0],
    };
    if (!byFace.has(u.face)) byFace.set(u.face, []);
    byFace.get(u.face).push(p);
  }
  return byFace;
}
function factorOf(p, k) {
  let f = p.factor;
  const bits = p.morph ? Math.round(p.morph[k * 4 + 3]) : 0;
  if (bits) f = Math.max(f, bits & 1 ? p.side[0] : bits & 2 ? p.side[1] : bits & 4 ? p.side[2] : p.side[3]);
  return f;
}
/** Rendered colour of vertex k (the shader's mix(color, morphColor, f)). */
function colourOf(p, k, out) {
  const f = factorOf(p, k);
  for (let c = 0; c < 3; c++) {
    const a = p.colour[k * 3 + c] * p.unit, b = p.morphColour[k * 3 + c] * p.unit;
    out[c] = a + (b - a) * f;
  }
  return out;
}
function vertex(p, k, out) {
  const f = factorOf(p, k);
  for (let c = 0; c < 3; c++) {
    const a = p.position[k * 3 + c];
    out[c] = f > 0 && p.morph ? a + (p.morph[k * 4 + c] - a) * f : a;
  }
  return out;
}
const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
function rayTri(d, a, b, c) {
  // Radius t where t·d meets the plane of (a, b, c).
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  return (nx * a[0] + ny * a[1] + nz * a[2]) / (nx * d[0] + ny * d[1] + nz * d[2]);
}
const CA = [0, 0, 0], CB = [0, 0, 0], CC = [0, 0, 0];
/** Rendered radius (planet units) along unit direction d, or NaN. */
function radiusAt(snap, d, skip) {
  return hitAt(snap, d, skip).r;
}
/** Rendered radius and colour along d ({ r: NaN } when nothing is shown). */
function hitAt(snap, d, skip, wantColour = false) {
  const f = faceCoordinates(d);
  const list = snap.get(f.face);
  if (!list) return { r: NaN };
  for (const p of list) {
    if (p === skip) continue;
    if (f.a < p.a0 || f.a > p.a1 || f.b < p.b0 || f.b > p.b1) continue;
    const x = ((f.a - p.a0) / (p.a1 - p.a0)) * res, y = ((f.b - p.b0) / (p.b1 - p.b0)) * res;
    const i = Math.min(res - 1, Math.floor(x)), j = Math.min(res - 1, Math.floor(y));
    const fx = x - i, fy = y - j;
    const a = j * row + i, b = a + 1, c = a + row, dd = c + 1;
    // The diagonal this geometry's index actually draws in cell (i, j).
    const w = (j * res + i) * 6, ix = p.index;
    const main = [ix[w], ix[w + 1], ix[w + 2]].includes(a) && [ix[w], ix[w + 1], ix[w + 2]].includes(dd);
    let tri, bw;
    // Barycentric weights of (fx, fy) in the drawn triangle.
    if (main) {
      if (fx >= fy) { tri = [a, dd, b]; bw = [1 - fx, fy, fx - fy]; }
      else { tri = [a, c, dd]; bw = [1 - fy, fy - fx, fx]; }
    } else if (fx + fy <= 1) { tri = [a, c, b]; bw = [1 - fx - fy, fy, fx]; }
    else { tri = [b, c, dd]; bw = [1 - fy, 1 - fx, fx + fy - 1]; }
    const r = rayTri(d, vertex(p, tri[0], A), vertex(p, tri[1], B), vertex(p, tri[2], C));
    if (!wantColour) return { r };
    colourOf(p, tri[0], CA); colourOf(p, tri[1], CB); colourOf(p, tri[2], CC);
    return { r, c: [0, 1, 2].map((k) => CA[k] * bw[0] + CB[k] * bw[1] + CC[k] * bw[2]) };
  }
  return { r: NaN };
}
/** Probe directions around the camera nadir, out to the horizon (≤ 0.5 rad). */
function probes(camera) {
  const up = camera.clone().normalize();
  const h = Math.min(0.5, Math.acos(Math.min(1, 1 / camera.length())));
  const e = new T.Vector3(0, 1, 0).cross(up);
  if (e.lengthSq() < 1e-6) e.set(1, 0, 0).cross(up);
  e.normalize();
  const n = up.clone().cross(e);
  const out = [up.toArray()];
  for (let r = 1; r <= 10; r++)
    for (let s = 0; s < 24; s++) {
      const ang = (h * r) / 10, phi = (s / 24) * 2 * Math.PI + r * 0.37;
      const v = up.clone().multiplyScalar(Math.cos(ang))
        .addScaledVector(e, Math.sin(ang) * Math.cos(phi))
        .addScaledVector(n, Math.sin(ang) * Math.sin(phi));
      out.push(v.normalize().toArray());
    }
  return out;
}
/** Largest gap along shared borders of displayed patches near the camera. */
function crack(snap, camera, R) {
  let worst = 0;
  const near = camera.length() - 1 + 0.5;
  for (const list of snap.values())
    for (const p of list) {
      for (let s = 0; s < 4; s++)
        for (let t = 1; t < res; t += 1) {
          const [i, j] = [[t, 0], [res, t], [t, res], [0, t]][s];
          const k = j * row + i;
          const v = vertex(p, k, [0, 0, 0]);
          const l = Math.hypot(v[0], v[1], v[2]);
          const d = [v[0] / l, v[1] / l, v[2] / l];
          if (Math.hypot(d[0] * l - camera.x, d[1] * l - camera.y, d[2] * l - camera.z) > near) break;
          // Nudge just across the border into the neighbour.
          const eps = (p.a1 - p.a0) * 1e-4;
          const off = [[0, -eps], [eps, 0], [0, eps], [-eps, 0]][s];
          const q = fromFace(p.face, p.a0 + ((p.a1 - p.a0) * i) / res + off[0], p.b0 + ((p.b1 - p.b0) * j) / res + off[1]);
          const r = radiusAt(snap, q, p);
          if (Number.isFinite(r)) worst = Math.max(worst, Math.abs(r - l) * R);
        }
    }
  return worst;
}

// ---- camera paths -------------------------------------------------------
function paths(tiles, R) {
  const spot = new T.Vector3(0.93, 0.12, 0.34).normalize(); // E face, inland
  const surface = (u, metres) => u.clone().multiplyScalar(1 + (tiles.heightAt(u.toArray()) + metres) / R);
  const alt = (u, k) => u.clone().multiplyScalar(k);
  const lerpLog = (a, b, t) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * t);
  const ground = surface(spot, 1.7).length();
  const out = {};
  // 2+3+4+6: orbit → continent → region → ground over 10 s, then back.
  out.descentAscent = [];
  for (let f = 0; f <= 600; f++) out.descentAscent.push(alt(spot, 1 + lerpLog(3, ground - 1, f / 600)));
  for (let f = 0; f <= 600; f++) out.descentAscent.push(alt(spot, 1 + lerpLog(ground - 1, 3, f / 600)));
  // 8: rapid zoom, 1 s each way, three times.
  out.rapidZoom = [];
  for (let k = 0; k < 3; k++) {
    for (let f = 0; f <= 60; f++) out.rapidZoom.push(alt(spot, 1 + lerpLog(3, ground - 1, f / 60)));
    for (let f = 0; f <= 60; f++) out.rapidZoom.push(alt(spot, 1 + lerpLog(ground - 1, 3, f / 60)));
  }
  // 9: low flight (40 m) across the E/N cube-face edge and back, 8 s.
  out.faceCrossing = [];
  const from = new T.Vector3(1, 0.85, 0.2).normalize(), to = new T.Vector3(0.85, 1, 0.2).normalize();
  for (let f = 0; f <= 480; f++) {
    const t = f <= 240 ? f / 240 : (480 - f) / 240;
    const u = from.clone().lerp(to, t).normalize();
    out.faceCrossing.push(surface(u, 40));
  }
  // 10: repeated refinement: altitude oscillating ±8 % (1 s period) for
  // 5 s around 15 % of the radius.
  out.hover = [];
  for (let f = 0; f <= 300; f++) out.hover.push(alt(spot, 1 + 0.15 * (1 + 0.08 * Math.sin((f / 60) * 2 * Math.PI))));
  return out;
}

const worlds = models;
const results = { seed, res, depth: flags.get("--depth"), world: flags.get("--world"), runs: [] };
const wanted = list("--scenarios");
for (const R of list("--radii").map(Number))
  for (const mode of list("--modes")) {
    const world = worldOf(R, seed, worlds[flags.get("--world")]);
    const depth = depthOf(R);
    let t = 0;
    const opts = { budget: 0, cache: 64, resolution: res, now: () => t };
    if (mode === "off") Object.assign(opts, { geomorph: false, mergeFactor: 1 });
    const tiles = terrainTiles(world, opts);
    for (const [name, cams] of Object.entries(paths(tiles, R))) {
      if (wanted.length && !wanted.includes(name)) continue;
      // Converge at the first camera (not measured): each scenario starts
      // from a settled view.
      for (let f = 0; f < 4000; f++) {
        tiles.select(cams[0], 0, depth);
        t += 16;
        const s = tiles.stats();
        if (!s.pending && !s.morphing && f > 30) break;
      }
      const started = performance.now();
      let prev = snapshot(tiles);
      let prevKeys = "";
      const frames = [];
      let selectMs = 0, selectMax = 0;
      for (let f = 0; f < cams.length; f++) {
        const cam = cams[f];
        const s0 = performance.now();
        tiles.select(cam, 0, depth);
        const ms = performance.now() - s0;
        selectMs += ms;
        selectMax = Math.max(selectMax, ms);
        t += 16;
        const snap = snapshot(tiles);
        let pop = 0, popPx = 0, colourPop = 0;
        for (const d of probes(cam)) {
          const h0 = hitAt(prev, d, undefined, true), h1 = hitAt(snap, d, undefined, true);
          const r0 = h0.r, r1 = h1.r;
          if (!Number.isFinite(r0) || !Number.isFinite(r1)) continue;
          for (let k = 0; k < 3; k++) colourPop = Math.max(colourPop, Math.abs(h1.c[k] - h0.c[k]));
          const dr = Math.abs(r1 - r0) * R;
          const dist = Math.hypot(d[0] * r1 - cam.x, d[1] * r1 - cam.y, d[2] * r1 - cam.z) * R;
          pop = Math.max(pop, dr);
          popPx = Math.max(popPx, (dr / Math.max(dist, 1e-6)) * referenceScale);
        }
        const keys = tiles.lod().map((x) => x.key).sort().join(" ");
        const s = tiles.stats();
        frames.push({
          pop, popPx, colourPop,
          crack: f % 10 === 0 ? crack(snap, cam, R) : null,
          changed: keys !== prevKeys,
          shown: s.shown, morphing: s.morphing, stitched: s.stitched, pending: s.pending, triangles: s.triangles,
        });
        prevKeys = keys;
        prev = snap;
      }
      const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
      const pops = frames.slice(1).map((x) => x.pop), px = frames.slice(1).map((x) => x.popPx);
      const cracks = frames.map((x) => x.crack).filter((x) => x !== null);
      const run = {
        radius: R, mode, scenario: name, frames: frames.length,
        popMaxM: Math.max(...pops), popP99M: q(pops, 0.99), popMaxPx: Math.max(...px), popP99Px: q(px, 0.99),
        framesOver1Px: px.filter((x) => x > 1).length,
        colourPopMax: Math.max(...frames.slice(1).map((x) => x.colourPop)),
        colourPopP99: q(frames.slice(1).map((x) => x.colourPop), 0.99),
        depth,
        crackMaxM: Math.max(...cracks), crackP95M: q(cracks, 0.95),
        setChanges: frames.slice(1).filter((x) => x.changed).length,
        maxShown: Math.max(...frames.map((x) => x.shown)),
        maxTriangles: Math.max(...frames.map((x) => x.triangles)),
        maxMorphing: Math.max(...frames.map((x) => x.morphing ?? 0)),
        maxStitched: Math.max(...frames.map((x) => x.stitched ?? 0)),
        endPending: frames.at(-1).pending,
        selectMeanMs: selectMs / frames.length, selectMaxMs: selectMax,
        wallS: (performance.now() - started) / 1000,
      };
      results.runs.push(run);
      console.log(JSON.stringify(run));
    }
    tiles.dispose();
  }
if (flags.get("--out")) writeFileSync(flags.get("--out"), JSON.stringify(results, null, 1));
await loader.close();
