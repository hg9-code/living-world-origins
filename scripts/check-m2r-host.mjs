// M2R host check (natural7, vessels-2): the Dedicated Host's worker-thread
// voyage planner and its recovery.
//  1. Worker pool: a route planned on a worker thread equals the inline
//     route; a crashing worker is replaced and its job retried once, then
//     failed; a hung search times out (the thread is terminated); cancelled
//     work is dropped.
//  2. A host adopts (fork --import) a world whose sailboat has a pending
//     B → C planning request. The fork bumps every authority epoch, so the
//     old request is stale: it is rejected and planned again, never
//     accepted as is. The host is SIGKILLed while that search runs on its
//     worker, restarts from its world store, re-submits the pending request
//     and accepts the same route; the vessel then sails with the same crew
//     and cargo (no duplicate, no teleport).
//   node scripts/check-m2r-host.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";
import { WorkerPlanner } from "./host/planner-pool.mjs";
import { ensurePlannerBundle } from "./host/bundle-planner.mjs";
await ensurePlannerBundle({ log: (m) => console.log(m) });

const loader = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await loader.ssrLoadModule("/src/host/engine.ts");
const { sailboatScenario } = await loader.ssrLoadModule("/src/transport/scenarios.ts");
const { vesselProfile, vesselCatalog } = await loader.ssrLoadModule("/src/transport/catalog.ts");
const { planVoyage } = await loader.ssrLoadModule("/src/transport/plan.ts");
const { harbours } = await loader.ssrLoadModule("/src/transport/harbours.ts");
const { worldOf, models } = await loader.ssrLoadModule("/src/biosphere/authority.ts");
await loader.close();

const digest = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const pass = (name, detail = "") => console.log("PASS", name, detail);
const root = mkdtempSync(join(tmpdir(), "origins-m2r-host-"));
process.env.HOST_VAULT = join(root, "vault");
const port = Number(process.env.TEST_PORT ?? 18995);
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const w = worldOf(128, 73, models.natural7);

// 0. A natural7 world: the sailboat arrived at B; ask for B → C (pending).
let atB;
try {
  await sailboatScenario(sim, {
    world: "natural7",
    onArrive: async (run, dest) => {
      if (dest !== "CONTINENT_B") return;
      atB = run;
      throw new Error("captured");
    },
  });
} catch (e) {
  if (e.message !== "captured") throw e;
}
assert.ok(atB, "sailboat at B");
const C = atB.p.regions.flatMap((r) => r.actors).find((a) => a.id === "Kin-C1");
const dest = harbours(atB.w, "SAILBOAT", C.up, 120, 400, 1)[0];
const asked = await atB.cmd({ kind: "voyage", vessel: "Vessel-1", to: dest.up, dest: "CONTINENT_C", berth: dest.forward });
assert.ok(asked.ok, "voyage request");
const pending = atB.s;
const p0 = await sim.restore(pending);
const req = p0.transport.plans[0];
assert.equal(req.vessel, "Vessel-1");
const v0 = p0.regions.flatMap((r) => r.vessels ?? [])[0];
pass("pending plan checkpoint", `tick ${p0.regions[0].tick}, ${req.id} due ${req.due}, ${JSON.stringify(pending).length} bytes`);

// 1. Worker pool.
const inline = planVoyage(w, req);
assert.ok(inline.ok, "inline route");
{
  const pool = new WorkerPlanner({ workers: 1 });
  pool.submit(req);
  await pool.settle([req.id]);
  const r = pool.result(req.id);
  assert.ok(r.ok);
  assert.equal(digest(r.waypoints), digest(inline.waypoints), "worker route = inline route");
  const st = pool.stats();
  pass("worker route equals inline route", `${Math.round(r.metres)} m, ${r.expanded} nodes, search ${Math.round(st.searchMs[0])} ms, worker CPU ${Math.round(st.cpuMs[0])} ms, queue ${st.queueMs[0]} ms`);
  // Cancel while running.
  const again = { ...req, id: "Plan-900" };
  pool.submit(again);
  await delay(300);
  pool.forget(again.id);
  await delay(6000);
  assert.equal(pool.result(again.id), undefined);
  assert.equal(pool.stats().cancelled, 1);
  pass("cancelled work is dropped");
  await pool.close();
}
{
  const pool = new WorkerPlanner({ workers: 1, fault: "crash" });
  pool.submit(req);
  await pool.settle([req.id]);
  const r = pool.result(req.id);
  assert.equal(r.ok, false);
  assert.equal(r.reason, "planner worker failed");
  assert.equal(pool.stats().crashes, 2);
  pass("crashing worker: replaced, retried once, then failed", JSON.stringify({ crashes: pool.stats().crashes }));
  await pool.close();
}
{
  const pool = new WorkerPlanner({ workers: 1, fault: "hang", timeoutMs: 3000 });
  const t = performance.now();
  pool.submit(req);
  await pool.settle([req.id]);
  const r = pool.result(req.id);
  assert.equal(r.reason, "planning timeout");
  assert.equal(pool.stats().timeouts, 1);
  pass("hung search: thread terminated, request failed", `after ${Math.round(performance.now() - t)} ms`);
  await pool.close();
}

// 2. The Dedicated Host.
const file = join(root, "pending.json");
writeFileSync(file, JSON.stringify(pending), { mode: 0o600 });
const control = async (cmd) => {
  const token = JSON.parse(readFileSync(join(process.env.HOST_VAULT, "control-" + port + ".json"), "utf8")).token;
  const r = await fetch("http://127.0.0.1:" + port + "/control", { method: "POST", headers: { "X-Origins-Control": token }, body: JSON.stringify({ cmd }) });
  assert.ok(r.ok, cmd + " " + r.status);
  return r.json();
};
const waitStatus = async (log, ok = () => true, tries = 600) => {
  for (let k = 0; k < tries; k++) {
    await delay(100);
    try {
      const s = await control("status");
      if (ok(s)) return s;
    } catch {}
  }
  throw new Error("host status timeout: " + log().slice(-400));
};
const launch = (...args) => {
  const host = spawn(process.execPath, ["scripts/host/main.mjs", ...args, "--dir", join(root, "host"), "--port", String(port), "--ms", "50"], { stdio: ["ignore", "ignore", "pipe"], env: process.env });
  let log = "";
  host.stderr.on("data", (b) => (log += b));
  return { host, log: () => log };
};
const saved = async () => {
  await control("save");
  const raw = JSON.parse(readFileSync(join(root, "host", "transfer.json"), "utf8"));
  return sim.restore(raw.snapshot ?? raw);
};

const a = launch("fork", "--import", file);
let forked;
try {
  const s0 = await waitStatus(a.log);
  assert.equal(s0.tick, p0.regions[0].tick);
  await control("resume");
  // Once the old request's result arrives (past its due tick) it is found
  // stale and planned again: kill the host while that second search runs.
  for (let k = 0; k < 60; k++) {
    await delay(500);
    forked = await saved();
    if (forked.transport.log.some((e) => e.kind === "plan-stale" && e.entity === req.id)) break;
  }
} finally {
  a.host.kill("SIGKILL");
}
const t = forked.transport;
const stale = t.log.find((e) => e.kind === "plan-stale" && e.entity === req.id);
assert.ok(stale, "the fork's epoch bump made the old request stale");
assert.match(stale.detail, /authority epoch changed: replanning/);
assert.equal(t.plans.length, 1, "one pending request");
const second = t.plans[0];
assert.notEqual(second.id, req.id);
assert.equal(second.attempt, 1);
assert.equal(forked.regions.flatMap((r) => r.vessels ?? [])[0].order, null, "no order from a stale route");
pass("fork --import: stale request rejected, replanned", `${req.id} → ${second.id} at epoch ${second.epoch}; killed mid-search (SIGKILL)`);
await delay(300);

// 3. Restart from the store: the pending request is re-submitted to a new
//    worker and accepted; the voyage goes on.
const b = launch("start");
let after;
let last = second;
let accepted;
try {
  const s2 = await waitStatus(b.log);
  await control("resume");
  // A restart is a new authority epoch too: the request is stale once more
  // and planned again (attempt 2), then accepted. Poll the saved world.
  for (let k = 0; k < 180 && !accepted; k++) {
    await delay(500);
    after = await saved();
    if (after.transport.plans[0]) last = after.transport.plans[0];
    accepted = after.transport.log.find((e) => e.kind === "plan-accepted" && e.entity === last.id);
  }
  await waitStatus(b.log, (s) => s.tick >= after.regions[0].tick + 60, 1200);
  after = await saved();
  await control("stop");
} finally {
  b.host.kill("SIGKILL");
}
assert.ok(accepted, "the pending request was planned again and accepted after restart");
const trail = after.transport.log.filter((e) => e.kind.startsWith("plan-")).map((e) => `${e.tick} ${e.entity} ${e.kind.slice(5)}`);
const v = after.regions.flatMap((r) => r.vessels ?? []);
assert.equal(v.length, 1, "one vessel");
assert.equal(v[0].id, v0.id);
assert.deepEqual(v[0].passengers, v0.passengers, "crew");
assert.deepEqual(v[0].cargo, v0.cargo, "cargo");
const expected = planVoyage(w, last);
assert.ok(expected.ok);
const prof = vesselProfile(v[0].type);
const ticks = after.regions[0].tick - p0.regions[0].tick;
assert.ok(w.distance(v0.up, v[0].up) <= ticks * (prof.maxSpeed + prof.maxCurrent) * vesselCatalog.dt + 1e-3, "no teleport");
assert.ok(v[0].odometer > v0.odometer, "sailed on");
if (v[0].order) assert.equal(digest(v[0].order.waypoints), digest(expected.waypoints.slice(1)), "the accepted route is the deterministic route for the request");
pass("SIGKILL mid-search and recovery", `[${trail.join("; ")}] ${last.id} accepted (${accepted.detail}) at tick ${accepted.tick}; odometer ${v0.odometer.toFixed(1)} → ${v[0].odometer.toFixed(1)} m; status ${v[0].status}; held ${after.transport.log.filter((e) => e.kind === "held").length}`);
await sim.planner.close();
