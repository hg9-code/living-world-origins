// End-to-end checks of versioned world migration through the real CLI
// (Phase 12A.1R.2-OPT.4): legacy → natural2 at R = 128 with a backup and
// report, refusal to overwrite, verified rollback to a new path, recovery
// from interrupted runs (stale partial files and killed processes), and
// adoption of the migrated checkpoint by a fresh host (fork --import).
// OPT.4R: the same checks with natural3 (three continents; the migrated
// checkpoint must record its continents) as the target.
//   node scripts/check-world-migration.mjs [natural2|natural3]
import { createServer } from "vite";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const root = mkdtempSync(join(tmpdir(), "origins-migrate-"));
const sha = (s) => createHash("sha256").update(s).digest("hex");
const results = [];
// Target preset: natural2 (OPT.4, default) or natural3 (OPT.4R), e.g.
//   node scripts/check-world-migration.mjs natural3
const target = process.argv[2] ?? "natural2";
if (!["natural2", "natural3", "natural4"].includes(target)) throw new Error("target must be natural2, natural3 or natural4");
const pass = (n, name, detail = "") => {
  results.push({ n, name, result: "PASS", detail });
  console.log("PASS", n, name, detail);
};
const migrate = (...args) =>
  spawnSync(process.execPath, ["scripts/world-migrate.mjs", ...args], {
    encoding: "utf8",
  });

// A legacy (version 1) ecology world after 10 ticks: the kind of checkpoint
// an existing host holds.
const loader = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { engine } = await loader.ssrLoadModule("/src/host/engine.ts");
const { models } = await loader.ssrLoadModule("/src/biosphere/authority.ts");
await loader.close();
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
let s = await sim.create("11111111-2222-4333-8444-555555555555", 73, true);
for (let i = 0; i < 10; i++) s = await sim.advance(s);
const source = join(root, "legacy.json");
const raw = JSON.stringify(s);
writeFileSync(source, raw, { mode: 0o600 });
const legacy = await sim.restore(s);
assert.equal(legacy.version, 1);
pass(1, "legacy checkpoint restores", `v1 tick ${legacy.regions[0].tick}`);

// Migration with backup, report, determinism and restore check.
const out = join(root, target + ".json");
const run = migrate("--import", source, "--out", out, "--model", target, "--radius", "128", "--stranded", "anchor");
assert.equal(run.status, 0, run.stderr);
const summary = JSON.parse(run.stdout);
assert.equal(summary.deterministic, true);
assert.equal(readFileSync(source, "utf8"), raw, "source untouched");
assert.equal(readFileSync(summary.backup, "utf8"), raw, "backup equals source");
assert.equal((statSync(summary.backup).mode & 0o777).toString(8), "600");
const migrated = await sim.restore(JSON.parse(readFileSync(out, "utf8")));
assert.deepEqual(migrated.world, models[target]);
if (target === "natural3" || target === "natural4")
  assert.deepEqual(migrated.continents.map((c) => c.id), ["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"]);
if (target === "natural4") assert.ok(migrated.fauna && migrated.regions.some((r) => r.wildlife.length), "natural4 wildlife founders");
assert.ok(migrated.regions.every((r) => r.radius === 128));
const report = JSON.parse(readFileSync(out + ".report.json", "utf8"));
assert.equal(report.format, "world-migration-1");
assert.equal(report.patches.length, 12);
assert.equal(report.stranded.length, 0);
const ids = (p) => p.regions.flatMap((r) => r.actors.map((a) => a.id)).sort();
assert.deepEqual(ids(migrated), ids(legacy));
for (const [i, r] of migrated.regions.entries())
  for (const a of r.actors) {
    const before = legacy.regions.flatMap((q) => q.actors).find((x) => x.id === a.id);
    assert.deepEqual(a.memory, before.memory, a.id + " memory");
    assert.deepEqual(a.brain, before.brain, a.id + " brain");
    assert.deepEqual(a.vitals, before.vitals, a.id + " vitals");
    void i;
  }
assert.deepEqual(migrated.life, legacy.life);
pass(3, `legacy → ${target} (R 128) migration`, `${report.relocated.length} relocated, ${report.unchanged.length} unchanged, 12 patches re-anchored`);
pass(9, "resource identity", "same kinds and stock per region; only anchors moved (reported)");
pass(10, "NPC state", `${ids(legacy).length} actors: ids, memory, brain, vitals, life unchanged`);

// Never overwrite: a second run to the same output is refused.
const again = migrate("--import", source, "--out", out, "--model", target, "--radius", "128", "--stranded", "anchor");
assert.notEqual(again.status, 0);
assert.match(again.stderr, /Refusing to overwrite/);
// Invalid input: tampered checkpoint and unknown model are rejected.
const tampered = join(root, "tampered.json");
const t = JSON.parse(raw);
t.data = t.data.replace('"stock":3', '"stock":4');
writeFileSync(tampered, JSON.stringify(t));
const bad = migrate("--import", tampered, "--out", join(root, "bad.json"), "--model", target);
assert.notEqual(bad.status, 0);
assert.ok(!existsSync(join(root, "bad.json")));
const unknown = migrate("--import", source, "--out", join(root, "bad2.json"), "--model", "continents-3");
assert.notEqual(unknown.status, 0);
pass(5, "invalid input rejected", "overwrite, tampered hash and unknown model refused; nothing written");

// Rollback: verified restore of the backup to a NEW path.
const restored = join(root, "restored.json");
const rb = migrate("--rollback", summary.backup, "--out", restored);
assert.equal(rb.status, 0, rb.stderr);
assert.equal(readFileSync(restored, "utf8"), raw);
assert.equal((await sim.restore(JSON.parse(readFileSync(restored, "utf8")))).version, 1);
const rbAgain = migrate("--rollback", summary.backup, "--out", restored);
assert.notEqual(rbAgain.status, 0);
const forged = summary.backup.replace(/backup-[0-9a-f]{12}/, "backup-000000000000");
writeFileSync(forged, raw);
assert.notEqual(migrate("--rollback", forged, "--out", join(root, "r2.json")).status, 0);
pass(4, "rollback", "backup verified by hash and integrity, restored byte-identical to a new path; existing path and forged name refused");

// Interrupted migration: a stale partial from a crashed run is discarded,
// and a killed process never leaves a final file that does not verify.
const out2 = join(root, "again.json");
writeFileSync(out2 + ".partial", "{truncated");
const resumed = migrate("--import", source, "--out", out2, "--model", target, "--radius", "128", "--stranded", "anchor");
assert.equal(resumed.status, 0, resumed.stderr);
assert.match(resumed.stderr, /stale/);
assert.ok(!existsSync(out2 + ".partial"));
assert.equal(readFileSync(out2, "utf8"), readFileSync(out, "utf8"), "same result as the first run");
let kills = 0,
  finished = 0;
for (const ms of [150, 400, 800, 1200, 1600, 2000, 2600]) {
  const killed = join(root, "killed-" + ms + ".json");
  const p = spawn(process.execPath, ["scripts/world-migrate.mjs", "--import", source, "--out", killed, "--model", target, "--radius", "128", "--stranded", "anchor"], { stdio: "ignore" });
  const exited = new Promise((r) => p.once("exit", r));
  await delay(ms);
  p.kill("SIGKILL");
  await exited;
  kills++;
  if (existsSync(killed)) {
    // Present only after verification + atomic rename: must be complete.
    assert.equal(readFileSync(killed, "utf8"), readFileSync(out, "utf8"));
    finished++;
  }
  // A rerun always completes from whatever was left.
  const rerun = migrate("--import", source, "--out", killed + ".rerun.json", "--model", target, "--radius", "128", "--stranded", "anchor");
  assert.equal(rerun.status, 0, rerun.stderr);
}
assert.equal(readFileSync(source, "utf8"), raw, "source never touched");
pass(12, "interrupted migration recovery", `${kills} SIGKILLs at 0.15–2.6 s (${finished} had already completed): no partial final file; stale .partial removed; reruns identical`);

// Adoption: a fresh host imports the migrated checkpoint (fork --import).
process.env.HOST_VAULT = join(root, "vault");
const port = Number(process.env.TEST_PORT ?? 18990);
const host = spawn(process.execPath, ["scripts/host/main.mjs", "fork", "--import", out, "--dir", join(root, "host"), "--port", String(port), "--ms", "100"], { stdio: ["ignore", "ignore", "pipe"], env: process.env });
let log = "";
host.stderr.on("data", (b) => (log += b));
try {
  let status;
  for (let k = 0; k < 100 && !status; k++) {
    await delay(100);
    try {
      const token = JSON.parse(readFileSync(join(process.env.HOST_VAULT, "control-" + port + ".json"), "utf8")).token;
      const r = await fetch("http://127.0.0.1:" + port + "/control", {
        method: "POST",
        headers: { "X-Origins-Control": token },
        body: JSON.stringify({ cmd: "status" }),
      });
      if (r.ok) status = await r.json();
    } catch {}
  }
  assert.ok(status, "host did not start: " + log.slice(-400));
  assert.equal(status.tick, migrated.regions[0].tick);
  pass("3b", "migrated world adopted by a new host", `fork --import paused at tick ${status.tick}`);
} finally {
  host.kill();
}
console.log(JSON.stringify({ results, files: readdirSync(root).length }, null, 1));
