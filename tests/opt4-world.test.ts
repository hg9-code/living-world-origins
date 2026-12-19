// Phase 12A.1R.2-OPT.4: natural geography (continents-2), scale-aware relief
// (relief-2), trunks-2 vegetation and versioned migration to them.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  authority,
  floraOf,
  models,
  worldOf,
  type WorldModel,
} from "../src/biosphere/authority";
import { characterShape } from "../src/biosphere/body";
import { floraDensity } from "../src/biosphere/flora";
import { geography } from "../src/biosphere/geography";
import { relief, reliefScale } from "../src/biosphere/relief";
import { cell, size } from "../src/biosphere/terrain";
import { axes, faces, region, SphericalWorld } from "../src/planet/geometry";
import { engine } from "../src/host/engine";
import { initial } from "../src/planet/simulation";
import { migrateWorld } from "../src/planet/world-migration";
import { RegionSnapshotManager, planetModel } from "../src/planet/state";
import { digest } from "../src/peer/wire";
import { digestOf } from "../scripts/geography-digest.mjs";
import * as terrainModule from "../src/biosphere/terrain";

const load = () => engine(readFileSync("public/models/q1.json", "utf8"));
const owner = "11111111-2222-4333-8444-555555555555";
const count = faces.length * size * size;
const open = (k: string) => k === "grass" || k === "forest";

test("continents-1 is unchanged: every face centre is still forced land", () => {
  const g = geography(73, "continents-1");
  for (const f of faces) {
    expect(open(g.kind(cell(0, 0, f), 0))).toBe(true);
    expect(g.site(f)).toBe(axes[f]); // legacy anchors: the face centre
  }
});

test("continents-2 is deterministic, allows ocean face centres and picks land sites", () => {
  const a = geography(73, "continents-2");
  const kinds = (g: typeof a) => Array.from({ length: count }, (_, n) => g.kind(n, 0));
  expect(kinds(a)).toEqual(kinds(geography(73, "continents-2")));
  expect(kinds(a)).not.toEqual(kinds(geography(73, "continents-1")));
  // No forced land: across seeds, some face centres are sea.
  let seaCentres = 0;
  for (const seed of [73, 1, 2, 3])
    for (const f of faces)
      if (geography(seed, "continents-2").kind(cell(0, 0, f), 0) === "ocean")
        seaCentres++;
  expect(seaCentres).toBeGreaterThan(4);
  // More ocean than continents-1 and uneven land per face.
  const k = kinds(a);
  const ocean = k.filter((x) => x === "ocean").length / count;
  expect(ocean).toBeGreaterThan(0.5);
  const perFace = faces.map(
    (_, f) =>
      k.slice(f * size * size, (f + 1) * size * size).filter(open).length /
      (size * size),
  );
  expect(Math.max(...perFace) - Math.min(...perFace)).toBeGreaterThan(0.1);
  // Every region has a land site on its own face, with open land around it.
  for (const f of faces) {
    const s = a.siteCell(f);
    expect(open(a.kind(s, 0))).toBe(true);
    expect(region(a.site(f))).toBe(f);
  }
});

test("relief-2 equals relief-1 at R = 32 and scales relief with the radius", () => {
  const r1 = relief(73, "continents-2", "relief-1", 32);
  const r2 = relief(73, "continents-2", "relief-2", 32);
  for (let n = 0; n < count; n += 37) {
    const v: [number, number, number] = [
      r1.centres[n * 3] + 0.01,
      r1.centres[n * 3 + 1],
      r1.centres[n * 3 + 2],
    ];
    expect(r2.sample(v)).toEqual(r1.sample(v));
  }
  const top = (r: ReturnType<typeof relief>) => {
    let h = 0;
    for (let n = 0; n < count; n++)
      h = Math.max(h, r.sample([r.centres[n * 3], r.centres[n * 3 + 1], r.centres[n * 3 + 2]]).height);
    return h;
  };
  const h32 = top(r1);
  const h128 = top(relief(73, "continents-2", "relief-2", 128));
  const h512 = top(relief(73, "continents-2", "relief-2", 512));
  expect(h128 / h32).toBeGreaterThan(reliefScale(128) * 0.8);
  expect(h512 / h128).toBeGreaterThan(reliefScale(512) / reliefScale(128) * 0.8);
  // relief-1 keeps one cache entry per geography (radius-independent).
  expect(relief(73, "continents-2", "relief-1", 512)).toBe(r1);
});

test("trunks-2 scales vegetation per cell and clears the resource sites", () => {
  expect([32, 128, 512].map((r) => floraDensity(r))).toEqual([1, 3, 8]);
  for (const R of [32, 128]) {
    const w = worldOf(R, 73, models.natural2);
    const g = geography(73, "continents-2");
    const f = floraOf(w);
    for (const face of faces)
      // Generated vegetation and rocks keep the clearing; authored rock
      // cells (`rock:<cell>` landmarks, authoritative terrain) are only
      // kept away when the face allows it. Logs: capsule circles offset
      // from their base.
      for (const o of f.obstacles(g.site(face), 6))
        if (o.asset !== "log-01" && !o.id.startsWith("rock:"))
          expect(w.distance(o.up, g.site(face))).toBeGreaterThan(4.5 - 1e-6);
  }
});

test("natural2 worlds start valid at every radius: founders and patches stand on land", async () => {
  const sim = await load();
  for (const radius of [32, 128, 512]) {
    const s = await sim.create(owner, 73, true, { model: models.natural2, radius });
    const p = await sim.restore(s);
    expect(p.version).toBe(2);
    expect(p.world).toEqual(models.natural2);
    const w = worldOf(radius, 73, models.natural2);
    const A = authority(w);
    for (const r of p.regions) {
      for (const patch of r.patches) expect(A.standable(patch.up, 0.3)).toBe(true);
      for (const a of r.actors)
        expect(A.standable(a.up, characterShape(a.id).radius), a.id + " R" + radius).toBe(true);
    }
  }
}, 60000);

test("natural2 NPCs never end a tick in deep water or inside a proxy", async () => {
  const sim = await load();
  let s = await sim.create(owner, 73, true, { model: models.natural2, radius: 128 });
  const w = worldOf(128, 73, models.natural2);
  const A = authority(w);
  for (let t = 0; t < 60; t++) {
    s = await sim.advance(s);
    const p = await sim.restore(s);
    for (const r of p.regions)
      for (const a of r.actors) {
        if (a.vitals.health <= 0) continue;
        for (const o of A.flora!.obstacles(a.up, 3))
          expect(w.distance(o.up, a.up)).toBeGreaterThan(o.radius);
        expect(A.depth(a.up)).toBeLessThanOrEqual(0.5 + 1e-9);
      }
  }
}, 120000);

const actors = (p: { regions: { actors: { id: string }[] }[] }) =>
  new Map(p.regions.flatMap((r) => r.actors).map((x) => [x.id, x]));

test("legacy → natural2 migration re-anchors resources, keeps identity and is deterministic", async () => {
  const sim = await load();
  let s = await sim.create(owner, 73, true);
  for (let i = 0; i < 8; i++) s = await sim.advance(s);
  const source = await sim.restore(s);
  const frozen = JSON.stringify(source);
  const policy = { stranded: "anchor" as const, radius: 128 };
  const a = migrateWorld(source, models.natural2, policy, s.hash);
  const b = migrateWorld(source, models.natural2, policy, s.hash);
  expect(JSON.stringify(source)).toBe(frozen);
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  expect(planetModel(a.planet)).toEqual(models.natural2);
  // Resources: same count, kinds and stock per region; only `up` moved, to
  // the canonical natural2 anchors, and every move is reported.
  const plain = new SphericalWorld(128, 73);
  for (const [i, r] of a.planet.regions.entries()) {
    const old = source.regions[i];
    expect(r.patches.map((p) => [p.kind, p.stock])).toEqual(
      old.patches.map((p) => [p.kind, p.stock]),
    );
    expect(r.patches.map((p) => p.up)).toEqual(
      initial(plain, r.id, r.owner, models.natural2).patches.map((p) => p.up),
    );
  }
  expect(a.report.patches.length).toBe(12);
  expect(a.report.invalidPatches).toEqual([]);
  // NPC state: identity, memory, brain, vitals, genes and policy unchanged.
  const before = actors(source),
    after = actors(a.planet);
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  for (const [id, x] of before) {
    const y = after.get(id)! as typeof x & Record<string, unknown>;
    const z = x as typeof x & Record<string, unknown>;
    for (const k of ["memory", "brain", "vitals", "policy", "age", "contacts"])
      expect(y[k]).toEqual(z[k]);
  }
  expect(a.planet.life).toEqual(source.life);
  expect(a.planet.events).toEqual(source.events);
  // Every actor is accounted for; 'anchor' leaves nobody standing in water.
  expect(
    a.report.unchanged.length + a.report.relocated.length + a.report.stranded.length,
  ).toBe(a.report.actors);
  expect(a.report.stranded).toEqual([]);
  // The sealed result restores, advances and keeps its version.
  const m = await sim.migrateWorld(s, models.natural2, policy);
  let t = m.snapshot;
  for (let i = 0; i < 4; i++) t = await sim.advance(t);
  const q = await sim.restore(t);
  expect(q.world).toEqual(models.natural2);
  expect(q.regions[0].tick).toBe(12);
  // Rollback: the source snapshot is untouched and still a v1 world.
  expect((await sim.restore(s)).version).toBe(1);
}, 60000);

test("checkpoints whose resources disagree with their geography are rejected", async () => {
  const sim = await load();
  const s = await sim.create(owner, 73, true, { model: models.natural2 });
  const p = await sim.restore(s);
  // Forged snapshots carry a correct hash (as a tampering peer could
  // compute): the world rules, not the hash, must reject them. seal()
  // refuses them too.
  const seal = async (x: typeof p) => {
    await expect(new RegionSnapshotManager().seal(x)).rejects.toThrow();
    const data = JSON.stringify(x);
    return { data, hash: await digest(data) };
  };
  // natural2 rules over legacy (face-centre) resource anchors.
  const forged = structuredClone(p);
  const legacy = new SphericalWorld(32, 73);
  for (const r of forged.regions) r.patches = initial(legacy, r.id, r.owner).patches;
  await expect(sim.restore(await seal(forged))).rejects.toThrow();
  // Legacy rules over natural2 anchors (a silent geography swap).
  const swapped = structuredClone(p);
  swapped.world = { ...models.natural };
  await expect(sim.restore(await seal(swapped))).rejects.toThrow();
  // Unknown or future rule ids.
  const future = structuredClone(p);
  future.world = { ...models.natural2, geography: "continents-99" } as unknown as WorldModel;
  await expect(sim.restore(await seal(future))).rejects.toThrow();
  // The untouched checkpoint still restores.
  expect((await sim.restore(s)).world).toEqual(models.natural2);
}, 60000);

test("geography and relief digests agree across processes", () => {
  const here = digestOf({ geography, relief, models, size: terrainModule.size }, 73, "natural2", 128);
  const run = () =>
    execFileSync(process.execPath, ["scripts/geography-digest.mjs", "73", "natural2", "128"], {
      encoding: "utf8",
    }).trim();
  const one = run(),
    two = run();
  expect(one).toBe(two);
  expect(one).toBe(here);
}, 60000);
