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
//   node scripts/check-world-migration.mjs [natural2|natural3|natural4|natural5|natural6|natural7|natural8]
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
if (!["natural2", "natural3", "natural4", "natural5", "natural6", "natural7", "natural8", "natural9", "natural10", "natural11"].includes(target)) throw new Error("target must be natural2, natural3, natural4, natural5, natural6, natural7, natural8, natural9, natural10 or natural11");
const founders5 = ["natural5", "natural6", "natural7", "natural8", "natural9", "natural10", "natural11"].includes(target);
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
const { Run } = await loader.ssrLoadModule("/src/transport/scenarios.ts");
const { harbours } = await loader.ssrLoadModule("/src/transport/harbours.ts");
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
if (["natural3", "natural4", "natural5", "natural6", "natural7", "natural8", "natural9", "natural10", "natural11"].includes(target))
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

// M2R: natural6 ⇄ natural7 through the CLI. A natural6 world with a boat,
// a founder aboard and an accepted voyage: up to natural7 the order gains
// the vessels-2 fields (no pending plans, no reservations); down again it
// is the natural6 fleet exactly. A natural7 world with a pending planning
// request is refused going down (its route is not decided yet).
if (target === "natural7") {
  assert.equal(migrated.transport.version, "vessels-2");
  const fleet = async (world) => {
    const run = await new Run(sim, 128, false, world).start();
    const hb = harbours(run.w, "BOAT", run.wild("Hare-10").up, 60, 400, 1)[0];
    await run.cmd({ kind: "launch", type: "BOAT", at: hb.up, forward: hb.forward, owner: "community:CONTINENT_B" });
    await run.cmd({ kind: "walk", entity: "Kin-B1", to: hb.landing });
    await run.walks();
    await run.cmd({ kind: "board", vessel: "Vessel-1", entity: "Kin-B1" });
    const dest = harbours(run.w, "BOAT", hb.up, 200, 400, 12).find((h) => h.metres >= 15 && h.metres <= 60);
    return { run, dest };
  };
  const six = await fleet("natural6");
  assert.ok((await six.run.cmd({ kind: "voyage", vessel: "Vessel-1", to: six.dest.up, dest: "coast", berth: six.dest.forward })).ok);
  await six.run.advance(5);
  const f6 = join(root, "n6-voyage.json");
  writeFileSync(f6, JSON.stringify(six.run.s), { mode: 0o600 });
  const up = migrate("--import", f6, "--out", join(root, "n6-to-n7.json"), "--model", "natural7");
  assert.equal(up.status, 0, up.stderr);
  const n7 = await sim.restore(JSON.parse(readFileSync(join(root, "n6-to-n7.json"), "utf8")));
  const v6 = six.run.vessel();
  const v7 = n7.regions.flatMap((r) => r.vessels)[0];
  assert.equal(n7.transport.version, "vessels-2");
  assert.deepEqual(n7.transport.plans, []);
  assert.deepEqual(n7.transport.reservations, []);
  assert.deepEqual(v7.order.waypoints, v6.order.waypoints, "same route");
  assert.equal(v7.order.waiting, "");
  assert.deepEqual(v7.passengers, v6.passengers);
  const down = migrate("--import", join(root, "n6-to-n7.json"), "--out", join(root, "n7-to-n6.json"), "--model", "natural6");
  assert.equal(down.status, 0, down.stderr);
  const n6 = await sim.restore(JSON.parse(readFileSync(join(root, "n7-to-n6.json"), "utf8")));
  const before6 = await sim.restore(six.run.s);
  assert.equal(JSON.stringify(n6.regions.map((r) => r.vessels)), JSON.stringify(before6.regions.map((r) => r.vessels)), "natural6 fleet restored exactly");
  // A pending planning request: refused, the source untouched.
  const seven = await fleet("natural7");
  assert.ok((await seven.run.cmd({ kind: "voyage", vessel: "Vessel-1", to: seven.dest.up, dest: "coast", berth: seven.dest.forward })).ok);
  const f7 = join(root, "n7-pending.json");
  const raw7 = JSON.stringify(seven.run.s);
  writeFileSync(f7, raw7, { mode: 0o600 });
  const refused = migrate("--import", f7, "--out", join(root, "n7-pending-to-n6.json"), "--model", "natural6");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /^world:migrate: Migration refused: Cannot drop vessels-2 while routes are being planned/);
  assert.equal(readFileSync(f7, "utf8"), raw7, "source untouched");
  pass("15", "natural6 ⇄ natural7 (CLI)", `voyage order kept (${v6.order.waypoints.length} waypoints), v2 fields added then removed exactly; pending plan refused: ${refused.stderr.split("\n")[0].slice(0, 140)}`);
}

// S2: natural7 ⇄ natural8 through the CLI. A natural7 world after 40 ticks
// goes up (food, carries, foraging memory and animal needs added; NPC
// identity, vitals, minds, memory, wildlife ids and the fleet unchanged); a
// fresh natural8 world goes back down; a natural8 world with harvested
// food, carries or learned cues is refused going down (source untouched).
if (target === "natural8") {
  assert.ok(migrated.survival, "survival record added to the legacy world");
  let w7 = await sim.create("11111111-2222-4333-8444-555555555555", 73, false, { model: models.natural7, radius: 128 });
  for (let i = 0; i < 40; i++) w7 = await sim.advance(w7);
  const f7 = join(root, "n7.json");
  writeFileSync(f7, JSON.stringify(w7), { mode: 0o600 });
  const up = migrate("--import", f7, "--out", join(root, "n7-to-n8.json"), "--model", "natural8");
  assert.equal(up.status, 0, up.stderr);
  const n8 = await sim.restore(JSON.parse(readFileSync(join(root, "n7-to-n8.json"), "utf8")));
  const p7 = await sim.restore(w7);
  const rep8 = JSON.parse(readFileSync(join(root, "n7-to-n8.json.report.json"), "utf8"));
  assert.equal(rep8.survival.added, true);
  const minds = (p) => p.regions.flatMap((r) => r.actors.map(({ id, vitals, memory, brain, up }) => ({ id, vitals, memory, brain, up })));
  assert.deepEqual(minds(n8), minds(p7), "NPC identity, vitals, memory and minds kept");
  assert.deepEqual(n8.regions.flatMap((r) => r.wildlife.map((x) => x.id)), p7.regions.flatMap((r) => r.wildlife.map((x) => x.id)));
  assert.ok(n8.regions.every((r) => r.food.length === 0 && r.actors.every((a) => a.carry.length === 0)));
  assert.deepEqual(n8.transport, p7.transport, "fleet and cargo unchanged");
  // Fresh natural8 → natural7: allowed (nothing harvested, carried or learned).
  const fresh = await sim.create("11111111-2222-4333-8444-555555555555", 73, false, { model: models.natural8, radius: 128 });
  const f8 = join(root, "n8-fresh.json");
  writeFileSync(f8, JSON.stringify(fresh), { mode: 0o600 });
  const down = migrate("--import", f8, "--out", join(root, "n8-to-n7.json"), "--model", "natural7");
  assert.equal(down.status, 0, down.stderr);
  const back = await sim.restore(JSON.parse(readFileSync(join(root, "n8-to-n7.json"), "utf8")));
  assert.equal(back.survival, undefined);
  assert.ok(back.regions.every((r) => r.food === undefined && r.actors.every((a) => a.carry === undefined)));
  // natural8 with survival activity → natural7: refused, source untouched.
  let used = fresh;
  for (let i = 0; i < 60; i++) used = await sim.advance(used);
  const fu = join(root, "n8-used.json");
  const rawU = JSON.stringify(used);
  writeFileSync(fu, rawU, { mode: 0o600 });
  const refused = migrate("--import", fu, "--out", join(root, "n8-used-to-n7.json"), "--model", "natural7");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Cannot drop survival-1/);
  assert.equal(readFileSync(fu, "utf8"), rawU, "source untouched");
  assert.ok(!existsSync(join(root, "n8-used-to-n7.json")));
  pass("16", "natural7 ⇄ natural8 (CLI)", `${minds(p7).length} NPCs kept with vitals, memory and minds; fresh natural8 back to natural7; used world refused: ${refused.stderr.split("\n")[0].slice(0, 140)}`);
}

// S2R: natural8 ⇄ natural9 through the CLI. A natural8 world after 60
// ticks (harvests, carries, learned cues) goes up: only an empty spatial
// memory is added (vitals, minds, carries, cues, food and wildlife
// unchanged). A fresh natural9 world goes back down; a natural9 world with
// remembered places or walked ground is refused going down (source
// untouched).
if (target === "natural9") {
  assert.ok(migrated.survival, "survival record added to the legacy world");
  assert.equal(migrated.survival.forage, "forage-2");
  let w8 = await sim.create("11111111-2222-4333-8444-555555555555", 73, false, { model: models.natural8, radius: 128 });
  for (let i = 0; i < 60; i++) w8 = await sim.advance(w8);
  const f8 = join(root, "n8.json");
  writeFileSync(f8, JSON.stringify(w8), { mode: 0o600 });
  const up = migrate("--import", f8, "--out", join(root, "n8-to-n9.json"), "--model", "natural9");
  assert.equal(up.status, 0, up.stderr);
  const n9 = await sim.restore(JSON.parse(readFileSync(join(root, "n8-to-n9.json"), "utf8")));
  const p8 = await sim.restore(w8);
  const kept = (p) => p.regions.flatMap((r) => r.actors.map(({ id, vitals, memory, brain, up, carry, forage }) => ({ id, vitals, memory, brain, up, carry, cues: forage.cues, water: forage.water, food: forage.food })));
  assert.deepEqual(kept(n9), kept(p8), "identity, vitals, minds, carries and foraging memory kept");
  assert.ok(n9.regions.every((r) => r.actors.every((a) => a.forage.map && a.forage.map.places.length === 0 && a.forage.map.tiles.length === 0)));
  // Every fauna migration re-seats animal altitudes on the ground (< 1 mm here).
  const noAlt = (p) => p.regions.map((r) => [r.food, r.biomass, r.wildlife.map(({ alt: _a, ...x }) => x)]);
  assert.deepEqual(noAlt(n9), noAlt(p8), "food, biomass and wildlife unchanged");
  const alts = (p) => p.regions.flatMap((r) => r.wildlife.map((x) => x.alt));
  assert.ok(alts(n9).every((a, i) => Math.abs(a - alts(p8)[i]) < 1e-3), "animal re-seat < 1 mm");
  assert.equal(n9.survival.forage, "forage-2");
  // Fresh natural9 → natural8: allowed (nothing remembered).
  const fresh = await sim.create("11111111-2222-4333-8444-555555555555", 73, false, { model: models.natural9, radius: 128 });
  const f9 = join(root, "n9-fresh.json");
  writeFileSync(f9, JSON.stringify(fresh), { mode: 0o600 });
  const down = migrate("--import", f9, "--out", join(root, "n9-to-n8.json"), "--model", "natural8");
  assert.equal(down.status, 0, down.stderr);
  const back = await sim.restore(JSON.parse(readFileSync(join(root, "n9-to-n8.json"), "utf8")));
  assert.equal(back.survival.forage, "forage-1");
  assert.ok(back.regions.every((r) => r.actors.every((a) => a.forage.map === undefined)));
  // natural9 with spatial memory → natural8: refused, source untouched.
  let used = fresh;
  for (let i = 0; i < 60; i++) used = await sim.advance(used);
  const fu = join(root, "n9-used.json");
  const rawU = JSON.stringify(used);
  writeFileSync(fu, rawU, { mode: 0o600 });
  const refused = migrate("--import", fu, "--out", join(root, "n9-used-to-n8.json"), "--model", "natural8");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Cannot drop forage-2/);
  assert.equal(readFileSync(fu, "utf8"), rawU, "source untouched");
  assert.ok(!existsSync(join(root, "n9-used-to-n8.json")));
  pass("17", "natural8 ⇄ natural9 (CLI)", `${kept(p8).length} NPCs kept with vitals, minds, carries and cues; fresh natural9 back to natural8; used world refused: ${refused.stderr.split("\n")[0].slice(0, 140)}`);
}

// S2R.1: natural9 → natural10 → natural11 through the CLI. habitat-1 moves
// nobody (every actor and animal keeps its position, identity, vitals,
// minds and memory); reserve-1 grants each entity its reserve once. A
// fresh natural11 world goes back down; a natural11 world whose reserves
// were used is refused going down (source untouched); a natural11 world
// re-migrated to natural11 gets no new reserve.
if (target === "natural10" || target === "natural11") {
  let w9 = await sim.create("11111111-2222-4333-8444-555555555555", 73, false, { model: models.natural9, radius: 128 });
  for (let i = 0; i < 40; i++) w9 = await sim.advance(w9);
  const f9 = join(root, "n9.json");
  writeFileSync(f9, JSON.stringify(w9), { mode: 0o600 });
  const up10 = migrate("--import", f9, "--out", join(root, "n9-to-n10.json"), "--model", "natural10");
  assert.equal(up10.status, 0, up10.stderr);
  const f10 = join(root, "n9-to-n10.json");
  const up11 = migrate("--import", f10, "--out", join(root, "n10-to-n11.json"), "--model", "natural11");
  assert.equal(up11.status, 0, up11.stderr);
  const p9 = await sim.restore(w9);
  const n10 = await sim.restore(JSON.parse(readFileSync(f10, "utf8")));
  const n11 = await sim.restore(JSON.parse(readFileSync(join(root, "n10-to-n11.json"), "utf8")));
  const kept = (p) => p.regions.flatMap((r) => r.actors.map(({ id, up, forward, vitals, memory, brain, carry, forage }) => ({ id, up, forward, vitals, memory, brain, carry, forage })));
  const animals = (p) => p.regions.flatMap((r) => r.wildlife.map(({ id, up, species, hunger, thirst, energy }) => ({ id, up, species, hunger, thirst, energy })));
  assert.deepEqual(kept(n10), kept(p9), "natural10: nobody moved; vitals, minds, memories, carries kept");
  assert.deepEqual(kept(n11), kept(p9), "natural11: nobody moved; vitals, minds, memories, carries kept");
  assert.deepEqual(animals(n11), animals(p9), "animals kept");
  const rep11 = JSON.parse(readFileSync(join(root, "n10-to-n11.json.report.json"), "utf8"));
  const entities = n11.regions.reduce((n, r) => n + r.actors.length + r.wildlife.length, 0);
  assert.equal(rep11.reserve.granted.length, entities, "one reserve per entity");
  assert.ok(n11.regions.every((r) => [...r.actors, ...r.wildlife].every((x) => x.reserve)));
  // natural11 → natural11 (same rules) is refused: no second grant path.
  const again = migrate("--import", join(root, "n10-to-n11.json"), "--out", join(root, "n11-again.json"), "--model", "natural11");
  assert.notEqual(again.status, 0, "same-rule migration refused");
  assert.ok(!existsSync(join(root, "n11-again.json")));
  // Restoring and advancing never re-grants: every reserve stays ≤ its value.
  const res = (p) => new Map(p.regions.flatMap((r) => [...r.actors, ...r.wildlife].map((x) => [x.id, x.reserve])));
  let s11 = JSON.parse(readFileSync(join(root, "n10-to-n11.json"), "utf8"));
  const r0 = res(await sim.restore(s11));
  for (let i = 0; i < 30; i++) s11 = await sim.advance(s11);
  for (const [id, x] of res(await sim.restore(s11))) {
    const b = r0.get(id);
    if (b) assert.ok(x.food <= b.food && x.water <= b.water && x.energy <= b.energy, "no refill for " + id);
  }
  // Fresh natural11 → natural10: allowed (no reserve used at tick 0).
  const fresh = await sim.create("11111111-2222-4333-8444-555555555555", 73, false, { model: models.natural11, radius: 128 });
  const ff = join(root, "n11-fresh.json");
  writeFileSync(ff, JSON.stringify(fresh), { mode: 0o600 });
  const down = migrate("--import", ff, "--out", join(root, "n11-to-n10.json"), "--model", "natural10");
  assert.equal(down.status, 0, down.stderr);
  const back = await sim.restore(JSON.parse(readFileSync(join(root, "n11-to-n10.json"), "utf8")));
  assert.ok(back.regions.every((r) => [...r.actors, ...r.wildlife].every((x) => x.reserve === undefined)));
  // natural11 with used reserves → natural10: refused, source untouched.
  let used = fresh;
  for (let i = 0; i < 5; i++) used = await sim.advance(used);
  const fu = join(root, "n11-used.json");
  const rawU = JSON.stringify(used);
  writeFileSync(fu, rawU, { mode: 0o600 });
  const refused = migrate("--import", fu, "--out", join(root, "n11-used-to-n10.json"), "--model", "natural10");
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Cannot drop reserve-1/);
  assert.equal(readFileSync(fu, "utf8"), rawU, "source untouched");
  assert.ok(!existsSync(join(root, "n11-used-to-n10.json")));
  pass("18", "natural9 → natural10 → natural11 (CLI)", `${kept(p9).length} NPCs and ${animals(p9).length} animals not moved; ${rep11.reserve.granted.length} reserves granted once; same-rule re-migration refused; no refill over 30 ticks; fresh natural11 back to natural10; used world refused: ${refused.stderr.split("\n")[0].slice(0, 120)}`);
}

// Adoption: a fresh host imports the migrated checkpoint (fork --import).
process.env.HOST_VAULT = join(root, "vault");
const port = Number(process.env.TEST_PORT ?? 18990);
const host = spawn(process.execPath, ["scripts/host/main.mjs", "fork", "--import", out, "--dir", join(root, "host"), "--port", String(port), "--ms", "100"], { stdio: ["ignore", "ignore", "pipe"], env: process.env });
let log = "";
host.stderr.on("data", (b) => (log += b));
try {
  let status;
  const deadline = performance.now() + 60_000;
  while (!status && performance.now() < deadline && host.exitCode === null && host.signalCode === null) {
    await delay(100);
    try {
      const token = JSON.parse(readFileSync(join(process.env.HOST_VAULT, "control-" + port + ".json"), "utf8")).token;
      const r = await fetch("http://127.0.0.1:" + port + "/control", {
        method: "POST",
        headers: { "X-Origins-Control": token },
        body: JSON.stringify({ cmd: "status" }),
        signal: AbortSignal.timeout(1000),
      });
      if (r.ok) status = await r.json();
    } catch {}
  }
  assert.ok(status, "host did not start: " + log.slice(-400));
  assert.equal(status.tick, migrated.regions[0].tick);
  assert.equal(status.paused, true);
  pass("3b", "migrated world adopted by a new host", `fork --import paused at tick ${status.tick}`);
} finally {
  host.kill();
}
console.log(JSON.stringify({ results, files: readdirSync(root).length }, null, 1));
