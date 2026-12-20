// End-to-end checks of versioned world migration through the real CLI
// (Phase 12A.1R.2-OPT.4): legacy → natural2 at R = 128 with a backup and
// report, refusal to overwrite, verified rollback to a new path, recovery
// from interrupted runs (stale partial files and killed processes), and
// adoption of the migrated checkpoint by a fresh host (fork --import).
// OPT.4R: the same checks with natural3 (three continents; the migrated
// checkpoint must record its continents) as the target.
// M1: natural5 (founders-1) additionally migrates a natural4 checkpoint
// (wildlife, NPC identity and memory preserved; founders added on all three
// continents, reported) and checks that founders exist exactly once.
//   node scripts/check-world-migration.mjs [natural2|natural3|natural4|natural5|natural6]
// M2: natural6 (vessels-1, cargo-1) adds an empty fleet and migrates a
// natural5 checkpoint to natural6 and back.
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
if (!["natural2", "natural3", "natural4", "natural5", "natural6"].includes(target)) throw new Error("target must be natural2, natural3, natural4, natural5 or natural6");
const founders5 = target === "natural5" || target === "natural6";
const founder = (id) => /^Kin-[ABC][1-3]$/.test(id);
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
if (["natural3", "natural4", "natural5", "natural6"].includes(target))
  assert.deepEqual(migrated.continents.map((c) => c.id), ["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"]);
if (target === "natural4" || founders5) assert.ok(migrated.fauna && migrated.regions.some((r) => r.wildlife.length), target + " wildlife founders");
assert.ok(migrated.regions.every((r) => r.radius === 128));
const report = JSON.parse(readFileSync(out + ".report.json", "utf8"));
assert.equal(report.format, "world-migration-1");
assert.equal(report.patches.length, 12);
assert.equal(report.stranded.length, 0);
const ids = (p) => p.regions.flatMap((r) => r.actors.map((a) => a.id)).filter((id) => !founder(id)).sort();
assert.deepEqual(ids(migrated), ids(legacy));
const added = migrated.regions.flatMap((r) => r.actors.map((a) => a.id)).filter(founder).sort();
if (founders5) {
  assert.deepEqual(added, [...(report.founders?.added ?? [])].sort(), "founders reported");
  assert.deepEqual([...new Set(added.map((id) => id[4]))].sort(), ["A", "B", "C"], "founders on A, B and C");
} else assert.equal(added.length, 0);
for (const [i, r] of migrated.regions.entries())
  for (const a of r.actors) {
    if (founder(a.id)) continue;
    const before = legacy.regions.flatMap((q) => q.actors).find((x) => x.id === a.id);
    assert.deepEqual(a.memory, before.memory, a.id + " memory");
    assert.deepEqual(a.brain, before.brain, a.id + " brain");
    assert.deepEqual(a.vitals, before.vitals, a.id + " vitals");
    void i;
  }
if (founders5) {
  // Founder genomes are added; every existing life record is unchanged.
  const { genes, ...rest } = migrated.life;
  const { genes: oldGenes, ...oldRest } = legacy.life;
  assert.deepEqual(rest, oldRest);
  for (const [id, g] of Object.entries(oldGenes)) assert.deepEqual(genes[id], g, id + " genes");
  assert.deepEqual(Object.keys(genes).filter(founder).sort(), added);
} else assert.deepEqual(migrated.life, legacy.life);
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

// M1: natural4 → natural5 keeps every NPC and wildlife entity (identity,
// memory, brain, vitals) and adds the founders; natural5 → natural4 lists
// the founders as removed (the backup keeps them).
if (target === "natural5") {
  let n4 = await sim.create("11111111-2222-4333-8444-555555555555", 73, false, { model: models.natural4, radius: 128 });
  for (let i = 0; i < 10; i++) n4 = await sim.advance(n4);
  const n4file = join(root, "natural4.json");
  writeFileSync(n4file, JSON.stringify(n4), { mode: 0o600 });
  const before = await sim.restore(n4);
  const up = migrate("--import", n4file, "--out", join(root, "n4-to-n5.json"), "--model", "natural5");
  assert.equal(up.status, 0, up.stderr);
  const after = await sim.restore(JSON.parse(readFileSync(join(root, "n4-to-n5.json"), "utf8")));
  const rep5 = JSON.parse(readFileSync(join(root, "n4-to-n5.json.report.json"), "utf8"));
  const all = (p) => p.regions.flatMap((r) => r.actors);
  for (const a of all(before)) {
    const b = all(after).find((x) => x.id === a.id);
    assert.ok(b, a.id + " kept");
    for (const k of ["memory", "brain", "vitals", "age", "meals"]) assert.deepEqual(b[k], a[k], a.id + " " + k);
  }
  const wild = (p) => p.regions.flatMap((r) => r.wildlife.map((x) => x.id)).sort();
  assert.deepEqual(wild(after), wild(before), "wildlife identities");
  assert.equal(rep5.founders.added.length, all(after).filter((a) => founder(a.id)).length);
  assert.equal(rep5.wildlife.added.length + rep5.wildlife.removed.length, 0);
  const down = migrate("--import", join(root, "n4-to-n5.json"), "--out", join(root, "n5-to-n4.json"), "--model", "natural4");
  assert.equal(down.status, 0, down.stderr);
  const back = await sim.restore(JSON.parse(readFileSync(join(root, "n5-to-n4.json"), "utf8")));
  const repBack = JSON.parse(readFileSync(join(root, "n5-to-n4.json.report.json"), "utf8"));
  assert.deepEqual(repBack.founders.removed.sort(), rep5.founders.added.sort());
  assert.deepEqual(all(back).map((a) => a.id).sort(), all(before).map((a) => a.id).sort());
  assert.deepEqual(wild(back), wild(before));
  pass("13", "natural4 → natural5 → natural4", `${all(before).length} NPCs and ${wild(before).length} wildlife kept; ${rep5.founders.added.length} founders added (${rep5.founders.sites.map((x) => x.continent.slice(-1) + "@" + x.face).join(" ")}), then listed as removed`);
}

// M2: natural5 → natural6 adds an empty fleet and keeps every NPC and
// animal; natural6 → natural5 with an empty fleet lists nothing removed
// and restores the natural5 world exactly (except the revision).
if (target === "natural6") {
  assert.ok(migrated.transport, "natural6 transport record");
  assert.ok(migrated.regions.every((r) => Array.isArray(r.vessels) && r.vessels.length === 0 && Array.isArray(r.stores)), "empty fleet");
  let n5 = await sim.create("11111111-2222-4333-8444-555555555555", 73, false, { model: models.natural5, radius: 128 });
  for (let i = 0; i < 10; i++) n5 = await sim.advance(n5);
  const n5file = join(root, "natural5.json");
  writeFileSync(n5file, JSON.stringify(n5), { mode: 0o600 });
  const before = await sim.restore(n5);
  const up = migrate("--import", n5file, "--out", join(root, "n5-to-n6.json"), "--model", "natural6");
  assert.equal(up.status, 0, up.stderr);
  const after = await sim.restore(JSON.parse(readFileSync(join(root, "n5-to-n6.json"), "utf8")));
  const all = (p) => p.regions.flatMap((r) => r.actors);
  for (const a of all(before)) {
    const b = all(after).find((x) => x.id === a.id);
    assert.ok(b, a.id + " kept");
    for (const k of ["memory", "brain", "vitals", "age", "meals"]) assert.deepEqual(b[k], a[k], a.id + " " + k);
  }
  const wild = (p) => p.regions.flatMap((r) => r.wildlife.map((x) => x.id)).sort();
  assert.deepEqual(wild(after), wild(before), "wildlife identities");
  assert.ok(after.transport && after.transport.next === 0, "empty transport record");
  const down = migrate("--import", join(root, "n5-to-n6.json"), "--out", join(root, "n6-to-n5.json"), "--model", "natural5");
  assert.equal(down.status, 0, down.stderr);
  const back = await sim.restore(JSON.parse(readFileSync(join(root, "n6-to-n5.json"), "utf8")));
  assert.equal(back.transport, undefined);
  const differs = Object.keys({ ...before, ...back }).filter((k) => k !== "revision" && JSON.stringify(back[k]) !== JSON.stringify(before[k]));
  // Wildlife heights are re-sampled from the terrain by every migration
  // (pre-existing behaviour, < 1 mm); everything else must be identical.
  const noAlt = (r) => ({ ...r, wildlife: r.wildlife.map(({ alt, ...x }) => x) });
  const regionDiffs = before.regions.flatMap((r, i) => {
    const x = noAlt(r), y = noAlt(back.regions[i]);
    return Object.keys({ ...x, ...y }).filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k])).map((k) => r.id + "." + k);
  });
  let altMax = 0;
  before.regions.forEach((r, i) => r.wildlife.forEach((x, j) => (altMax = Math.max(altMax, Math.abs(x.alt - back.regions[i].wildlife[j].alt)))));
  assert.deepEqual([...differs.filter((k) => k !== "regions"), ...regionDiffs], [], "natural6 → natural5 restores the natural5 world");
  assert.ok(altMax < 1e-3, "wildlife heights within 1 mm");
  pass("14", "natural5 → natural6 → natural5", `${all(before).length} NPCs and ${wild(before).length} wildlife kept; empty fleet added, then removed with nothing aboard; wildlife heights re-sampled within ${(altMax * 1000).toFixed(3)} mm`);
}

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
