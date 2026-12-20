// M2 host check: a Dedicated Host adopts a natural6 checkpoint taken in the
// middle of an intercontinental voyage (fork --import), keeps sailing, is
// killed (SIGKILL) and recovers from its world store, and the voyage goes on
// with the same vessel, crew and cargo (no duplicate, no teleport).
//   node scripts/check-m2-host.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";

const loader = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await loader.ssrLoadModule("/src/host/engine.ts");
const { sailboatScenario } = await loader.ssrLoadModule("/src/transport/scenarios.ts");
const { vesselProfile, vesselCatalog } = await loader.ssrLoadModule("/src/transport/catalog.ts");
const { worldOf, models } = await loader.ssrLoadModule("/src/biosphere/authority.ts");
await loader.close();

const root = mkdtempSync(join(tmpdir(), "origins-m2-host-"));
process.env.HOST_VAULT = join(root, "vault");
const port = Number(process.env.TEST_PORT ?? 18994);
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const pass = (name, detail = "") => console.log("PASS", name, detail);

// 1. A mid-voyage checkpoint: 60 ticks after leaving A for B.
let mid;
try {
  await sailboatScenario(sim, {
    midVoyage: async (run) => {
      mid = run.s;
      throw new Error("captured");
    },
  });
} catch (e) {
  if (e.message !== "captured") throw e;
}
assert.ok(mid, "mid-voyage checkpoint");
const p0 = await sim.restore(mid);
const vessel = (p) => p.regions.flatMap((r) => r.vessels ?? []);
assert.equal(vessel(p0).length, 1);
const v0 = vessel(p0)[0];
assert.ok(v0.order, "voyage under way");
const file = join(root, "voyage.json");
writeFileSync(file, JSON.stringify(mid), { mode: 0o600 });
pass("mid-voyage checkpoint", `tick ${p0.regions[0].tick}, ${v0.type} ${v0.id} order to ${v0.order.dest}, ${v0.passengers.length} aboard, ${v0.cargo.length} cargo entries, ${JSON.stringify(mid).length} bytes`);

const control = async (cmd) => {
  const token = JSON.parse(readFileSync(join(process.env.HOST_VAULT, "control-" + port + ".json"), "utf8")).token;
  const r = await fetch("http://127.0.0.1:" + port + "/control", { method: "POST", headers: { "X-Origins-Control": token }, body: JSON.stringify({ cmd }) });
  assert.ok(r.ok, cmd + " " + r.status);
  return r.json();
};
const waitStatus = async (host, log, ok = () => true) => {
  for (let k = 0; k < 300; k++) {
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

// 2. Adopt it on a fresh host and sail on.
const a = launch("fork", "--import", file);
let saved;
try {
  const s0 = await waitStatus(a.host, a.log);
  assert.equal(s0.tick, p0.regions[0].tick);
  await control("resume");
  const s1 = await waitStatus(a.host, a.log, (s) => s.tick >= p0.regions[0].tick + 40);
  await control("save");
  saved = await sim.restore(JSON.parse(readFileSync(join(root, "host", "transfer.json"), "utf8")).snapshot ?? JSON.parse(readFileSync(join(root, "host", "transfer.json"), "utf8")));
  pass("fork --import of a mid-voyage world", `host ticked ${s0.tick} → ${s1.tick}`);
} finally {
  a.host.kill("SIGKILL");
}
await delay(300);

// 3. Crash recovery: restart from the store and continue.
const b = launch("start");
let after;
try {
  const s2 = await waitStatus(b.host, b.log);
  await control("resume");
  const s3 = await waitStatus(b.host, b.log, (s) => s.tick >= s2.tick + 30);
  await control("save");
  const raw = JSON.parse(readFileSync(join(root, "host", "transfer.json"), "utf8"));
  after = await sim.restore(raw.snapshot ?? raw);
  pass("SIGKILL and recovery", `restarted at tick ${s2.tick}, continued to ${s3.tick}`);
  await control("stop");
} finally {
  b.host.kill("SIGKILL");
}

// 4. Same vessel, crew and cargo; it moved on, never faster than it can.
const w = worldOf(128, 73, models.natural6);
for (const [label, p] of [
  ["saved", saved],
  ["after recovery", after],
]) {
  const vs = vessel(p);
  assert.equal(vs.length, 1, label + ": one vessel");
  const v = vs[0];
  assert.equal(v.id, v0.id);
  assert.deepEqual(v.passengers, v0.passengers, label + ": crew");
  assert.deepEqual(v.cargo, v0.cargo, label + ": cargo");
  const ticks = p.regions[0].tick - p0.regions[0].tick;
  const prof = vesselProfile(v.type);
  assert.ok(w.distance(v0.up, v.up) <= ticks * (prof.maxSpeed + prof.maxCurrent) * vesselCatalog.dt + 1e-3, label + ": no teleport");
  assert.ok(v.odometer > v0.odometer, label + ": sailed on");
}
const v1 = vessel(after)[0];
pass("voyage continues across host restart", `odometer ${v0.odometer.toFixed(1)} → ${v1.odometer.toFixed(1)} m, status ${v1.status}, ${after.transport.stats.crossings} region crossings, ${after.transport.stats.arrivals} arrivals`);
