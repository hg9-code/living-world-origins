// Phase 12A.1R.2-OPT.4R.4-M2 scenarios and benchmark: runs the transport
// scenarios through the real engine (src/transport/scenarios.ts), writes the
// sealed checkpoints the visual evidence loads into the browser, and
// measures vessel tick cost, command cost, checkpoint size and restore.
// Times are wall clock on this machine (Node, one thread).
//   node scripts/m2-scenarios.mjs [out=m2-evidence/checkpoints]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createServer } from "vite";

const out = process.argv[2] ?? "m2-evidence/checkpoints";
mkdirSync(out, { recursive: true });
const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const S = await v.ssrLoadModule("/src/transport/scenarios.ts");
const { harbours } = await v.ssrLoadModule("/src/transport/harbours.ts");
const { RegionSnapshotManager } = await v.ssrLoadModule("/src/planet/state.ts");
const { stepTransport } = await v.ssrLoadModule("/src/transport/vessels.ts");
const { worldOf, models } = await v.ssrLoadModule("/src/biosphere/authority.ts");
await v.close();

const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const p95 = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];
const bench = { scenarios: {}, commands: {}, checkpoints: {} };
const views = {};
const save = (name, run, label, extra = {}) => {
  const f = label ? run.frames.find((x) => x.label === label) : { snapshot: run.s, tick: run.tick() };
  if (!f) throw Error("no frame " + label);
  const raw = JSON.stringify(f.snapshot);
  writeFileSync(join(out, name + ".json"), raw);
  views[name] = { radius: run.radius, tick: f.tick, label: label ?? "", bytes: raw.length, gzip: gzipSync(raw).length, ...extra };
};
const timed = async (kind, f) => {
  const t = performance.now();
  const r = await f();
  (bench.commands[kind] ??= []).push(performance.now() - t);
  return r;
};
const summary = (run) => ({
  ticks: run.ticks,
  advanceMsMedian: med(run.advanceMs),
  advanceMsP95: p95(run.advanceMs),
  maxStepM: run.maxStep,
  stats: run.p.transport.stats,
  commands: Object.fromEntries(
    [...new Set(run.commandMs.map((c) => c.kind))].map((k) => {
      const a = run.commandMs.filter((c) => c.kind === k).map((c) => c.ms);
      return [k, { n: a.length, medianMs: med(a), maxMs: Math.max(...a) }];
    }),
  ),
});

// 1. Intercontinental sailboat A → B → C → A, with the mid-voyage and the
//    first region crossing captured.
let crossing = null;
let ocean = null;
const t0 = performance.now();
const sail = await S.sailboatScenario(sim, {
  midVoyage: async (run) => {
    run.frame("mid-voyage A to B");
    // On to the first region crossing (the host moves the vessel between regions).
    const first = run.p.transport.stats.crossings;
    await run.advance(400, () => run.p.transport.stats.crossings > first);
    run.frame("first region crossing");
    crossing = { tick: run.tick(), region: run.p.regions.find((r) => (r.vessels ?? []).length).id };
    await run.advance(25);
    run.frame("open ocean A to B");
    ocean = { env: run.vessel().status };
  },
});
bench.scenarios.sailboat = { ...summary(sail.run), wallS: (performance.now() - t0) / 1000, legs: sail.legs.map((l) => ({ dest: l.dest, ticks: l.ticks, arrived: l.arrived, berthM: l.distance, plannedM: l.planned?.detail?.metres })) };
save("v03-sailboat-npcs-goods", sail.run, "sailboat loaded at A");
save("v05-unloading", sail.run, "unloaded at B");
save("v10-ocean-crossing", sail.run, "open ocean A to B", { ocean });
save("v11-arrival", sail.run, "sailboat at CONTINENT_B");
save("v12-cross-region", sail.run, "first region crossing", { crossing });
save("v13-restore-mid-voyage", sail.run, "mid-voyage A to B");
views.harbours = Object.fromEntries(Object.entries(sail.harbours).map(([k, h]) => [k, { up: h.up, forward: h.forward, landing: h.landing, metres: h.metres }]));

// 2. Coastal boat with a hare.
const t1 = performance.now();
const boat = await S.boatScenario(sim);
bench.scenarios.boat = { ...summary(boat.run), wallS: (performance.now() - t1) / 1000, results: Object.fromEntries(Object.entries(boat.results).map(([k, r]) => [k, r.ok ? "ok" : r.reason])) };
save("v02-boat-animals", boat.run, "boat with a hare aboard");
save("v09-coastal-voyage", boat.run, "boat arrived along the coast");

// 3. River raft at R512.
const t2 = performance.now();
const raft = await S.raftScenario(sim);
bench.scenarios.raft = { ...summary(raft.run), wallS: (performance.now() - t2) / 1000, results: Object.fromEntries(Object.entries(raft.results).map(([k, r]) => [k, r.ok ? "ok" : r.reason])) };
save("v01-raft-npcs", raft.run, "raft with two founders");
save("v08-river-crossing", raft.run, "raft at the river berth");

// 4. Loading to the cargo limit and a rejected overload (boat at C, R128).
const cap = await new S.Run(sim, 128).start();
const hc = harbours(cap.w, "BOAT", cap.actor("Kin-C1").up, 60, 400, 1)[0];
const res = {};
res.launch = await cap.cmd({ kind: "launch", type: "BOAT", at: hc.up, forward: hc.forward, owner: "community:CONTINENT_C" });
res.provision = await timed("provision", () => cap.cmd({ kind: "provision", at: hc.landing, owner: "community:CONTINENT_C", items: [{ type: "log", qty: 14 }, { type: "grain", qty: 2 }] }));
res.walk = await timed("walk", () => cap.cmd({ kind: "walk", entity: "Kin-C1", to: hc.landing }));
await cap.walks();
res.board = await timed("board", () => cap.cmd({ kind: "board", vessel: "Vessel-1", entity: "Kin-C1" }));
const store = cap.p.regions.flatMap((r) => r.stores ?? [])[0];
const log = store.items.find((x) => x.type === "log");
res["load 13 logs"] = await timed("load", () => cap.cmd({ kind: "load", vessel: "Vessel-1", store: store.id, item: log.id, qty: 13, by: "Kin-C1" }));
cap.frame("loading");
save("v04-loading", cap, "loading", { results: { ...res } });
const rest = cap.p.regions.flatMap((r) => r.stores ?? [])[0];
const more = rest.items.find((x) => x.type === "log");
res["load 1 more log (overload)"] = await timed("load", () => cap.cmd({ kind: "load", vessel: "Vessel-1", store: rest.id, item: more.id, qty: 1, by: "Kin-C1" }));
const grain = rest.items.find((x) => x.type === "grain");
res["load 2 grain (to the limit)"] = await timed("load", () => cap.cmd({ kind: "load", vessel: "Vessel-1", store: rest.id, item: grain.id, qty: 2, by: "Kin-C1" }));
cap.frame("maximum capacity");
save("v06-maximum-capacity", cap, "maximum capacity", { cargoKg: cap.vessel().cargo.reduce((s, c) => s + c.kg, 0), results: Object.fromEntries(Object.entries(res).map(([k, r]) => [k, r.ok ? "ok" : r.reason])) });
res["load overload again"] = await cap.cmd({ kind: "load", vessel: "Vessel-1", store: rest.id, item: more.id, qty: 1, by: "Kin-C1" });
save("v07-rejected-overload", cap, null, { rejected: res["load overload again"], results: Object.fromEntries(Object.entries(res).map(([k, r]) => [k, r.ok ? "ok" : r.reason])) });
bench.capacity = Object.fromEntries(Object.entries(res).map(([k, r]) => [k, r.ok ? "ok" : r.reason]));
// Voyage planning cost (coastal and intercontinental).
const far = harbours(cap.w, "BOAT", hc.up, 120, 400, 6).at(-1);
await timed("voyage (coastal plan)", () => cap.cmd({ kind: "voyage", vessel: "Vessel-1", to: far.up, dest: "coast", berth: far.forward }));

// 5. Checkpoint sizes and restore/seal cost with an active voyage.
const m = new RegionSnapshotManager();
const mid = JSON.parse(readFileSync(join(out, "v13-restore-mid-voyage.json"), "utf8"));
const times = [];
for (let i = 0; i < 20; i++) {
  const t = performance.now();
  const p = await sim.restore(mid);
  await m.seal(p);
  times.push(performance.now() - t);
}
bench.checkpoints.restoreSealMsMedian = med(times);
// Vessel step alone (helm, 4 physics substeps, passenger and animal sync,
// walks) on the mid-voyage world: 200 consecutive ticks.
{
  const p = await sim.restore(mid);
  const w = worldOf(128, 73, models.natural6);
  const step = [];
  for (let i = 0; i < 200; i++) {
    const t = performance.now();
    stepTransport(p, w);
    step.push(performance.now() - t);
    p.regions.forEach((r) => r.tick++);
  }
  bench.vesselStep = { ticks: 200, medianMs: med(step), p95Ms: p95(step), maxMs: Math.max(...step), note: "stepTransport only, one underway SAILBOAT with 2 passengers and 4 cargo entries" };
}
bench.checkpoints.views = views;
bench.commands = Object.fromEntries(Object.entries(bench.commands).map(([k, a]) => [k, { n: a.length, medianMs: med(a), maxMs: Math.max(...a) }]));
writeFileSync(join(out, "..", "m2-bench.json"), JSON.stringify(bench, null, 1));
writeFileSync(join(out, "index.json"), JSON.stringify(views, null, 1));
console.log(JSON.stringify(bench, null, 1));
