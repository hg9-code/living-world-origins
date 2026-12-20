// Phase 12A.1R.2-OPT.4R.4-M2: capacity-aware vessels (catalog, capacity,
// cargo conservation, depth and water restrictions, boarding and landing,
// range exhaustion and drift, region transfer, fencing, checkpoint restore
// mid-voyage with deterministic replay) and natural5 ⇄ natural6 migration.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { models, natural5Model, natural6Model, sameModel, validModel } from "../src/biosphere/authority";
import { engine } from "../src/host/engine";
import { region } from "../src/planet/geometry";
import { RegionSnapshotManager, validateWorld, type Planet } from "../src/planet/state";
import { migrateWorld } from "../src/planet/world-migration";
import { animalCatalog, cargoCatalog, consumption, requiredDepth, vesselCatalog, vesselProfile } from "../src/transport/catalog";
import { boatScenario, raftScenario, Run, sailboatScenario, scenarioOwner } from "../src/transport/scenarios";
import { capacity, heelOf, payloadOf, type Vessel } from "../src/transport/vessels";

const load = () => engine(readFileSync("public/models/q1.json", "utf8"));
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const blank = (type: Vessel["type"]): Vessel =>
  ({
    id: "Vessel-1",
    type,
    owner: "community:CONTINENT_A",
    up: [0, 0, 1],
    forward: [1, 0, 0],
    velocity: [0, 0, 0],
    alt: 0,
    durability: vesselProfile(type).durability,
    energy: vesselProfile(type).range,
    odometer: 0,
    status: "moored",
    passengers: [],
    animals: [],
    cargo: [],
    order: null,
    launched: 0,
  }) as Vessel;

test("vessel catalog carries the M2 limits", () => {
  expect(vesselCatalog.id).toBe("vessels-1");
  expect(cargoCatalog.id).toBe("cargo-1");
  const want = {
    RAFT: [2, 1, 250, 80, 1.5, 100, 0.3, ["river", "lake"]],
    BOAT: [4, 2, 800, 300, 3, 1000, 0.8, ["river", "lake", "coast"]],
    SAILBOAT: [8, 4, 2500, 1200, 6, 10000, 1.5, ["coast", "ocean"]],
  } as const;
  for (const [t, [npc, animals, payload, cargo, speed, range, depth, waters]] of Object.entries(want)) {
    const p = vesselProfile(t as Vessel["type"]);
    expect([p.passengers, p.animals, p.payloadKg, p.cargoKg, p.maxSpeed, p.range, p.minDepth]).toEqual([npc, animals, payload, cargo, speed, range, depth]);
    expect([...p.waters].sort()).toEqual([...waters].sort());
    expect(p.seats.length).toBe(npc);
    expect(p.pens.length).toBe(animals);
    // Fully loaded, the draft never asks for less than the catalog depth.
    expect(requiredDepth(p, p.payloadKg)).toBeGreaterThanOrEqual(p.minDepth);
    expect(consumption(p, p.payloadKg, "ocean")).toBeGreaterThan(consumption(p, 0, "coast"));
  }
  // Plant-only food and materials: no meat or animal products are cargo.
  for (const [id, it] of Object.entries(cargoCatalog.items)) expect(/meat|hide|bone|fur/.test(id)).toBe(false), expect(it.kg).toBeGreaterThan(0);
});

test("capacity: slots, animal sizes, cargo mass and stability are checked before loading", () => {
  const raft = blank("RAFT");
  for (let i = 0; i < 2; i++) {
    const c = capacity(raft, { npc: true });
    expect(c.reason).toBeNull();
    raft.passengers.push({ id: "N" + i, seat: (c as { index: number }).index });
  }
  expect(capacity(raft, { npc: true }).reason).toMatch(/passenger slots full/);
  expect(capacity(raft, { animal: "deer" }).reason).toMatch(/size large/);
  expect(capacity(raft, { animal: "ibex" }).reason).toMatch(/size medium/);
  const hare = capacity(raft, { animal: "hare" });
  expect(hare.reason).toBeNull();
  raft.animals.push({ id: "Hare-1", kind: "hare", pen: (hare as { index: number }).index, wild: null });
  expect(capacity(raft, { animal: "hare" }).reason).toMatch(/animal slots full/);
  expect(capacity(raft, { cargo: { kg: 80.5 } }).reason).toMatch(/cargo 80.5 kg exceeds 80 kg/);
  for (const kg of [0, -1, Number.NaN, Infinity]) expect(capacity(raft, { cargo: { kg } }).reason).toMatch(/invalid cargo mass|exceeds/);
  expect(capacity(raft, { cargo: { kg: 80 } }).reason).toBeNull();
  // Seats are chosen to balance the hull: two passengers sit on opposite sides.
  expect(Math.abs(heelOf(raft))).toBeLessThan(1e-9 + animalCatalog.hare.kg * 1);
  expect(payloadOf(raft)).toBeCloseTo(2 * vesselCatalog.npcKg + animalCatalog.hare.kg);
  // Boat and sailboat limits.
  const boat = blank("BOAT");
  expect(capacity(boat, { animal: "deer" }).reason).toMatch(/size large/);
  expect(capacity(boat, { cargo: { kg: 300.01 } }).reason).toMatch(/exceeds 300 kg/);
  const sail = blank("SAILBOAT");
  expect(capacity(sail, { animal: "deer" }).reason).toBeNull();
  expect(capacity(sail, { cargo: { kg: 1200.01 } }).reason).toMatch(/exceeds 1200 kg/);
});

test("natural6 adds transport rules as a whole; natural5 is unchanged", () => {
  expect(validModel(natural6Model)).toBe(true);
  expect(validModel({ ...natural6Model, cargo: undefined })).toBe(false);
  expect(validModel({ ...natural5Model, transport: "vessels-1" })).toBe(false);
  expect(validModel({ ...natural6Model, transport: "vessels-0" })).toBe(false);
  expect(sameModel(natural5Model, natural6Model)).toBe(false);
  expect(natural5Model).not.toHaveProperty("transport");
  expect(models.natural6).toBe(natural6Model);
});

test("intercontinental sailboat A → B → C → A: arrivals, no teleport, conservation, region transfer, mid-voyage restore", async () => {
  const sim = await load();
  let mid: { s: Awaited<ReturnType<typeof sim.advance>>; tick: number } | null = null;
  const S = await sailboatScenario(sim, {
    midVoyage: async (run) => {
      mid = { s: run.s, tick: run.tick() };
    },
  });
  const { run, results, legs } = S;
  for (const [k, r] of Object.entries(results)) expect(r.ok, k + ": " + (!r.ok ? r.reason : "")).toBe(true);
  for (const leg of legs) {
    expect(leg.planned?.ok, leg.dest).toBe(true);
    expect(leg.arrived, leg.dest).toBe(true);
    expect(leg.distance).toBeLessThan(1);
  }
  const p = vesselProfile("SAILBOAT");
  // No teleport: no tick moves the hull more than top speed plus current.
  expect(run.maxStep).toBeLessThanOrEqual((p.maxSpeed + p.maxCurrent) * vesselCatalog.dt + 1e-3);
  const t = run.p.transport!;
  expect(t.stats.arrivals).toBe(3);
  expect(t.stats.crossings).toBeGreaterThanOrEqual(3);
  // The vessel lives in the region that contains it; nobody is duplicated.
  const v = run.vessel()!;
  const owner = run.p.regions.find((r) => (r.vessels ?? []).some((x) => x.id === v.id))!;
  expect(owner.id).toBe(region(v.up));
  expect(run.p.regions.flatMap((r) => r.vessels ?? []).length).toBe(1);
  expect(v.passengers.map((x) => x.id)).toEqual(["Kin-A1"]);
  // Cargo conservation: aboard + ashore equals what was provisioned.
  const count = (type: string) =>
    v.cargo.filter((c) => c.type === type).reduce((s, c) => s + c.qty, 0) +
    run.p.regions.flatMap((r) => r.stores ?? []).flatMap((s) => s.items).filter((c) => c.type === type).reduce((s, c) => s + c.qty, 0);
  expect([count("stone-axe"), count("log"), count("berries"), count("grain")]).toEqual([4, 3, 10, 6]);
  expect(t.totals).toEqual({ "stone-axe": 4, log: 3, berries: 10, grain: 6 });
  // Kin-A2 stepped ashore at B and keeps its identity and memory.
  // (then it lives on as usual: later frames find it wherever it walked).
  const atB2 = await sim.restore(run.frames.find((f) => f.label === "unloaded at B")!.snapshot);
  const holder = atB2.regions.find((r) => r.actors.some((x) => x.id === "Kin-A2"))!;
  const a2 = holder.actors.find((x) => x.id === "Kin-A2")!;
  expect(run.w.distance(a2.up, S.harbours.B.landing)).toBeLessThan(0.01);
  expect(holder.id).toBe(region(a2.up));
  // Checkpoint restore mid-voyage: the restored session replays the same voyage.
  expect(mid).not.toBeNull();
  const m = mid!;
  const replay = new Run(sim, 128);
  replay.s = m.s;
  replay.p = await sim.restore(m.s);
  const sealed = await new RegionSnapshotManager().seal(replay.p);
  replay.s = sealed;
  await replay.sail();
  const first = run.frames.find((f) => f.label === "sailboat at CONTINENT_B")!;
  const atB = await sim.restore(first.snapshot);
  const strip = (q: Planet) => ({ ...q, session: "", revision: 0 });
  expect(replay.tick()).toBe(atB.regions[0].tick);
  expect(digest(strip(replay.p))).toBe(digest(strip(atB)));
  expect(sealed.data.length).toBeLessThanOrEqual(64000);
}, 600_000);

test("fencing: commands from a non-owner or at a stale epoch are refused", async () => {
  const sim = await load();
  const run = await new Run(sim, 128).start();
  const a = run.actor("Kin-C1")!;
  const cmd = { kind: "walk", entity: "Kin-C1", to: a.up } as const;
  expect(await run.cmd(cmd, "99999999-2222-4333-8444-555555555555")).toMatchObject({ ok: false, reason: expect.stringMatching(/not the owner/) });
  const r = run.p.regions.find((x) => x.id === region(a.up))!;
  expect(await run.cmd(cmd, scenarioOwner, { [r.id]: r.epoch + 1 })).toMatchObject({ ok: false, reason: expect.stringMatching(/stale authority epoch/) });
}, 120_000);

test("coastal boat carries a hare with its identity; ocean voyage refused; landing returns it to the wild", async () => {
  const sim = await load();
  const before = await (async () => {
    const r = await new Run(sim, 128).start();
    return r.wild("Hare-10")!;
  })();
  const { run, results } = await boatScenario(sim);
  expect(results["board Kin-B1"].ok).toBe(true);
  expect(results["board Hare-10"].ok).toBe(true);
  expect(results["ocean voyage"]).toMatchObject({ ok: false, reason: expect.stringMatching(/ocean not allowed|no river\/lake\/coast route/) });
  expect(results.voyage.ok).toBe(true);
  expect(run.log("arrived").length).toBe(1);
  expect(results["disembark Hare-10"].ok).toBe(true);
  expect(results["disembark Kin-B1"].ok).toBe(true);
  const hare = run.wild("Hare-10")!;
  expect(hare.species).toBe(before.species);
  expect(hare.id).toBe(before.id);
  expect(hare.age).toBeGreaterThan(before.age); // it aged aboard
  expect(run.p.fauna!.deaths).toBeGreaterThanOrEqual(0);
  expect(run.vessel()!.animals).toEqual([]);
  expect(run.maxStep).toBeLessThanOrEqual((vesselProfile("BOAT").maxSpeed + vesselProfile("BOAT").maxCurrent) * vesselCatalog.dt + 1e-3);
}, 600_000);

test("river raft: two founders, sea refused, berth reached; exhaustion stops propulsion and the raft drifts with everyone aboard", async () => {
  const sim = await load();
  const S = await raftScenario(sim);
  const { run, results } = S;
  for (const k of ["launch", "board Kin-B1", "board Kin-B2", "voyage", "disembark Kin-B1", "disembark Kin-B2"]) expect(results[k].ok, k).toBe(true);
  expect(results["ocean voyage"]).toMatchObject({ ok: false, reason: expect.stringMatching(/not allowed for RAFT/) });
  expect(run.log("arrived").length).toBe(1);
  // Range exhaustion: a raft that runs out of range mid-river stops
  // propelling, keeps everyone aboard and drifts with the current.
  const p = await sim.restore(S.run.frames.find((f) => f.label === "raft with two founders")!.snapshot);
  const v = p.regions.flatMap((r) => r.vessels ?? []).find((x) => x.id === "Vessel-1")!;
  const crew = v.passengers.map((x) => x.id);
  const m = new RegionSnapshotManager();
  const runX = new Run(sim, 512);
  runX.p = p;
  runX.s = await m.seal(p);
  expect((await runX.cmd({ kind: "voyage", vessel: "Vessel-1", to: S.to.up, dest: "river berth", berth: S.to.forward })).ok).toBe(true);
  // Drain the range (host test fixture: a legal value in [0, range]).
  const q = await sim.restore(runX.s);
  const qv = q.regions.flatMap((r) => r.vessels ?? []).find((x) => x.id === "Vessel-1")!;
  qv.energy = 0.5;
  runX.p = q;
  runX.s = await m.seal(q);
  await runX.advance(12);
  const after = runX.vessel()!;
  expect(after.status === "exhausted" || after.status === "drifting").toBe(true);
  expect(runX.log("exhausted").length).toBe(1);
  expect(after.passengers.map((x) => x.id)).toEqual(crew);
  expect(runX.maxStep).toBeLessThanOrEqual((vesselProfile("RAFT").maxSpeed + vesselProfile("RAFT").maxCurrent) * vesselCatalog.dt + 1e-3);
  validateWorld(runX.p);
}, 900_000);

test("tampered checkpoints are refused: overload, duplicate boarding, lost cargo", async () => {
  const sim = await load();
  const { run } = await boatScenario(sim);
  const base = await sim.restore(run.frames[0].snapshot);
  const vesselOf = (p: Planet) => p.regions.flatMap((r) => r.vessels ?? [])[0];
  const clone = () => JSON.parse(JSON.stringify(base)) as Planet;
  expect(() => validateWorld(clone())).not.toThrow();
  let p = clone();
  vesselOf(p).cargo.push({ id: "Item-99", type: "log", qty: 20, kg: 440, owner: "community:CONTINENT_B", slot: 0 } as never);
  expect(() => validateWorld(p)).toThrow();
  p = clone();
  vesselOf(p).passengers.push({ ...vesselOf(p).passengers[0], seat: 3 });
  expect(() => validateWorld(p)).toThrow();
  p = clone();
  vesselOf(p).energy = -1;
  expect(() => validateWorld(p)).toThrow();
  p = clone();
  p.transport!.totals = { log: 1 };
  expect(() => validateWorld(p)).toThrow();
}, 600_000);

test("natural5 → natural6 migration adds an empty fleet; back is refused while anyone is aboard", async () => {
  const sim = await load();
  let s = await sim.create(scenarioOwner, 73, false, { model: models.natural5, radius: 128 });
  for (let i = 0; i < 3; i++) s = await sim.advance(s);
  const before = await sim.restore(s);
  const frozen = JSON.stringify(before);
  const { planet, report } = migrateWorld(before, natural6Model);
  expect(JSON.stringify(before)).toBe(frozen);
  expect(planet.transport).toBeTruthy();
  expect(planet.regions.every((r) => Array.isArray(r.vessels) && r.vessels.length === 0)).toBe(true);
  expect(report.transport).toBeTruthy();
  for (const a of before.regions.flatMap((r) => r.actors)) {
    const b = planet.regions.flatMap((r) => r.actors).find((x) => x.id === a.id)!;
    expect(b.memory).toEqual(a.memory);
    expect(b.brain).toEqual(a.brain);
  }
  // Empty fleet: back to natural5 is allowed and lossless for everything else.
  const back = migrateWorld(planet, natural5Model).planet;
  expect(back.transport).toBeUndefined();
  expect(digest(back.regions.map((r) => r.actors))).toBe(digest(before.regions.map((r) => r.actors)));
  // With passengers aboard it is refused.
  const { run } = await boatScenario(sim);
  const loaded = await sim.restore(run.frames[0].snapshot);
  expect(() => migrateWorld(loaded, natural5Model)).toThrow(/aboard|walking/);
}, 900_000);

test("vessel GLBs: catalog anchors match the hull profiles; cargo visuals exist", () => {
  const catalog = JSON.parse(readFileSync("public/assets/origins/catalog.json", "utf8")) as {
    assets: { id: string; category: string; dimensions: number[]; lod: Record<string, { triangles: number }>; vessel?: Record<string, unknown>; license: string }[];
  };
  const byId = new Map(catalog.assets.map((a) => [a.id, a]));
  for (const t of ["RAFT", "BOAT", "SAILBOAT"] as const) {
    const p = vesselProfile(t);
    const a = byId.get(p.asset)!;
    expect(a.category).toBe("vessel");
    expect(a.license).toBe("CC0-1.0");
    expect(a.lod.high.triangles).toBeGreaterThan(a.lod.medium.triangles);
    expect(a.lod.medium.triangles).toBeGreaterThan(a.lod.low.triangles);
    // glTF x = -hull x (see scripts/assets/generate.py).
    const g = (h: readonly number[]) => [-h[0], h[1], h[2]].map((x) => Math.round(x * 1e4) / 1e4 + 0);
    expect(a.vessel).toEqual({ type: t, origin: "waterline", boarding: p.boarding.map(g), seats: p.seats.map(g), pens: p.pens.map(g), cargoSlots: p.cargoSlots.map(g) });
    // The model's length is the hull length (±5 %); its beam covers the hull beam.
    expect(Math.abs(a.dimensions[2] - p.length) / p.length).toBeLessThan(0.05);
    expect(a.dimensions[0]).toBeGreaterThanOrEqual(p.beam * 0.95);
  }
  for (const it of Object.values(cargoCatalog.items)) expect(byId.has(it.visual)).toBe(true);
});
