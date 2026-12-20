// Phase 12A.1R.2-OPT.4R.4-M2R scenarios and benchmark (natural7, vessels-2):
// runs the transport scenarios through the real engine with asynchronous,
// hull-aware voyage planning, writes the sealed checkpoints the visual
// evidence loads, and measures planning (wall, CPU, queue), tick cost with
// and without a route search in flight, vessel step, held moves, checkpoint
// size and memory, next to the same sailboat scenario on natural6 (M2:
// planning inside the voyage command). Wall clock on this machine.
//   node scripts/m2r-scenarios.mjs [out=m2r-evidence/checkpoints]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createServer } from "vite";
import { WorkerPlanner } from "./host/planner-pool.mjs";
import { ensurePlannerBundle } from "./host/bundle-planner.mjs";
await ensurePlannerBundle({ log: (m) => console.log(m) });

const out = process.argv[2] ?? "m2r-evidence/checkpoints";
mkdirSync(out, { recursive: true });
const v = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await v.ssrLoadModule("/src/host/engine.ts");
const S = await v.ssrLoadModule("/src/transport/scenarios.ts");
const { harbours } = await v.ssrLoadModule("/src/transport/harbours.ts");
const { RegionSnapshotManager } = await v.ssrLoadModule("/src/planet/state.ts");
const { stepTransport, payloadOf } = await v.ssrLoadModule("/src/transport/vessels.ts");
const { checkRoute } = await v.ssrLoadModule("/src/transport/plan.ts");
const { vesselProfile, requiredDepth } = await v.ssrLoadModule("/src/transport/catalog.ts");
const { worldOf, models, authority } = await v.ssrLoadModule("/src/biosphere/authority.ts");
await v.close();

const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null);
const p95 = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)] : null);
const r1 = (x) => (x === null ? null : Math.round(x * 10) / 10);
const bench = { machine: { node: process.version, cpus: (await import("node:os")).cpus()[0].model }, scenarios: {}, planning: {}, hostTick: {}, checkpoints: {} };
const views = {};
const snapshots = {};
const keep = (name, run, snap, tick, extra = {}) => {
  const raw = JSON.stringify(snap);
  writeFileSync(join(out, name + ".json"), raw);
  views[name] = { radius: run.radius, world: run.world, tick, bytes: raw.length, gzip: gzipSync(raw).length, ...extra };
  snapshots[name] = snap;
};
const save = (name, run, label, extra = {}) => {
  const f = run.frames.find((x) => x.label === label);
  if (!f) throw Error("no frame " + label);
  keep(name, run, f.snapshot, f.tick, { label, ...extra });
};
const summary = (run, sim) => ({
  ticks: run.ticks,
  advanceMs: { p50: r1(med(run.advanceMs)), p95: r1(p95(run.advanceMs)), max: r1(Math.max(...run.advanceMs)) },
  driverPlanWaitMs: run.planWaitMs.map(r1),
  maxStepM: run.maxStep,
  stats: run.p.transport.stats,
  held: run.log("held").length,
  replans: run.log().filter((e) => e.kind === "plan-accepted" || e.kind === "plan-failed" || e.kind === "plan-stale").length,
  planner: sim.planner?.stats(),
  outcomes: (sim.outcomes ?? []).map((o) => `${o.tick} ${o.id} ${o.outcome}: ${o.detail}`),
});

// 1. Sailboat A → B → C → A on natural7, frames picked while it sails.
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const seen = {};
let shoal = null;
const t0 = performance.now();
const watchSail = (run) => {
  const ves = run.vessel();
  const o = ves?.order;
  if (!o) return;
  const p = vesselProfile(ves.type);
  const A = (seen.A ??= authority(run.w));
  // Closest pass to shallow water: the least depth on a ring 3 m beyond the hull side.
  if (o.dest === "CONTINENT_B" && o.index > 0 && o.index < o.waypoints.length - 1) {
    let least = Infinity;
    const f = ves.forward, u = ves.up;
    const side = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * 2 * Math.PI;
      const h = [0, 1, 2].map((i) => Math.cos(a) * f[i] + Math.sin(a) * side[i]);
      least = Math.min(least, A.depth(run.w.travel({ up: u, forward: h }, p.beam / 2 + 3).up));
    }
    if (!shoal || least < shoal.least) shoal = { least, tick: run.tick(), snapshot: run.s, need: requiredDepth(p, ves.cargo.reduce((x, c) => x + c.kg, 0)) };
  }
  // Harbour approach: the final leg, 10–14 m from the berth at C.
  if (o.dest === "CONTINENT_C" && o.index === o.waypoints.length - 1 && !seen.approach) {
    const d = run.w.distance(ves.up, o.waypoints.at(-1));
    if (d < 14) seen.approach = { tick: run.tick(), snapshot: run.s, metres: d };
  }
};
const sail = await S.sailboatScenario(sim, {
  world: "natural7",
  watch: watchSail,
  midVoyage: async (run) => {
    run.frame("mid-voyage A to B");
    const first = run.p.transport.stats.crossings;
    await run.advance(400, () => run.p.transport.stats.crossings > first);
    run.frame("first region crossing");
    seen.crossing = { tick: run.tick(), region: run.p.regions.find((r) => (r.vessels ?? []).length).id };
    await run.advance(25);
    run.frame("open ocean A to B");
  },
});
bench.scenarios.sailboat7 = { ...summary(sail.run, sim), wallS: r1((performance.now() - t0) / 1000), legs: sail.legs.map((l) => ({ dest: l.dest, ticks: l.ticks, arrived: l.arrived, berthM: r1(l.distance), planned: l.planned.ok ? l.planned.detail.outcome : l.planned.reason })), results: Object.fromEntries(Object.entries(sail.results).map(([k, r]) => [k, r.ok ? "ok" : r.reason])) };
keep("r01-shoal-avoidance", sail.run, shoal.snapshot, shoal.tick, { leastDepthNearHullM: r1(shoal.least), requiredDepthM: r1(shoal.need) });
keep("r03-harbour-approach", sail.run, seen.approach.snapshot, seen.approach.tick, { metresToBerth: r1(seen.approach.metres) });
save("r06-npc-seated", sail.run, "sailboat loaded at A");
save("r04-reserved-landing", sail.run, "unloaded at B");
save("r09-cargo-unloading", sail.run, "unloaded at B");
save("r10-ocean-voyage", sail.run, "open ocean A to B");
save("r11-cross-region", sail.run, "first region crossing", { crossing: seen.crossing });
save("r12-mid-voyage-restore", sail.run, "mid-voyage A to B");
views.harbours = Object.fromEntries(Object.entries(sail.harbours).map(([k, h]) => [k, { up: h.up, forward: h.forward, landing: h.landing, metres: h.metres }]));
// 2. Coastal boat with a hare and 3. river raft on natural7.
const t1 = performance.now();
const boat = await S.boatScenario(sim, { world: "natural7" });
bench.scenarios.boat7 = { ...summary(boat.run, sim), wallS: r1((performance.now() - t1) / 1000), results: Object.fromEntries(Object.entries(boat.results).map(([k, r]) => [k, r.ok ? "ok" : r.reason])) };
save("r07-animal-transport", boat.run, "boat with a hare aboard");
let narrow = null;
const t2 = performance.now();
const raft = await S.raftScenario(sim, {
  world: "natural7",
  watch: (run) => {
    const o = run.vessel()?.order;
    if (o && o.dest === "river berth" && !narrow && o.index >= Math.floor(o.waypoints.length / 2)) narrow = { tick: run.tick(), snapshot: run.s };
  },
});
bench.scenarios.raft7 = { ...summary(raft.run, sim), wallS: r1((performance.now() - t2) / 1000), results: Object.fromEntries(Object.entries(raft.results).map(([k, r]) => [k, r.ok ? "ok" : r.reason])) };
if (narrow) keep("r02-narrow-water", raft.run, narrow.snapshot, narrow.tick, { river: true });
else save("r02-narrow-water", raft.run, "raft at the river berth");

// 4. Boarding (a founder at the landing, the board command issued in the
//    page) and quantity-aware cargo at the limit (boat at C, R128).
const cap = await new S.Run(sim, 128, false, "natural7").start();
const hc = harbours(cap.w, "BOAT", cap.actor("Kin-C1").up, 60, 400, 1)[0];
const res = {};
res.launch = await cap.cmd({ kind: "launch", type: "BOAT", at: hc.up, forward: hc.forward, owner: "community:CONTINENT_C" });
res.provision = await cap.cmd({ kind: "provision", at: hc.landing, owner: "community:CONTINENT_C", items: [{ type: "log", qty: 10 }, { type: "grain", qty: 6 }, { type: "berries", qty: 12 }, { type: "stone", qty: 4 }] });
res.walk = await cap.cmd({ kind: "walk", entity: "Kin-C1", to: hc.landing });
await cap.walks();
cap.frame("ready to board");
keep("r05-npc-boarding", cap, cap.s, cap.tick(), { board: { kind: "board", vessel: "Vessel-1", entity: "Kin-C1" }, look: hc.landing });
res.board = await cap.cmd({ kind: "board", vessel: "Vessel-1", entity: "Kin-C1" });
const store = () => cap.p.regions.flatMap((r) => r.stores ?? [])[0];
for (const [type, qty] of [["log", 10], ["grain", 6], ["berries", 12], ["stone", 4]]) {
  const item = store()?.items.find((x) => x.type === type);
  if (item) res["load " + qty + " " + type] = await cap.cmd({ kind: "load", vessel: "Vessel-1", store: store().id, item: item.id, qty, by: "Kin-C1" });
}
keep("r08-cargo-quantities", cap, cap.s, cap.tick(), { cargo: cap.vessel().cargo.map((c) => ({ type: c.type, qty: c.qty, slot: c.slot, kg: c.kg })), payloadKg: cap.vessel().cargo.reduce((s, c) => s + c.kg, 0), results: Object.fromEntries(Object.entries(res).map(([k, r]) => [k, r.ok ? "ok" : r.reason])) });
bench.capacity7 = Object.fromEntries(Object.entries(res).map(([k, r]) => [k, r.ok ? "ok" : r.reason]));

// 5. The same sailboat scenario on natural6 (M2: the route search runs inside the voyage command).
const sim6 = await engine(readFileSync("public/models/q1.json", "utf8"));
const t3 = performance.now();
const sail6 = await S.sailboatScenario(sim6, { world: "natural6" });
bench.scenarios.sailboat6 = { ...summary(sail6.run, sim6), wallS: r1((performance.now() - t3) / 1000), legs: sail6.legs.map((l) => ({ dest: l.dest, ticks: l.ticks, arrived: l.arrived, berthM: r1(l.distance) })), voyageCommandMs: sail6.run.commandMs.filter((c) => c.kind === "voyage").map((c) => r1(c.ms)) };
bench.scenarios.sailboat7.voyageCommandMs = sail.run.commandMs.filter((c) => c.kind === "voyage").map((c) => r1(c.ms));

// 6. Host tick blocking while a route search runs: a free-running host
//    (50 ms between ticks, no waiting) asks the sailboat at B for the
//    B → C route; inline time slices vs one worker thread.
const unloaded = sail.run.frames.find((f) => f.label === "unloaded at B").snapshot;
for (const kind of ["inline", "workers"]) {
  const planner = kind === "workers" ? new WorkerPlanner({ workers: 1 }) : undefined;
  const host = await engine(readFileSync("public/models/q1.json", "utf8"), { planner });
  const h = new S.Run(host, 128, false, "natural7");
  h.s = unloaded;
  h.p = await host.restore(h.s);
  const hC = sail.harbours.C;
  const mem0 = process.memoryUsage().rss;
  const c = await h.cmd({ kind: "voyage", vessel: "Vessel-1", to: hC.up, dest: "CONTINENT_C", berth: hC.forward });
  const ticks = [];
  const seen0 = host.outcomes.length;
  const start = performance.now();
  let outcome = null;
  let busyTicks = [];
  for (let i = 0; i < 400 && !outcome; i++) {
    const t = performance.now();
    h.s = await host.advance(h.s);
    const dt = performance.now() - t;
    ticks.push(dt);
    if ((host.planner.stats().running || host.planner.stats().queued || kind === "inline") && !outcome) busyTicks.push(dt);
    h.p = await host.restore(h.s);
    outcome = host.outcomes.slice(seen0).find((o) => o.vessel === "Vessel-1") ?? null;
    await new Promise((r) => setTimeout(r, 50));
  }
  const st = host.planner.stats();
  bench.hostTick[kind] = {
    voyageCommandMs: r1(h.commandMs.at(-1).ms),
    request: c.ok ? c.detail : c.reason,
    outcome: outcome && `${outcome.outcome} at tick ${outcome.tick}: ${outcome.detail}`,
    secondsToOutcome: r1((performance.now() - start) / 1000),
    ticks: ticks.length,
    tickMs: { p50: r1(med(ticks)), p95: r1(p95(ticks)), max: r1(Math.max(...ticks)) },
    planner: st,
    rssDeltaMB: r1((process.memoryUsage().rss - mem0) / 1048576),
  };
  await host.planner.close();
}

// 7. Vessel step alone and checkpoint restore/seal on the mid-voyage world.
{
  const mid = snapshots["r12-mid-voyage-restore"];
  const m = new RegionSnapshotManager();
  const times = [];
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    const p = await sim.restore(mid);
    await m.seal(p);
    times.push(performance.now() - t);
  }
  bench.checkpoints.restoreSealMsMedian = r1(med(times));
  const p = await sim.restore(mid);
  const w = worldOf(128, 73, models.natural7);
  const step = [];
  for (let i = 0; i < 200; i++) {
    const t = performance.now();
    stepTransport(p, w);
    step.push(performance.now() - t);
    p.regions.forEach((r) => r.tick++);
  }
  bench.vesselStep = { ticks: 200, p50: r1(med(step)), p95: r1(p95(step)), max: r1(Math.max(...step)), note: "stepTransport only (helm v2, 4 physics substeps, reservations), one underway SAILBOAT" };
  // Hull check cost: the accepted A → B route re-checked with the planner's sweep.
  const o = p.regions.flatMap((r) => r.vessels ?? [])[0].order;
  const vs = p.regions.flatMap((r) => r.vessels ?? [])[0];
  const payload = payloadOf(vs);
  const count = { poses: 0 };
  const t = performance.now();
  const bad = checkRoute(w, vs.type, payload, [o.origin, ...o.waypoints], count);
  const ms = performance.now() - t;
  bench.planning.hullCheck = { route: "A to B (mid-voyage order)", poses: count.poses, ms: r1(ms), usPerPose: r1((ms * 1000) / Math.max(1, count.poses)), ok: !bad, detail: bad ?? null };
}
bench.memory = { rssMB: r1(process.memoryUsage().rss / 1048576), heapMB: r1(process.memoryUsage().heapUsed / 1048576) };
bench.checkpoints.views = views;
writeFileSync(join(out, "..", "m2r-bench.json"), JSON.stringify(bench, null, 1));
writeFileSync(join(out, "index.json"), JSON.stringify(views, null, 1));
console.log(JSON.stringify(bench, null, 1));
