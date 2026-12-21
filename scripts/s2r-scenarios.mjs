// Phase 12A-S2R scenarios for visual evidence: runs natural9 (forage-2) and
// natural8 (forage-1) from the same seed through the real engine and writes
// sealed checkpoints at the moments the evidence views need:
//   r01  an actor at a loop forage-2 detects and later recovers from,
//   r02  the same actor up to 120 ticks later (escape / wall following),
//   r03  the first drink that follows a detected loop (water reached),
//   r04  a drink at a remembered drinking place (place reused, uses >= 2),
//   r05  the same actor and tick as r01 under natural8 (forage-1),
//   r06  the same actor 120 ticks after r05 under natural8,
//   r07  a continent C founder still looping (an open limitation).
// Each view records the entity to frame. The checkpoint index also records
// the founder's spatial memory summary (counts only) and its net movement.
//   node scripts/s2r-scenarios.mjs [out=s2r-evidence/checkpoints] [--ticks N]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith("--") && !/^\d+$/.test(a)) ?? "s2r-evidence/checkpoints";
const TICKS = args.includes("--ticks") ? Number(args[args.indexOf("--ticks") + 1]) : 2000;
mkdirSync(out, { recursive: true });
const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const { models, worldOf } = await v.ssrLoadModule("/src/biosphere/authority.ts");
await v.close();

const OWNER = "00000000-0000-4000-8000-0000000000a1";
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const w = worldOf(128, 73, models.natural9);
const views = {};
const P = (s) => JSON.parse(s.data);
const actor = (s, id) => P(s).regions.flatMap((r) => r.actors).find((a) => a.id === id);
const memo = (a) => {
  const m = a.forage.map;
  return m ? { places: m.places.map((p) => "wfb"[p[0]]).join(""), tiles: m.tiles.length, loops: m.loops, escape: m.escape, follow: m.follow } : null;
};
const save = (name, snap, meta) => {
  const raw = JSON.stringify(snap);
  writeFileSync(join(out, name + ".json"), raw);
  const a = actor(snap, meta.focus);
  views[name] = { radius: 128, bytes: raw.length, tick: P(snap).regions[0].tick, thirst: a.vitals.thirst, memory: memo(a), ...meta };
  console.log(name, JSON.stringify(views[name]).slice(0, 200));
};

// ------------------------------------------------------ natural9 run ----
// The whole run is kept (about 45 kB a tick) so the views can be chosen
// after the fact: a loop that was followed by a drink by the same actor.
let s = await sim.create(OWNER, 73, false, { model: models.natural9, radius: 128 });
const snaps = [s];
const loops = []; // { id, tick }
const drinks = []; // { id, tick }
for (let i = 1; i <= TICKS; i++) {
  s = await sim.advance(s);
  snaps.push(s);
  for (const e of P(s).survival.log)
    if (e.tick === i && (e.kind === "loop" || e.kind === "drink")) (e.kind === "loop" ? loops : drinks).push({ id: e.entity, tick: i });
}
const at = (t) => snaps[t];
const recovered = loops.map((l) => ({ ...l, drink: drinks.find((d) => d.id === l.id && d.tick > l.tick) })).filter((l) => l.drink);
const loopAt = recovered[0] ? { ...recovered[0], up: actor(at(recovered[0].tick), recovered[0].id).up } : null;
if (loopAt) {
  save("r01-loop-detected", at(loopAt.tick), { focus: loopAt.id });
  const mid = Math.min(loopAt.tick + 120, loopAt.drink.tick - 1);
  save("r02-recovering", at(mid), { focus: loopAt.id, netM: Math.round(w.distance(loopAt.up, actor(at(mid), loopAt.id).up) * 10) / 10 });
  save("r03-water-after-loop", at(loopAt.drink.tick), { focus: loopAt.id, loopTick: loopAt.tick, ticksToWater: loopAt.drink.tick - loopAt.tick });
}
const reuse = drinks.find((d) => {
  const a = actor(at(d.tick), d.id);
  return a.forage.map?.places.some((pl) => pl[0] === 0 && pl[4] >= 2 && w.distance(a.up, [pl[1], pl[2], pl[3]]) < 3);
});
if (reuse) save("r04-remembered-water", at(reuse.tick), { focus: reuse.id });
// Open limitation: a continent C founder still looping (no drink after it).
const stuckC = loops.find((l) => /^Kin-C/.test(l.id) && !drinks.some((d) => d.id === l.id && d.tick > l.tick) && l.tick >= 600);
if (stuckC) save("r07-continent-C-unresolved", at(stuckC.tick), { focus: stuckC.id, loopsSoFar: loops.filter((l) => l.id === stuckC.id && l.tick <= stuckC.tick).length });
console.log("loops", loops.length, "recovered loops", recovered.length, "drinks", drinks.length);

// ------------------------------------- natural8 at the same moments ----
if (loopAt) {
  let s8 = await sim.create(OWNER, 73, false, { model: models.natural8, radius: 128 });
  let from = null;
  for (let t = 1; t <= loopAt.tick + 120; t++) {
    s8 = await sim.advance(s8);
    if (t === loopAt.tick) {
      from = actor(s8, loopAt.id).up;
      save("r05-natural8-same-tick", s8, { focus: loopAt.id });
    }
    if (t === loopAt.tick + 120)
      save("r06-natural8-120-later", s8, { focus: loopAt.id, netM: Math.round(w.distance(from, actor(s8, loopAt.id).up) * 10) / 10 });
  }
}
writeFileSync(join(out, "index.json"), JSON.stringify(views, null, 1));
console.log("wrote", Object.keys(views).length, "views to", out);
