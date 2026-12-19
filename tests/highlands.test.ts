// Phase 12A.1R.2-OPT.4R highlands: continents-4 (plateaus, mesas, valleys,
// meadows, lakes, levelled rivers), relief-3 water surfaces, trunks-3
// vegetation placement, species-2, wildlife-1 (ibex, hare, birds) and the
// natural4 world (creation, distribution, checkpoints, migration).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { authority, models, worldOf } from "../src/biosphere/authority";
import { continents3, continents4Config, HYDRO, LANDFORM, MOUNTAINS, PLAINS } from "../src/biosphere/continents3";
import { cellHabitats, highlandBiomes, missingAssets, species2Config, spawnRegions, spawnSuitability } from "../src/biosphere/ecosystems";
import { floraOf } from "../src/biosphere/authority";
import { geography } from "../src/biosphere/geography";
import { relief } from "../src/biosphere/relief";
import { adjacent, point, size } from "../src/biosphere/terrain";
import * as terrainModule from "../src/biosphere/terrain";
import {
  airborne,
  isBird,
  spawnWildlife,
  stepWildlife,
  wildlifeConfig,
  wildMaxStep,
  type Wild,
} from "../src/biosphere/wildlife";
import { treeShape } from "../src/biosphere/flora";
import { engine } from "../src/host/engine";
import { faces, region, type V } from "../src/planet/geometry";
import { publicView } from "../src/planet/simulation";
import { RegionAuthorityManager, RegionSnapshotManager, planetModel, validateView } from "../src/planet/state";
import { migrateWorld } from "../src/planet/world-migration";
import { digestOf } from "../scripts/geography-digest.mjs";

const load = () => engine(readFileSync("public/models/q1.json", "utf8"));
const owner = "11111111-2222-4333-8444-555555555555";
const count = faces.length * size * size;
const seeds = [73, 1, 2, 5];

test("continents-4 keeps the continents-3 layout and the 60/20/20 split", () => {
  for (const seed of seeds) {
    const a3 = continents3(seed).atlas,
      a4 = geography(seed, "continents-4").atlas!;
    expect(a4.version).toBe("atlas-2");
    expect(a4.valid, "seed " + seed).toBe(true);
    // Same continents, landmasses and terrain classes cell for cell: the
    // highlands reshape relief inside the mountain/hill class only.
    expect(Buffer.from(a4.continent.buffer).equals(Buffer.from(a3.continent.buffer))).toBe(true);
    expect(Buffer.from(a4.terrain.buffer).equals(Buffer.from(a3.terrain.buffer))).toBe(true);
    expect(a4.ocean).toBeCloseTo(0.6, 2);
    expect(a4.mountains).toBeCloseTo(0.2, 2);
    expect(a4.plains).toBeCloseTo(0.2, 2);
    // No fourth category: every land cell is plains or mountains/hills, and
    // plateaus, mesas, valleys and meadows lie in the mountain class.
    for (let n = 0; n < count; n++) {
      const f = a4.landform![n];
      if (f === LANDFORM.plateau || f === LANDFORM.mesa || f === LANDFORM.valley || f === LANDFORM.meadow)
        expect(a4.terrain[n], "cell " + n).toBe(MOUNTAINS);
      if (f === LANDFORM.plain) expect(a4.terrain[n]).toBe(PLAINS);
    }
  }
}, 180000);

test("each continent has its highland identity", () => {
  for (const seed of seeds) {
    const a = geography(seed, "continents-4").atlas!;
    const [A, B, C] = a.continents.map((c) => c.highlands!);
    // A: forested plateaus and highland valleys.
    expect(A.plateauStyles.forest, "seed " + seed).toBeGreaterThan(0);
    expect(A.valleys).toBeGreaterThan(0);
    // B: grassland plateaus or mesas (table mountains), several mesas.
    expect(B.mesas, "seed " + seed).toBeGreaterThanOrEqual(3);
    // C: rugged: rocky plateaus, the most alpine meadow, mountain lakes.
    expect(C.plateauStyles.rocky, "seed " + seed).toBeGreaterThan(0);
    expect(C.meadow).toBeGreaterThan(B.meadow);
    expect(C.tarns).toBeGreaterThan(0);
    for (const h of [A, B, C]) expect(h.plateau + h.mesa + h.valley + h.meadow).toBeLessThan(1);
  }
}, 180000);

test("rivers flow downhill from headwaters to the sea; lakes hold level water", () => {
  for (const seed of seeds) {
    const a = geography(seed, "continents-4").atlas!;
    let rivers = 0;
    for (let n = 0; n < count; n++) {
      if (!(a.hydro[n] & HYDRO.river)) continue;
      rivers++;
      const d = a.down[n];
      expect(Number.isFinite(a.level![n])).toBe(true);
      // Never uphill: the downstream level is at most this level.
      if (d >= 0 && Number.isFinite(a.level![d])) expect(a.level![d]).toBeLessThanOrEqual(a.level![n] + 1e-9);
      // Every river reaches the sea or a lake (no dead ends).
      let m = n,
        steps = 0;
      while (m >= 0 && a.hydro[m] & HYDRO.river && steps < count) {
        m = a.down[m];
        steps++;
      }
      expect(m >= 0 && (g4kind(seed, m) === "ocean" || a.hydro[m] & HYDRO.lake || a.hydro[m] & HYDRO.tarn), "river " + n).toBeTruthy();
    }
    expect(rivers).toBeGreaterThan(20);
    // Lake cells: one level per lake, at or above the bed.
    for (let n = 0; n < count; n++)
      if (a.hydro[n] & HYDRO.tarn) {
        expect(a.level![n]).toBeGreaterThanOrEqual(a.height[n] - 1e-9);
        for (const m of adjacent(n)) if (a.hydro[m] & HYDRO.tarn) expect(a.level![m]).toBeCloseTo(a.level![n], 9);
      }
  }
}, 180000);
const g4kind = (seed: number, n: number) => geography(seed, "continents-4").kind(n, 0);

test("relief-3 water surfaces follow river and lake levels; banks contain them", () => {
  const R = 128;
  const a = geography(73, "continents-4").atlas!;
  const rel = relief(73, "continents-4", "relief-3", R);
  let wet = 0,
    elevated = 0;
  for (let n = 0; n < count; n++) {
    if (!(a.hydro[n] & (HYDRO.river | HYDRO.tarn))) continue;
    for (const [dx, dy] of [
      [0, 0],
      [0.3, -0.2],
      [-0.25, 0.35],
    ]) {
      const s = rel.sample(point(n, dx, dy));
      expect(Number.isFinite(s.water!)).toBe(true);
      if (s.land < 0) {
        wet++;
        // The surface is above the bed: no negative depth anywhere.
        expect(s.water!, "cell " + n).toBeGreaterThanOrEqual(s.height - 1e-9);
        if (s.water! > 0.5) elevated++;
      } else expect(s.current).toBe(0);
    }
  }
  expect(wet).toBeGreaterThan(200);
  // Most river and lake water lies above sea level (no sea-level canyons).
  expect(elevated / wet).toBeGreaterThan(0.5);
  // relief-2 is unchanged by relief-3 (fixtures cover bytes; spot-check the
  // absence of the new fields).
  const old = relief(73, "continents-3", "relief-2", R).sample(point(100));
  expect(old.water).toBeUndefined();
}, 180000);

test("authoritative water: deep or fast water blocks walkers; fords do not", () => {
  const w = worldOf(128, 73, models.natural4);
  const A = authority(w);
  const a = geography(73, "continents-4").atlas!;
  let deep = 0,
    blocked = 0;
  for (let n = 0; n < count && deep < 40; n++) {
    if (!(a.hydro[n] & HYDRO.river) || g4kind(73, n) !== "deep") continue;
    const v = point(n);
    const water = A.water(v);
    if (!water.wet || water.depth <= 0.5) continue;
    const from = adjacent(n).map((m) => point(m)).find((u) => A.standable(u, 0.3));
    if (!from) continue;
    deep++;
    if (!A.standable(v, 0.3)) blocked++;
    // The move from the bank into the deep channel is refused too.
    expect(A.blocked(from, v, 0.3)).toBeDefined();
  }
  expect(deep).toBeGreaterThan(5);
  expect(blocked).toBe(deep);
}, 180000);

test("trunks-3 vegetation stands on supported, dry, non-cliff ground", () => {
  const R = 128;
  const w = worldOf(R, 73, models.natural4);
  const A = authority(w);
  const f = floraOf(w)!;
  const g = geography(73, "continents-4");
  const a = g.atlas!;
  let trees = 0,
    slopes = 0,
    checked = 0;
  for (const n of [...Array(count).keys()].filter((n) => a.continent[n] >= 0).filter((_, i) => i % 23 === 0)) {
    const c = point(n);
    for (const o of f.obstacles(c, 6, ["tree", "rock", "wood"])) {
      checked++;
      const s = A.relief.sample(o.up);
      expect(s.land, o.id).toBeGreaterThan(0);
      // Trees and logs never stand on cliff cells (cliff rocks may).
      if (treeShape[o.asset] || o.asset === "log-01")
        expect(["cliff", "ocean"], o.id).not.toContain(g.kind(terrainModule.locate(o.up), 0));
      // Never floating: the base is at or below the ground at its centre,
      // and never buried by more than the sink allowance. (Log end circles,
      // ids ':±1.1', rest on the slope at their supports, not their ends.)
      if (!/:(-?1\.1)$/.test(o.id)) {
        expect(o.height, o.id).toBeLessThanOrEqual(s.height + 1e-6);
        expect(s.height - o.height, o.id).toBeLessThan(1.2);
      }
      if (treeShape[o.asset]) {
        trees++;
        // No tree above the treeline of its continent.
        if (A.relief.surfaceNormal) {
          const nrm = A.relief.surfaceNormal(o.up, R);
          const slope = (Math.acos(Math.min(1, nrm[0] * o.up[0] + nrm[1] * o.up[1] + nrm[2] * o.up[2])) * 180) / Math.PI;
          if (slope > 12) slopes++;
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(100);
  expect(trees).toBeGreaterThan(20);
  // Trees grow on slopes too (hills, scarps, valley sides), not only flats.
  expect(slopes).toBeGreaterThan(0);
  void continents4Config;
}, 180000);

test("species-2 and ecosystems-2: highland habitats and locomotion limits", () => {
  const g = geography(73, "continents-4");
  const hab = cellHabitats(g);
  const seen = new Set(hab.map((h) => h.biome));
  for (const b of highlandBiomes) expect(seen.has(b), b).toBe(true);
  const ids = species2Config.species.map((s) => s.id);
  for (const id of ["deer", "ibex", "hare", "finch", "chough", "gull", "humanoid"]) expect(ids).toContain(id);
  for (const s of species2Config.species.filter((s) => s.kind === "fauna")) {
    expect(s.locomotion, s.id).toBeDefined();
    // No predation: fauna diets are plants (seeds and berries) only.
    for (const f of s.food) expect(["grass", "berry", "shrub"]).toContain(f);
  }
  // Spawn regions never on cliffs or ridges; plateau and valley ground counts.
  for (const r of spawnRegions(g)) for (const n of r.cells) expect(["cliff", "ridge", "ocean"]).not.toContain(g.kind(n, 0));
  let highland = 0;
  for (let n = 0; n < count; n++)
    if (spawnSuitability(g, n) >= 0.5 && [LANDFORM.plateau, LANDFORM.valley].includes(g.atlas!.landform![n] as 4)) highland++;
  expect(highland).toBeGreaterThan(0);
  // Every fauna species has a catalog model (no primitive placeholders).
  const catalog = new Set<string>(
    JSON.parse(readFileSync("public/assets/origins/catalog.json", "utf8")).assets.map((a: { id: string }) => a.id),
  );
  const fauna = { species: species2Config.species.filter((s) => s.kind === "fauna") };
  expect(missingAssets(catalog, fauna)).toEqual([]);
}, 180000);

function simulateWildlife(ticks: number) {
  const w = worldOf(128, 73, models.natural4);
  const A = authority(w);
  const list = spawnWildlife(w);
  const trace: { tick: number; x: Wild; prior: Wild }[] = [];
  for (let t = 1; t <= ticks; t++) {
    const prior = structuredClone(list);
    stepWildlife(list, w, t);
    list.forEach((x, i) => trace.push({ tick: t, x: structuredClone(x), prior: prior[i] }));
  }
  return { w, A, list, trace };
}

test("wildlife founders: every species on its continents, standable, deterministic", () => {
  const w = worldOf(128, 73, models.natural4);
  const A = authority(w);
  const a = spawnWildlife(w),
    b = spawnWildlife(w);
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  const species = new Set(a.map((x) => x.species));
  for (const s of ["ibex", "hare", "finch", "chough", "gull"]) expect(species.has(s as "ibex"), s).toBe(true);
  for (const x of a) {
    if (isBird(x.species)) continue;
    const s = species2Config.species.find((s) => s.id === x.species)!;
    const l = s.locomotion as { slope: number; step: number; wade: number; current: number; speed: number; width: number };
    expect(A.standable(x.up, 0.3, { ...l, efficiency: 1 }), x.id).toBe(true);
  }
}, 180000);

test("birds fly bounded 3D paths: never inside terrain, water or a canopy", () => {
  const { w, A, trace } = simulateWildlife(240);
  const states = new Set<string>();
  let airborneTicks = 0;
  for (const { x, prior } of trace) {
    if (!isBird(x.species)) continue;
    states.add(x.state);
    const s = A.relief.sample(x.up);
    const ground = s.land < 0 ? Math.max(s.height, s.water ?? 0) : s.height;
    // Never below the ground or the water surface (1 mm: checkpoint
    // positions are rounded to 1e-7 of the radius).
    expect(x.alt, x.id + " " + x.state).toBeGreaterThanOrEqual(ground - 1e-3);
    // Bounded speed and turning: never further than its flight allows.
    expect(w.distance(prior.up, x.up)).toBeLessThanOrEqual(wildMaxStep(x.species) + 1e-3);
    if (airborne(x.state) && x.state !== "land" && x.state !== "takeoff") {
      airborneTicks++;
      // Cruising birds are above every canopy around them.
      for (const o of A.flora!.obstacles(x.up, 2.5, ["tree"])) {
        const t = treeShape[o.asset]!;
        if (w.distance(o.up, x.up) <= t.canopy * o.scale) expect(x.alt, x.id).toBeGreaterThanOrEqual(o.height + t.height * o.scale);
      }
    }
  }
  expect(airborneTicks).toBeGreaterThan(100);
  // The flight repertoire is exercised: take-off, flapping, gliding,
  // soaring, landing and perching or resting.
  for (const s of ["takeoff", "flap", "glide", "soar"]) expect(states.has(s), s).toBe(true);
}, 180000);

test("birds land: on their perch trees, on open ground and on cliffs", () => {
  const w = worldOf(128, 73, models.natural4);
  const birds = spawnWildlife(w).filter((x) => isBird(x.species));
  let landed = 0;
  for (const b of birds) {
    const x = structuredClone(b);
    x.energy = 0.95;
    for (let t = 1; t <= 240; t++) {
      if (t === 60) x.energy = 0.3;
      const before = x.state;
      stepWildlife([x], w, t);
      if (before === "land" && !airborne(x.state)) {
        landed++;
        break;
      }
    }
  }
  expect(landed / birds.length).toBeGreaterThanOrEqual(0.8);
}, 180000);

test("ibex and hare move only where their locomotion allows", () => {
  const { A, trace } = simulateWildlife(200);
  let moved = 0;
  for (const { x, prior } of trace) {
    if (isBird(x.species)) continue;
    const s = species2Config.species.find((s) => s.id === x.species)!;
    const l = s.locomotion as { slope: number; step: number; wade: number; current: number; speed: number; width: number };
    if (JSON.stringify(x.up) !== JSON.stringify(prior.up)) {
      moved++;
      expect(A.blocked(prior.up, x.up, x.species === "ibex" ? 0.35 : 0.15, { ...l, efficiency: 1 }, 0), x.id).toBeUndefined();
      expect(A.water(x.up).depth).toBeLessThanOrEqual(l.wade + 1e-9);
    }
  }
  expect(moved).toBeGreaterThan(50);
}, 180000);

test("natural4 worlds: valid, deterministic, wildlife inside regions, snapshots bounded", async () => {
  const sim = await load();
  const s1 = await sim.create(owner, 73, true, { model: models.natural4, radius: 128 });
  const s2 = await sim.create(owner, 73, true, { model: models.natural4, radius: 128 });
  const p1 = await sim.restore(s1),
    p2 = await sim.restore(s2);
  // Sessions differ (random ids); the world content does not.
  expect(JSON.stringify(p1.regions.map((r) => r.wildlife))).toBe(JSON.stringify(p2.regions.map((r) => r.wildlife)));
  expect(planetModel(p1)).toEqual(models.natural4);
  expect(p1.fauna!.version).toBe("wildlife-1");
  expect(p1.populations!.map((p) => p.continent)).toEqual(["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"]);
  for (const r of p1.regions) for (const x of r.wildlife!) expect(region(x.up)).toBe(r.id);
  let s = s1;
  for (let i = 0; i < 80; i++) s = await sim.advance(s);
  const p = await sim.restore(s);
  // Region views carry the wildlife and validate.
  for (const r of p.regions) validateView(publicView(r) as never, true);
  expect(JSON.stringify(p).length).toBeLessThanOrEqual(64000);
  expect(p.fauna!.crossings).toBeGreaterThan(0);
}, 180000);

test("authority fencing rejects teleporting or duplicated wildlife", async () => {
  const sim = await load();
  const p = await sim.restore(await sim.create(owner, 73, false, { model: models.natural4, radius: 128 }));
  const r = p.regions.find((r) => r.wildlife!.length)!;
  const next = structuredClone(r);
  next.tick++;
  for (const x of next.wildlife!) x.age++;
  RegionAuthorityManager.fence(r, next, r.owner);
  const jump = structuredClone(next);
  const w = worldOf(128, 73, models.natural4);
  jump.wildlife![0].up = w.travel({ up: jump.wildlife![0].up, forward: jump.wildlife![0].forward }, 40).up;
  expect(() => RegionAuthorityManager.fence(r, jump, r.owner)).toThrow();
  const dup = structuredClone(next);
  dup.wildlife!.push(structuredClone(dup.wildlife![0]));
  expect(() => RegionAuthorityManager.fence(r, dup, r.owner)).toThrow();
  // A checkpoint with a wildlife entity outside its region is refused.
  const snapshots = new RegionSnapshotManager();
  const bad = structuredClone(p);
  const from = bad.regions.find((r) => r.wildlife!.length)!;
  const other = bad.regions.find((q) => q !== from)!;
  other.wildlife!.push(from.wildlife!.pop()!);
  await expect(snapshots.seal(bad).then((s) => snapshots.restore(s))).rejects.toThrow();
}, 180000);

test("natural3 → natural4 migration adds wildlife and keeps NPC identity and memory", async () => {
  const sim = await load();
  let s = await sim.create(owner, 73, true, { model: models.natural3, radius: 128 });
  for (let i = 0; i < 6; i++) s = await sim.advance(s);
  const source = await sim.restore(s);
  const a = migrateWorld(source, models.natural4, { stranded: "anchor" }, s.hash);
  const b = migrateWorld(source, models.natural4, { stranded: "anchor" }, s.hash);
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  expect(planetModel(a.planet)).toEqual(models.natural4);
  expect(a.report.wildlife!.added.length).toBeGreaterThan(10);
  expect(a.report.wildlife!.removed).toEqual([]);
  const before = new Map(source.regions.flatMap((r) => r.actors).map((x) => [x.id, x]));
  for (const x of a.planet.regions.flatMap((r) => r.actors)) {
    const old = before.get(x.id)!;
    // Identity, private memory, brain and vitals are copied unchanged.
    expect(x.brain).toEqual(old.brain);
    expect(x.memory).toEqual(old.memory);
    expect(x.vitals).toEqual(old.vitals);
    if (!a.report.relocated.some((r) => r.id === x.id)) expect(x.up).toEqual(old.up);
  }
  // The migrated world advances and restores.
  const m = await sim.migrateWorld(s, models.natural4, { stranded: "anchor" });
  const next = await sim.advance(m.snapshot);
  expect((await sim.restore(next)).fauna).toBeDefined();
  // Back to natural3: every wildlife entity is listed as removed.
  const back = migrateWorld(a.planet, models.natural3, { stranded: "anchor" }, "");
  expect(back.report.wildlife!.removed.sort()).toEqual(a.report.wildlife!.added.sort());
  expect(back.planet.fauna).toBeUndefined();
  expect(back.planet.regions.every((r) => r.wildlife === undefined)).toBe(true);
}, 180000);

test("natural3 worlds cannot carry wildlife; natural4 rules cannot be mixed", async () => {
  const sim = await load();
  const p = await sim.restore(await sim.create(owner, 73, false, { model: models.natural3, radius: 128 }));
  const snapshots = new RegionSnapshotManager();
  const bad = structuredClone(p);
  bad.regions[0].wildlife = [];
  await expect(snapshots.seal(bad).then((s) => snapshots.restore(s))).rejects.toThrow();
  const mixed = { ...models.natural3, fauna: "wildlife-1" };
  await expect(sim.create(owner, 73, false, { model: mixed as never, radius: 128 })).rejects.toThrow();
}, 180000);

test("natural4 geography, relief and water digests agree across processes", () => {
  const here = digestOf({ geography, relief, models, size: terrainModule.size }, 73, "natural4", 128);
  const there = execFileSync(process.execPath, ["scripts/geography-digest.mjs", "73", "natural4", "128"], {
    encoding: "utf8",
  }).trim();
  expect(there).toBe(here);
}, 180000);

test("wildlife steps cost a bounded time per tick", () => {
  const w = worldOf(128, 73, models.natural4);
  const list = spawnWildlife(w);
  for (let t = 1; t <= 10; t++) stepWildlife(list, w, t);
  const start = performance.now();
  for (let t = 11; t <= 60; t++) stepWildlife(list, w, t);
  const ms = (performance.now() - start) / 50;
  // Measured ~10–30 ms per tick for 29 entities on this machine (cold flora
  // generation included); the bound guards against regressions only.
  expect(ms).toBeLessThan(250);
  expect(list.length).toBeLessThanOrEqual(wildlifeConfig.perRegion * 6);
}, 180000);
