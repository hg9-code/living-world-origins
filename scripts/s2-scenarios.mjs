// Phase 12A-S2 scenarios for visual evidence: runs natural8 through the real
// engine and writes sealed checkpoints at the moments the 16 evidence views
// need (an NPC near a bush, approaching, harvesting, a bare bush, eating,
// drinking at a river, animals feeding, regrowth, food on a boat and eaten
// after transport, and food resources on each continent). Each view records
// the entity to frame and the point to look at, both from authoritative
// state. Times are wall clock on this machine.
//   node scripts/s2-scenarios.mjs [out=s2-evidence/checkpoints] [--ticks N]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith("--") && !/^\d+$/.test(a)) ?? "s2-evidence/checkpoints";
const TICKS = args.includes("--ticks") ? Number(args[args.indexOf("--ticks") + 1]) : 1500;
mkdirSync(out, { recursive: true });
const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { models, worldOf, authority } = await v.ssrLoadModule("/src/biosphere/authority.ts");
const { sourceById, foodNear } = await v.ssrLoadModule("/src/survival/resources.ts");
const { drinkById } = await v.ssrLoadModule("/src/survival/water.ts");
const S = await v.ssrLoadModule("/src/transport/scenarios.ts");
await v.close();

const OWNER = "00000000-0000-4000-8000-0000000000a1";
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const w = worldOf(128, 73, models.natural8);
const views = {};
const save = (name, snap, meta) => {
  const raw = JSON.stringify(snap);
  writeFileSync(join(out, name + ".json"), raw);
  views[name] = { radius: 128, bytes: raw.length, ...meta };
  console.log(name, JSON.stringify(meta).slice(0, 160));
};
const P = (s) => JSON.parse(s.data);
const actorsOf = (p) => p.regions.flatMap((r) => r.actors);
const wildOf = (p) => p.regions.flatMap((r) => r.wildlife ?? []);

// ---------------------------------------------------- long natural8 run ----
let s = await sim.create(OWNER, 73, false, { model: models.natural8, radius: 128 });
const ring = []; // last 40 sealed snapshots
const seen = new Set();
const firsts = {};
let prevWild = new Map(wildOf(P(s)).map((x) => [x.id, x]));
let prevFood = new Map();
const t0 = performance.now();
for (let i = 1; i <= TICKS; i++) {
  s = await sim.advance(s);
  const p = P(s);
  ring.push(s);
  if (ring.length > 40) ring.shift();
  const tick = p.regions[0].tick;
  for (const e of p.survival.log) {
    const k = e.tick + e.kind + e.entity + e.target;
    if (seen.has(k)) continue;
    seen.add(k);
    // First harvest by a humanoid founder of a berry bush: views 1–3.
    // (one that walked to it: ≥ 2.5 m away 30 ticks earlier).
    if (e.kind === "harvest" && !firsts.harvest && e.tick === tick && ring.length === 40) {
      const src = sourceById(w, e.target);
      const then = actorsOf(P(ring[10])).find((a) => a.id === e.entity);
      const clear = src && !authority(w).flora.nearby(src.position, 3.5, ["tree"]).length && !authority(w).flora.nearby(then?.up ?? src.position, 3.5, ["tree"]).length;
      if (src?.kind === "berry-bush" && then && clear && w.distance(then.up, src.position) >= 2.5) firsts.harvest = { e, at: s, before: [...ring] };
    }
    if (e.kind === "eat" && !firsts.eat && e.tick === tick) firsts.eat = { e, at: s };
    if (e.kind === "drink" && e.tick === tick && !firsts.drink && /^Kin-/.test(e.entity)) firsts.drink = { e, at: s };
  }
    // Bare berry bush (units 0) and its regrowth (0 → ≥ 1).
  const food = new Map(p.regions.flatMap((r) => r.food));
  for (const [id, units] of food) {
    const src = sourceById(w, id);
    if (src?.kind !== "berry-bush") continue;
    // A bush in the open (no tree within 3 m, no NPC on it) reads clearly on screen.
    const open = () => !authority(w).flora.nearby(src.position, 3, ["tree"]).length && !actorsOf(p).some((a) => w.distance(a.up, src.position) < 1.2);
    if (units === 0 && !firsts.bare && open()) firsts.bare = { id, at: s, tick };
    if (firsts.bare?.id === id && units >= 1 && prevFood.get(id) === 0 && !firsts.regrow) firsts.regrow = { id, at: s, tick };
  }
  if (firsts.bare && !firsts.regrow && !food.has(firsts.bare.id) && prevFood.get(firsts.bare.id) === 0) firsts.regrow = { id: firsts.bare.id, at: s, tick };
  prevFood = food;
  // Animals feeding: hunger fell while on the ground (not flying).
  for (const x of wildOf(p)) {
    const b = prevWild.get(x.id);
    const bird = x.species === "finch" || x.species === "chough" || x.species === "gull";
    // Birds: feeding on the ground (landed), not resting on a perch.
    const flying = ["takeoff", "flap", "glide", "soar", "land", "fly"].includes(x.state);
    if (!b || !(x.hunger < b.hunger - 1e-6) || flying || (bird && x.state === "perch")) continue;
    const key = bird ? "bird" : x.species;
    if (!firsts[key] && i > 30) firsts[key] = { id: x.id, at: s, tick, state: x.state, species: x.species };
  }
  for (const a of actorsOf(p))
    if (a.id.startsWith("Deer-") && !firsts.deer && a.action === "consume" && i > 30) firsts.deer = { id: a.id, at: s, tick };
  prevWild = new Map(wildOf(p).map((x) => [x.id, x]));
}
const runMs = performance.now() - t0;
console.log("run", TICKS, "ticks", (runMs / TICKS).toFixed(1), "ms/tick", Object.keys(firsts).join(","));

const h = firsts.harvest;
if (h) {
  const src = sourceById(w, h.e.target);
  const meta = (tick) => ({ focus: h.e.entity, look: src.position, target: src.id, event: h.e });
  save("v01-npc-sees-bush", h.before[10], { ...meta(), label: "NPC sees a berry bush (≈30 ticks before harvest)" });
  save("v02-npc-approaches", h.before[32], { ...meta(), label: "NPC approaches (≈8 ticks before harvest)" });
  save("v03-npc-harvests", h.at, { ...meta(), label: "NPC harvests one unit" });
}
if (firsts.bare) {
  const src = sourceById(w, firsts.bare.id);
  save("v04-bush-depleted", firsts.bare.at, { focus: null, look: src.position, target: src.id, tick: firsts.bare.tick, label: "Berry bush harvested bare (units 0)" });
}
if (firsts.eat) save("v05-npc-eats", firsts.eat.at, { focus: firsts.eat.e.entity, look: null, event: firsts.eat.e, label: "NPC eats harvested berries" });
if (firsts.drink) save("v06-npc-drinks-river", firsts.drink.at, { focus: firsts.drink.e.entity, look: drinkById(w, firsts.drink.e.target)?.water ?? null, event: firsts.drink.e, label: "NPC drinks at fresh water" });
if (firsts.deer) save("v07-deer-grazes", firsts.deer.at, { focus: firsts.deer.id, look: null, tick: firsts.deer.tick, label: "Deer grazes" });
for (const [k, name, label] of [["ibex", "v08-ibex-feeds", "Ibex feeds"], ["hare", "v09-hare-forages", "Hare forages"], ["bird", "v10-bird-feeds", "Bird lands and feeds"]])
  if (firsts[k]) save(name, firsts[k].at, { focus: firsts[k].id, look: null, tick: firsts[k].tick, species: firsts[k].species, state: firsts[k].state, label });
if (firsts.regrow) {
  const src = sourceById(w, firsts.regrow.id);
  save("v11-food-regrows", firsts.regrow.at, { focus: null, look: src.position, target: src.id, tick: firsts.regrow.tick, bareTick: firsts.bare.tick, label: "The same bush regrown" });
}
// Continents: the end state framed at a founder of each continent.
const end = P(s);
for (const [c, id] of [["A", "Kin-A1"], ["B", "Kin-B1"], ["C", "Kin-C1"]]) {
  const a = actorsOf(end).find((x) => x.id === id);
  const near = foodNear(w, a.up, 20).sort((x, y) => w.distance(a.up, x.position) - w.distance(a.up, y.position));
  const berry = near.find((f) => f.kind === "berry-bush" && !authority(w).flora.nearby(f.position, 2.5, ["tree"]).length) ?? near[0];
  save(`v${{ A: 14, B: 15, C: 16 }[c]}-continent-${c}-food`, s, { focus: null, near: id, look: berry?.position ?? null, target: berry?.id ?? null, continent: c, sources20m: near.length, depleted: near.filter((f) => end.regions.some((r) => r.food.some(([fid]) => fid === f.id))).length, label: `Food resources on continent ${c}` });
}

// ------------------------------------------------ transported food (R128) ----
const fv = await S.foodVoyageScenario(sim);
const frame = (label) => fv.run.frames.find((f) => f.label === label);
const results = Object.fromEntries(Object.entries(fv.results).map(([k, r]) => [k, r.ok ? "ok" : "refused: " + r.reason]));
if (frame("food loaded onto the boat")) save("v12-food-loaded", frame("food loaded onto the boat").snapshot, { focus: "Kin-B1", vessel: "Vessel-1", look: null, tick: frame("food loaded onto the boat").tick, results, label: "Food loaded onto a boat" });
if (frame("transported food eaten")) save("v13-npc-eats-transported", frame("transported food eaten").snapshot, { focus: "Kin-B1", look: null, tick: frame("transported food eaten").tick, waited: fv.waited, results, label: "NPC eats transported food" });
writeFileSync(join(out, "index.json"), JSON.stringify(views, null, 1));
writeFileSync(join(out, "run.json"), JSON.stringify({ ticks: TICKS, msPerTick: runMs / TICKS, firsts: Object.fromEntries(Object.entries(firsts).map(([k, f]) => [k, { tick: f.tick ?? f.e?.tick, id: f.id ?? f.e?.entity }])), voyage: { results, ticks: fv.ticks, waited: fv.waited, ate: fv.ate, totals: fv.run.p.transport.totals } }, null, 1));
console.log("voyage", JSON.stringify(results), "ate", fv.ate);
