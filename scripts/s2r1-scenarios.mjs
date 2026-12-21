// Phase 12A-S2R.1 scenarios for visual evidence: runs natural11 (habitat-1
// + reserve-1) through the real engine and writes sealed checkpoints:
//   h01–h03  the founder groups of continents A, B and C at their safe
//            habitats (tick 1), with the host-side food and water paths;
//   h04      the NPCs of a shared region at their safe habitat (tick 1);
//   h05      the first natural drink of a founder;
//   h06      the first water or energy reserve use of an NPC (food uses
//            start at tick 1 for NPCs with a mind, whose hunger starts at
//            0.85: the first of those is used if no other occurs);
//   h07      an animal at its spawn point (walking path to fresh water).
// Each view records the entity to frame and, where the host knows them,
// the site's path lengths (evidence only; never given to an NPC).
//   node scripts/s2r1-scenarios.mjs [out=s2r1-evidence/checkpoints] [--ticks N] [--seed 73]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith("--") && !/^\d+$/.test(a)) ?? "s2r1-evidence/checkpoints";
const TICKS = args.includes("--ticks") ? Number(args[args.indexOf("--ticks") + 1]) : 1200;
const SEED = args.includes("--seed") ? Number(args[args.indexOf("--seed") + 1]) : 73;
mkdirSync(out, { recursive: true });
const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { models } = await v.ssrLoadModule("/src/biosphere/authority.ts");
const { founderSites, sharedSite } = await v.ssrLoadModule("/src/biosphere/founders.ts");
await v.close();

const OWNER = "00000000-0000-4000-8000-0000000000a1";
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const model = models.natural11;
const views = {};
const P = (s) => JSON.parse(s.data);
const actor = (s, id) => P(s).regions.flatMap((r) => [...r.actors, ...(r.wildlife ?? [])]).find((a) => a.id === id);
const save = (name, snap, meta) => {
  const raw = JSON.stringify(snap);
  writeFileSync(join(out, name + ".json"), raw);
  const a = actor(snap, meta.focus);
  views[name] = { radius: 128, seed: SEED, bytes: raw.length, tick: P(snap).regions[0].tick, reserve: a?.reserve ?? null, ...meta };
  console.log(name, JSON.stringify(views[name]).slice(0, 220));
};
const sites = founderSites(SEED, 128, model);
const shared = ["E", "F"].map((f) => sharedSite(SEED, 128, model, f)).filter(Boolean);
const paths = (s) => ({ continent: s.continent, face: s.face, biome: s.biome, foodPathM: s.paths.food.metres, waterPathM: s.paths.water.metres });

let s = await sim.create(OWNER, SEED, false, { model, radius: 128 });
s = await sim.advance(s);
for (const [i, site] of sites.entries()) save(`h0${i + 1}-founders-${site.continent.slice(-1)}`, s, { focus: site.founders[0].id, site: paths(site) });
const sharedNpc = P(s).regions.flatMap((r) => r.actors).find((a) => /^Fern-/.test(a.id) && shared.some((x) => x.face === a.id.slice(-1)));
if (sharedNpc) save("h04-shared-region", s, { focus: sharedNpc.id, site: paths(shared.find((x) => x.face === sharedNpc.id.slice(-1))) });
const animal = P(s).regions.flatMap((r) => r.wildlife ?? []).find((x) => x.species === "ibex" || x.species === "hare");
if (animal) save("h07-animal-spawn", s, { focus: animal.id });

let drank = null,
  reserveUse = null,
  firstFood = null;
const seen = new Set();
for (let t = 2; t <= TICKS && !(drank && reserveUse); t++) {
  const before = s;
  s = await sim.advance(s);
  for (const e of P(s).survival.log) {
    const k = e.tick + e.kind + e.entity + e.target;
    if (seen.has(k) || e.tick !== t) continue;
    seen.add(k);
    if (!drank && e.kind === "drink" && /^Kin-/.test(e.entity)) {
      drank = true;
      save("h05-first-natural-drink", s, { focus: e.entity });
    }
    if (!reserveUse && e.kind === "reserve" && /^(Kin|Fern|Nova)/.test(e.entity) && e.target !== "food") {
      reserveUse = true;
      save("h06-reserve-use", s, { focus: e.entity, need: e.target, amount: Number(e.detail), before: actor(before, e.entity)?.reserve ?? null });
    }
    if (!firstFood && e.kind === "reserve" && e.target === "food") firstFood = { snap: s, e };
  }
}
if (!reserveUse && firstFood) save("h06-reserve-use", firstFood.snap, { focus: firstFood.e.entity, need: "food", amount: Number(firstFood.e.detail) });
writeFileSync(join(out, "index.json"), JSON.stringify(views, null, 1));
console.log("wrote", Object.keys(views).length, "views to", out);
