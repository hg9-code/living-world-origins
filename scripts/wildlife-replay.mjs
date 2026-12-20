// Deterministic replay digest (Phase 12A.1R.2-OPT.4R.4-M1): creates a world
// through the real engine, advances it, and prints SHA-256 digests of the
// restored planet without the random session id — the whole world (regions,
// actors, wildlife, fauna, populations) and the wildlife alone — at a few
// checkpoints. Two builds simulate identically if and only if the digests
// match.
//   node scripts/wildlife-replay.mjs [world=natural4] [radius=128] [ticks=120]
import { createServer } from "vite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [world = "natural4", R = "128", T = "120"] = process.argv.slice(2);
const v = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { models } = await v.ssrLoadModule("/src/biosphere/authority.ts");
await v.close();
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const owner = "11111111-2222-4333-8444-555555555555";
let s = await sim.create(owner, 73, true, { model: models[world], radius: Number(R) });
const digest = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const out = {};
const ticks = Number(T);
for (let t = 0; t <= ticks; t++) {
  if (t === 0 || t === 30 || t === 60 || t === ticks) {
    const p = await sim.restore(s);
    delete p.session;
    out[t] = { world: digest(p), wildlife: digest(p.regions.map((r) => r.wildlife ?? [])), fauna: p.fauna ?? null };
  }
  if (t < ticks) s = await sim.advance(s);
}
console.log(JSON.stringify(out, null, 1));
