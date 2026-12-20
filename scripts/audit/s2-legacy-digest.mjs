// Phase 12A-S2: state digests of legacy presets after N ticks (session and
// revision stripped). Run on main and on the branch: identical output means
// natural4–7 and legacy worlds behave exactly as before.
//   node scripts/audit/s2-legacy-digest.mjs
// Digest of authoritative state after N ticks for legacy presets (session/revision stripped).
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "vite";
const v = await createServer({ configFile: false, logLevel: "error", root: process.cwd(), server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { models } = await v.ssrLoadModule("/src/biosphere/authority.ts");
await v.close();
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const O = "00000000-0000-4000-8000-0000000000a1";
const out = {};
for (const [name, eco, model, radius, n] of [["legacy", false, undefined, 32, 150], ["legacy+eco", true, undefined, 32, 150], ["natural5", false, "natural5", 128, 150], ["natural6", false, "natural6", 128, 150], ["natural7", false, "natural7", 128, 150], ["natural7+eco", true, "natural7", 128, 150], ["natural4", false, "natural4", 128, 100]]) {
  let s = await sim.create(O, 73, eco, model ? { model: models[model], radius } : {});
  for (let i = 0; i < n; i++) s = await sim.advance(s);
  const p = JSON.parse(s.data); p.session = ""; p.revision = 0;
  out[name] = createHash("sha256").update(JSON.stringify(p)).digest("hex");
}
console.log(JSON.stringify(out, null, 1));
