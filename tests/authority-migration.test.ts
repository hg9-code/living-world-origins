import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  authority,
  legacyModel,
  models,
  worldOf,
  scales,
} from "../src/biosphere/authority";
import { geography } from "../src/biosphere/geography";
import { relief } from "../src/biosphere/relief";
import {
  adjacent,
  cell,
  locate,
  point,
  size,
  terrain,
} from "../src/biosphere/terrain";
import { authorize } from "../src/biosphere/navigation";
import { physicalTerrain } from "../src/biosphere/body";
import { SphericalWorld, dot, tangent, faces } from "../src/planet/geometry";
import { engine } from "../src/host/engine";
import { migrateWorld } from "../src/planet/world-migration";
import { planetModel, RegionSnapshotManager } from "../src/planet/state";

const load = () => engine(readFileSync("public/models/q1.json", "utf8"));
const owner = "11111111-2222-4333-8444-555555555555";
const count = faces.length * size * size;
/** A tree with no other obstacle within 2 m, deterministic for seed 73. */
function isolatedTrunk(w: SphericalWorld) {
  const all = authority(w).flora!.obstacles(point(cell(0, 0, "F")), 60);
  return all.find(
    (o) =>
      (o.asset.startsWith("pine") || o.asset.startsWith("oak")) &&
      all.every((p) => p === o || w.distance(p.up, o.up) > 2),
  )!;
}

test("legacy model keeps the fixture geography and cell rules exactly", () => {
  const g = geography(73, "fixture-1");
  for (let n = 0; n < count; n += 7)
    for (const t of [0, 75]) expect(g.kind(n, t)).toBe(terrain(n, t));
  const w = new SphericalWorld(32, 73);
  const A = authority(w);
  expect(A.model).toEqual(legacyModel);
  expect(A.flora).toBeUndefined();
  // No continuous checks under legacy rules.
  expect(A.blocked(point(cell(0, 0)), point(cell(9, 0)), 0.3)).toBeUndefined();
});

test("natural continents are deterministic, irregular and carry rivers", () => {
  const a = geography(73, "continents-1"),
    b = geography(73, "continents-1"),
    c = geography(5, "continents-1");
  const kinds = (g: typeof a) =>
    Array.from({ length: count }, (_, n) => g.kind(n, 0));
  const k73 = kinds(a);
  expect(k73).toEqual(kinds(b));
  expect(k73).not.toEqual(kinds(c));
  const ocean = k73.filter((k) => k === "ocean").length / count;
  expect(ocean).toBeGreaterThan(0.4);
  expect(ocean).toBeLessThan(0.65);
  for (const k of ["deep", "ford", "ridge", "pass", "forest"])
    expect(k73).toContain(k);
  // Rivers: every river cell connects to another river cell or to the sea.
  const river = (k: string) => ["deep", "ford", "bridge"].includes(k);
  const connected = k73
    .map((k, n) => [k, n] as const)
    .filter(([k]) => river(k))
    .filter(([, n]) =>
      adjacent(n).some((m) => river(k73[m]) || k73[m] === "ocean"),
    ).length;
  expect(connected / k73.filter(river).length).toBeGreaterThan(0.95);
  // Not rectangular: coast cells per face row vary (no straight x ≥ 12 line).
  const coastColumns = new Set<number>();
  for (let y = 0; y < size; y++) {
    const row = k73.slice(y * size, y * size + size);
    coastColumns.add(row.findIndex((k) => k === "ocean"));
  }
  expect(coastColumns.size).toBeGreaterThan(6);
  // Founders stand on open land.
  for (const f of ["E", "F"] as const)
    expect(a.kind(cell(0, 0, f), 0)).toBe("grass");
  // Fords flood on the authoritative clock in this geography too.
  const ford = k73.indexOf("ford");
  expect(a.kind(ford, 75)).toBe("deep");
});

test("relief-1 navigation rejects deep water, steep relief and tree trunks", () => {
  const w = worldOf(32, 73, models.compatible);
  const A = authority(w);
  expect(A.flora).toBeDefined();
  // A trunk: the first placed tree on face E.
  const trunk = isolatedTrunk(w);
  expect(trunk.id).toMatch(/^[ENWSFB]:tree:\d+:\d+$/);
  const east = tangent(trunk.up, [0, 1, 0]);
  const before = w.travel({ up: trunk.up, forward: east }, -1.2);
  const hit = A.blocked(before.up, w.travel(before, 2.4).up, 0.275);
  expect(hit?.reason).toBe("tree");
  expect(hit?.obstacle).toBe(trunk.id);
  // Deep river at fixture x = 3 (y = 0): deeper than wading depth and
  // impassable; the authored cliff at x = -4 blocks by slope or step.
  expect(A.depth(point(cell(3, 0)))).toBeGreaterThan(0.5);
  expect(A.standable(point(cell(3, 0)), 0.275)).toBe(false);
  expect(A.blocked(point(cell(1, 0)), point(cell(5, 0)), 0.275)).toBeDefined();
  expect(["slope", "step", "rock"]).toContain(
    A.blocked(point(cell(-6, 0)), point(cell(-2, 0)), 0.275)?.reason,
  );
  // Gentle open grass is walkable.
  expect(
    A.blocked(point(cell(6, -2)), point(cell(8, -2)), 0.275),
  ).toBeUndefined();
  // The bridge carries walkers.
  expect(A.standable(point(cell(3, -6)), 0.2)).toBe(true);
  // Stable ids: same placement, same id, independent of query radius.
  const ids = (r: number) =>
    A.flora!.obstacles(trunk.up, r)
      .map((o) => o.id)
      .filter((i) => i === trunk.id);
  expect(ids(2)).toEqual(ids(10));
});

test("authorize uses relief and trunk proxies only under a versioned model", () => {
  const life = {
    genes: {
      Nova: {
        version: 1,
        thermal: 0.5,
        stride: 0.5,
        generation: 0,
        parent: "",
      },
    },
    trips: {},
  } as never;
  const mk = () => {
    const w0 = worldOf(32, 73, models.compatible);
    const trunk = isolatedTrunk(w0);
    const forward = tangent(trunk.up, [0, 1, 0]);
    const start = w0.travel({ up: trunk.up, forward }, -0.6);
    return {
      id: "Nova",
      up: start.up,
      forward: start.forward,
      action: "move",
      contacts: [],
      memory: [],
      policy: "orbit",
      vitals: {
        health: 1,
        energy: 1,
        hunger: 0,
        thirst: 0,
        fatigue: 0,
        temperature: 37,
      },
    } as never as import("../src/planet/simulation").Actor;
  };
  const legacy = mk(),
    versioned = mk();
  const d = 0.5;
  expect(authorize(legacy, worldOf(32, 73, legacyModel), life, 0, d)).toBe(d);
  expect(
    authorize(versioned, worldOf(32, 73, models.compatible), life, 0, d),
  ).toBe(0);
  expect(versioned.contacts).toEqual(["blocked"]);
  expect(versioned.memory.at(-1)).toBe("blocked tree");
});

test("physical terrain height follows the model and never the render LOD", () => {
  const v = point(cell(5, 3));
  const fixture = physicalTerrain(
    worldOf(32, 73, models.compatible),
    v,
    0,
  ).height;
  const natural = physicalTerrain(worldOf(32, 73, models.natural), v, 0).height;
  expect(fixture).toBeCloseTo(Math.max(0, relief(73).sample(v).height), 6);
  expect(natural).toBeCloseTo(
    Math.max(0, relief(73, "continents-1").sample(v).height),
    6,
  );
});

test("engine creates legacy v1 worlds by default and v2 worlds on request", async () => {
  const sim = await load();
  const old = await sim.restore(await sim.create(owner, 73, true));
  expect(old.version).toBe(1);
  expect("world" in old).toBe(false);
  const fresh = await sim.restore(
    await sim.create(owner, 73, true, { model: models.natural, radius: 32 }),
  );
  expect(fresh.version).toBe(2);
  expect(fresh.world).toEqual(models.natural);
  const big = await sim.restore(
    await sim.create(owner, 73, true, {
      model: models.natural,
      radius: scales["hamlet-128m"],
    }),
  );
  expect(big.regions.every((r) => r.radius === 128)).toBe(true);
  await expect(sim.create(owner, 73, true, { radius: 33 })).rejects.toThrow();
  // A v2 world advances under its model without losing actors.
  let s = await sim.create(owner, 73, true, { model: models.natural });
  for (let i = 0; i < 12; i++) s = await sim.advance(s);
  const after = await sim.restore(s);
  expect(after.world).toEqual(models.natural);
  expect(after.regions[0].tick).toBe(12);
});

test("migration is explicit, deterministic and preserves identity and memory", async () => {
  const sim = await load();
  let s = await sim.create(owner, 73, true);
  for (let i = 0; i < 6; i++) s = await sim.advance(s);
  const source = await sim.restore(s);
  const frozen = JSON.stringify(source);
  const a = migrateWorld(
    source,
    models.natural,
    { stranded: "nearest" },
    s.hash,
  );
  const b = migrateWorld(
    source,
    models.natural,
    { stranded: "nearest" },
    s.hash,
  );
  expect(JSON.stringify(source)).toBe(frozen); // source untouched
  expect(JSON.stringify(a)).toBe(JSON.stringify(b)); // deterministic
  expect(a.planet.version).toBe(2);
  expect(planetModel(a.planet)).toEqual(models.natural);
  expect(a.report.source.hash).toBe(s.hash);
  const actors = (p: typeof source) =>
    new Map(p.regions.flatMap((r) => r.actors).map((x) => [x.id, x]));
  const before = actors(source),
    after = actors(a.planet);
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  const moved = new Set(a.report.relocated.map((r) => r.id));
  for (const [id, x] of before) {
    const y = after.get(id)!;
    expect(y.memory).toEqual(x.memory);
    expect(y.brain).toEqual(x.brain);
    expect(y.vitals).toEqual(x.vitals);
    expect(y.policy).toEqual(x.policy);
    if (!moved.has(id)) expect(y.up).toEqual(x.up);
  }
  for (const r of a.report.relocated) {
    expect(r.metres).toBeLessThanOrEqual(6);
    expect(after.get(r.id)!.up).toEqual(r.to);
  }
  expect(a.planet.life).toEqual(source.life);
  expect(a.planet.events).toEqual(source.events);
  expect(
    a.planet.regions.map((r) => [r.owner, r.epoch, r.tick, r.seed]),
  ).toEqual(source.regions.map((r) => [r.owner, r.epoch, r.tick, r.seed]));
  expect(
    a.report.unchanged.length +
      a.report.relocated.length +
      a.report.stranded.length,
  ).toBe(a.report.actors);
  // 'hold' never moves anyone.
  const held = migrateWorld(source, models.natural, { stranded: "hold" });
  expect(held.report.relocated).toEqual([]);
  for (const [id, x] of actors(held.planet))
    expect(x.up).toEqual(before.get(id)!.up);
  // Sealed, restorable, and the engine refuses a no-op migration.
  const m = await sim.migrateWorld(s, models.compatible);
  const restored = await sim.restore(m.snapshot);
  expect(restored.world).toEqual(models.compatible);
  await expect(
    sim.migrateWorld(m.snapshot, models.compatible),
  ).rejects.toThrow();
  // Migrated world keeps advancing; rollback is the untouched source snapshot.
  let t = m.snapshot;
  for (let i = 0; i < 4; i++) t = await sim.advance(t);
  expect((await sim.restore(t)).regions[0].tick).toBe(10);
  expect((await sim.restore(s)).version).toBe(1);
});

test("radius migration keeps angular coordinates and re-anchors patches with a report", async () => {
  const sim = await load();
  const s = await sim.create(owner, 73, true);
  const source = await sim.restore(s);
  const m = migrateWorld(source, models.compatible, { radius: 128 });
  expect(m.planet.regions.every((r) => r.radius === 128)).toBe(true);
  expect(m.report.patches).toHaveLength(12);
  const before = source.regions.flatMap((r) => r.actors),
    after = m.planet.regions.flatMap((r) => r.actors);
  const held = new Set(m.report.stranded.map((x) => x.id));
  for (const [i, x] of before.entries())
    if (!held.has(x.id))
      expect(dot(x.up, after[i].up)).toBeGreaterThan(1 - 1e-12);
  expect(m.report.notes.join(" ")).toMatch(/×4\.000/);
  await new RegionSnapshotManager().seal(m.planet);
});

test("legacy checkpoint on disk restores unchanged and migrates with a report", async () => {
  const path = "runs/host-8790/transfer.json";
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return; // Local artefact only; the CLI check covers CI.
  }
  const sim = await load();
  const s = JSON.parse(raw);
  const p = await sim.restore(s);
  expect(p.version).toBe(1);
  const m = await sim.migrateWorld(s, models.compatible, { stranded: "hold" });
  expect(m.report.actors).toBe(p.regions.flatMap((r) => r.actors).length);
});

test("continents-1 relief agrees with the authoritative cells at every centre", () => {
  const g = geography(73, "continents-1");
  const r = relief(73, "continents-1");
  let mismatch = 0;
  for (let n = 0; n < count; n++) {
    const k = g.kind(n, 0);
    const h = r.sample(point(n)).height;
    if (k === "ocean" && h >= 0) mismatch++;
    if (
      [
        "grass",
        "forest",
        "scree",
        "pass",
        "cold",
        "ice",
        "ridge",
        "cliff",
        "rock",
      ].includes(k) &&
      h <= 0
    )
      mismatch++;
  }
  expect(mismatch).toBe(0);
  // The coast is continuous: a 5 cm step never jumps more than 0.35 m on land.
  const v = point(cell(0, 0, "E"));
  let prev = r.sample(v).height;
  for (let i = 1; i < 400; i++) {
    const u = new SphericalWorld(32, 73).travel(
      { up: v, forward: tangent(v, [0, 0.3, 1]) },
      i * 0.05,
    ).up;
    const h = r.sample(u).height;
    if (h > 0 && prev > 0) expect(Math.abs(h - prev)).toBeLessThan(0.35);
    prev = h;
  }
});

test("NPCs in a natural world never end a tick inside a proxy or deep water", async () => {
  const sim = await load();
  let s = await sim.create(owner, 73, true, { model: models.natural });
  const w = worldOf(32, 73, models.natural);
  const A = authority(w);
  let blocked = 0;
  for (let t = 0; t < 160; t++) {
    s = await sim.advance(s);
    const p = await sim.restore(s);
    for (const r of p.regions)
      for (const a of r.actors) {
        if (a.vitals.health <= 0) continue;
        if (a.contacts.includes("blocked")) blocked++;
        for (const o of A.flora!.obstacles(a.up, 3))
          expect(w.distance(o.up, a.up)).toBeGreaterThan(o.radius);
        const k = A.kind(locate(a.up), p.regions[0].tick);
        if (k !== "bridge")
          expect(A.depth(a.up)).toBeLessThanOrEqual(0.5 + 1e-9);
      }
  }
  // Rules were exercised, not bypassed.
  expect(blocked).toBeGreaterThan(0);
}, 60000);
