// Per-patch build cost split (Phase 12A.1R.2-OPT.4): buildPatch, buildMorph
// (OPT.3) and buildMaterial (OPT.4) on the main thread, median of 3 rounds
// over 12 patches per span. Usage: node scripts/patch-cost.mjs [world] [R]
import { createServer } from "vite";
const [world = "natural", R = "32"] = process.argv.slice(2);
const v = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { relief } = await v.ssrLoadModule("/src/biosphere/relief.ts");
const { models } = await v.ssrLoadModule("/src/biosphere/authority.ts");
const { buildPatch } = await v.ssrLoadModule("/src/biosphere/patch-build.ts");
const { buildMorph } = await v.ssrLoadModule("/src/biosphere/patch-morph.ts");
const { buildMaterial } = await v.ssrLoadModule("/src/biosphere/patch-material.ts");
await v.close();
const m = models[world];
if (!m) throw Error("unknown world " + world);
const radius = Number(R);
const g = relief(73, m.geography, m.terrain, radius);
const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
const rows = [];
for (const span of [1, 0.25, 0.0625, 0.0156]) {
  const inputs = Array.from({ length: 12 }, (_, k) => ({ face: "E", a0: -0.2 + k * span * 0.01, a1: -0.2 + k * span * 0.01 + span, b0: 0.05, b1: 0.05 + span, res: 24, radius }));
  const tb = [], tg = [], tm = [];
  for (let rep = 0; rep < 4; rep++) {
    let b = 0, gm = 0, mt = 0;
    for (const q of inputs) {
      let s;
      const t0 = performance.now();
      const p = buildPatch(g, q, undefined, (x) => (s = x));
      const t1 = performance.now();
      buildMorph(g, q, p);
      const t2 = performance.now();
      buildMaterial(g, q, s);
      const t3 = performance.now();
      b += t1 - t0; gm += t2 - t1; mt += t3 - t2;
    }
    if (rep) { tb.push(b / 12); tg.push(gm / 12); tm.push(mt / 12); }
  }
  rows.push({ span, buildMs: +med(tb).toFixed(2), morphMs: +med(tg).toFixed(2), materialMs: +med(tm).toFixed(2) });
}
console.log(JSON.stringify({ world, radius, res: 24, rows }, null, 1));
