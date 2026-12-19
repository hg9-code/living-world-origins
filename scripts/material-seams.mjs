// Material seam measurement (Phase 12A.1R.2-OPT.4).
//
// Builds pairs (and a corner triple) of terrain patches that share a border
// and compares the colour and splat weights each patch gives the SAME
// surface point: the OPT.3 builder arrays (grid-dependent slope and hash
// noise) against the OPT.4 level-independent packed material. Boundaries:
// same level, mixed level (2:1), cube-face edge and cube corner. Also
// checks the material morph target of the finer side's odd border vertices
// against the coarser side's linear interpolation (what geomorphing shows
// at a 2:1 border). Colour differences are in linear RGB units (0–1), splat
// differences in weight units (0–1).
//
//   node scripts/material-seams.mjs [world] [radius]   (default natural 32)
import { pathToFileURL } from "node:url";

/**
 * `m`: { relief, models, buildPatch, buildMaterial, fromFace,
 *        faceCoordinates }. Returns per-boundary maxima.
 */
export function measureSeams(m, world = "natural", radius = 32, seed = 73) {
  const model = m.models[world];
  const ground = m.relief(seed, model.geography, model.terrain, radius);
  const res = 16;
  function build(face, a0, a1, b0, b1) {
    const input = { face, a0, a1, b0, b1, res, radius };
    let samples;
    const p = m.buildPatch(ground, input, undefined, (s) => (samples = s));
    const mat = m.buildMaterial(ground, input, samples);
    const row = res + 1;
    const verts = [];
    for (let j = 0; j <= res; j++)
      for (let i = 0; i <= res; i++) {
        const k = j * row + i;
        const dir = m.fromFace(face, a0 + ((a1 - a0) * i) / res, b0 + ((b1 - b0) * j) / res);
        verts.push({
          dir,
          i,
          j,
          old: [...p.color.slice(k * 3, k * 3 + 3), ...p.splatA.slice(k * 4, k * 4 + 4), ...p.splatB.slice(k * 2, k * 2 + 2)],
          now: [
            ...Array.from(mat.color.slice(k * 3, k * 3 + 3), (x) => x / 65535),
            ...Array.from(mat.splatA.slice(k * 4, k * 4 + 4), (x) => x / 255),
            ...Array.from(mat.splatB.slice(k * 2, k * 2 + 2), (x) => x / 255),
          ],
          target: [
            ...Array.from(mat.morphColor.slice(k * 3, k * 3 + 3), (x) => x / 65535),
            ...Array.from(mat.morphSplatA.slice(k * 4, k * 4 + 4), (x) => x / 255),
            ...Array.from(mat.morphSplatB.slice(k * 2, k * 2 + 2), (x) => x / 255),
          ],
        });
      }
    return verts;
  }
  const near = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]) < 1e-7;
  /** Max colour / splat difference over points shared by two vertex sets. */
  function compare(A, B) {
    const out = { shared: 0, oldColour: 0, oldSplat: 0, colour: 0, splat: 0 };
    for (const a of A)
      for (const b of B) {
        if (!near(a.dir, b.dir)) continue;
        out.shared++;
        for (let c = 0; c < 9; c++) {
          const dOld = Math.abs(a.old[c] - b.old[c]),
            dNow = Math.abs(a.now[c] - b.now[c]);
          if (c < 3) {
            out.oldColour = Math.max(out.oldColour, dOld);
            out.colour = Math.max(out.colour, dNow);
          } else {
            out.oldSplat = Math.max(out.oldSplat, dOld);
            out.splat = Math.max(out.splat, dNow);
          }
        }
      }
    return out;
  }
  /**
   * Neighbour patch of the same span across the cube-face edge `side`
   * ("a1" or "b1") of (face, a0..a1, b0..b1): the other face's coordinates
   * are read just past the edge and the edge coordinate snapped to ±1.
   */
  function across(face, a0, a1, b0, b1, side) {
    const past = (t) =>
      m.faceCoordinates(
        m.fromFace(face, ...(side === "a1" ? [1 + 1e-6, b0 + (b1 - b0) * t] : [a0 + (a1 - a0) * t, 1 + 1e-6])),
      );
    const s0 = past(0),
      s1 = past(1);
    const other = s0.face;
    const span = side === "a1" ? a1 - a0 : b1 - b0;
    const snap = (x) => (Math.abs(Math.abs(x) - 1) < 1e-4 ? Math.sign(x) : x);
    const A = [snap(s0.a), snap(s1.a)],
      B = [snap(s0.b), snap(s1.b)];
    if (Math.abs(A[0]) === 1 && A[0] === A[1])
      return [other, A[0] > 0 ? 1 - span : -1, A[0] > 0 ? 1 : -1 + span, Math.min(...B), Math.max(...B)];
    return [other, Math.min(...A), Math.max(...A), B[0] > 0 ? 1 - span : -1, B[0] > 0 ? 1 : -1 + span];
  }
  const result = { world, radius, seed, res, materialRule: m.materialRule };
  // Same level: two quarter patches side by side.
  result.sameLevel = compare(build("E", -0.25, 0, 0.1, 0.35), build("E", 0, 0.25, 0.1, 0.35));
  // Mixed level: coarse 0.5 span next to a fine 0.25 span (2:1).
  const coarse = build("E", -0.5, 0, 0, 0.5),
    fine = build("E", 0, 0.25, 0.25, 0.5);
  result.mixedLevel = compare(coarse, fine);
  // Morph target of the fine side's odd border vertices (i = 0, odd j) vs
  // the coarse side's linear interpolation between its two even neighbours.
  let morph = 0;
  for (const v of fine.filter((x) => x.i === 0 && x.j % 2 === 1)) {
    const lo = fine.find((x) => x.i === 0 && x.j === v.j - 1),
      hi = fine.find((x) => x.i === 0 && x.j === v.j + 1);
    for (let c = 0; c < 9; c++)
      morph = Math.max(morph, Math.abs(v.target[c] - (lo.now[c] + hi.now[c]) / 2));
  }
  result.mixedLevel.morphTargetVsInterpolation = morph;
  // Cube-face edge: E's a = 1 edge against its neighbour face.
  const edgeIn = ["E", 0.75, 1, -0.2, 0.05];
  const edgeOut = across(...edgeIn, "a1");
  result.faceEdge = { faces: edgeIn[0] + "|" + edgeOut[0], ...compare(build(...edgeIn), build(...edgeOut)) };
  // Cube corner: three patches meeting at E's (1, 1) corner.
  const c0 = ["E", 0.75, 1, 0.75, 1];
  const c1 = across(...c0, "a1"),
    c2 = across(...c0, "b1");
  const P0 = build(...c0),
    P1 = build(...c1),
    P2 = build(...c2);
  const pairs = [compare(P0, P1), compare(P0, P2), compare(P1, P2)];
  result.corner = {
    faces: [c0[0], c1[0], c2[0]].join("|"),
    shared: pairs.reduce((s, p) => s + p.shared, 0),
    oldColour: Math.max(...pairs.map((p) => p.oldColour)),
    oldSplat: Math.max(...pairs.map((p) => p.oldSplat)),
    colour: Math.max(...pairs.map((p) => p.colour)),
    splat: Math.max(...pairs.map((p) => p.splat)),
  };
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [world = "natural", radius = "32"] = process.argv.slice(2);
  const { createServer } = await import("vite");
  const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
  const m = {
    ...(await v.ssrLoadModule("/src/biosphere/relief.ts")),
    ...(await v.ssrLoadModule("/src/biosphere/authority.ts")),
    ...(await v.ssrLoadModule("/src/biosphere/patch-build.ts")),
    ...(await v.ssrLoadModule("/src/biosphere/patch-material.ts")),
    ...(await v.ssrLoadModule("/src/biosphere/flora.ts")),
  };
  await v.close();
  console.log(JSON.stringify(measureSeams(m, world, Number(radius)), null, 1));
}
