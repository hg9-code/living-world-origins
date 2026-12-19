// Phase 12A.1R.2-OPT.4R: three continents (continents-3), independent
// ecosystems (ecosystems-1), species distribution (species-1), spawn
// suitability and the natural3 world (creation, checkpoints, migration).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { authority, models, worldOf } from "../src/biosphere/authority";
import { characterShape } from "../src/biosphere/body";
import {
  continentIds,
  continentRecords,
  continents3,
  continents3Config,
  HYDRO,
  MOUNTAINS,
  PLAINS,
} from "../src/biosphere/continents3";
import {
  continentAt,
  continentOfRegion,
  ecosystemsConfig,
  ecosystemSummary,
  habitatAt,
  missingAssets,
  spawnPoint,
  spawnRegions,
  speciesAt,
  speciesConfig,
  speciesDistribution,
} from "../src/biosphere/ecosystems";
import { geography } from "../src/biosphere/geography";
import { relief } from "../src/biosphere/relief";
import { adjacent, decode, locate, point, size } from "../src/biosphere/terrain";
import * as terrainModule from "../src/biosphere/terrain";
import { engine } from "../src/host/engine";
import { faces, region, type V } from "../src/planet/geometry";
import { RegionSnapshotManager, planetModel } from "../src/planet/state";
import { migrateWorld } from "../src/planet/world-migration";
import { digest } from "../src/peer/wire";
import { digestOf } from "../scripts/geography-digest.mjs";

const load = () => engine(readFileSync("public/models/q1.json", "utf8"));
const owner = "11111111-2222-4333-8444-555555555555";
const count = faces.length * size * size;
const seeds = [73, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const atlasOf = (seed: number) => geography(seed, "continents-3").atlas!;

test("exactly three major continents with stable ids and their target land shares", () => {
  for (const seed of seeds) {
    const a = atlasOf(seed);
    expect(a.valid, "seed " + seed).toBe(true);
    // Landmasses: components of land cells. Major = at least 5 % of land.
    const area = new Map<number, { owner: number; area: number }>();
    let land = 0;
    for (let n = 0; n < count; n++) {
      if (a.continent[n] < 0) continue;
      land += a.area[n];
      const c = area.get(a.landmass[n]) ?? { owner: a.continent[n], area: 0 };
      // A landmass never mixes continents (that would be a land bridge).
      expect(c.owner).toBe(a.continent[n]);
      c.area += a.area[n];
      area.set(a.landmass[n], c);
    }
    const major = [...area.values()].filter((c) => c.area >= 0.05 * land);
    expect(major.length, "seed " + seed).toBe(3);
    expect(major.map((c) => c.owner).sort()).toEqual([0, 1, 2]);
    // Minor islands exist only as minor landmasses.
    expect([...area.values()].filter((c) => c.area < 0.05 * land).every((c) => c.area < 0.02 * land)).toBe(true);
    expect(a.continents.map((c) => c.id)).toEqual([...continentIds]);
    a.continents.forEach((c, i) => {
      expect(Math.abs(c.landShare - continents3Config.profiles[i].landShare)).toBeLessThan(0.02);
      expect(c.major / c.area).toBeGreaterThan(0.85);
    });
  }
}, 60000);

test("global terrain distribution: 60 % ocean, 20 % mountains/hills, 20 % plains (by area)", () => {
  for (const seed of seeds) {
    const a = atlasOf(seed);
    let ocean = 0,
      mountains = 0,
      plains = 0;
    for (let n = 0; n < count; n++) {
      if (a.terrain[n] === MOUNTAINS) mountains += a.area[n];
      else if (a.terrain[n] === PLAINS) plains += a.area[n];
      else ocean += a.area[n];
    }
    expect(Math.abs(ocean - 0.6), "ocean " + seed).toBeLessThan(0.005);
    expect(Math.abs(mountains - 0.2), "mountains " + seed).toBeLessThan(0.005);
    expect(Math.abs(plains - 0.2), "plains " + seed).toBeLessThan(0.005);
    expect(a.ocean).toBeCloseTo(ocean, 9);
    // Lakes are inland water, part of the 60 % water share and small.
    expect(a.lakes).toBeLessThan(0.01);
    // Every continent has both coherent mountains and lowlands.
    for (const c of a.continents) {
      expect(c.mountains).toBeGreaterThan(0.1);
      expect(c.plains).toBeGreaterThan(0.1);
    }
  }
}, 60000);

test("continents stay separated by ocean: no land within two cells, no bridge on the continuous field", () => {
  for (const seed of seeds) {
    const a = atlasOf(seed);
    for (let n = 0; n < count; n++) {
      if (a.continent[n] < 0) continue;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const m = locate(point(n, dx, dy));
          if (a.continent[m] >= 0) expect(a.continent[m]).toBe(a.continent[n]);
        }
    }
    // Along every great circle between two continent centres, the
    // continuous field passes through ocean before the continent changes.
    const C = a.continents;
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++) {
        let last: string | null = C[i].id,
          sea = false;
        for (let k = 0; k <= 2000; k++) {
          const t = k / 2000;
          const v: V = [
            C[i].centre[0] * (1 - t) + C[j].centre[0] * t,
            C[i].centre[1] * (1 - t) + C[j].centre[1] * t,
            C[i].centre[2] * (1 - t) + C[j].centre[2] * t,
          ];
          const c = a.continentAt(v);
          if (c === null) sea = true;
          else if (c !== last) {
            expect(sea, `${seed} ${C[i].id}→${C[j].id}`).toBe(true);
            last = c;
            sea = false;
          }
        }
      }
  }
}, 60000);

test("continent ids are deterministic and agree with the cells and the continuous field", () => {
  const a = continents3(73).atlas,
    b = continents3(73).atlas;
  expect(Array.from(a.continent)).toEqual(Array.from(b.continent));
  expect(Array.from(a.hydro)).toEqual(Array.from(b.hydro));
  expect(continentRecords(a)).toEqual(continentRecords(b));
  expect(continentRecords(a)).not.toEqual(continentRecords(continents3(74).atlas));
  const g = geography(73, "continents-3");
  for (let n = 0; n < count; n++) {
    const c = a.continent[n];
    expect(g.atlas!.continentAt(point(n))).toBe(c < 0 ? null : continentIds[c]);
    expect(continentAt(g, point(n))).toBe(c < 0 ? null : continentIds[c]);
  }
}, 60000);

test("geography, relief and atlas digests agree across processes (natural3)", () => {
  const here = digestOf({ geography, relief, models, size: terrainModule.size }, 73, "natural3", 128);
  const run = () =>
    execFileSync(process.execPath, ["scripts/geography-digest.mjs", "73", "natural3", "128"], {
      encoding: "utf8",
    }).trim();
  expect(run()).toBe(here);
}, 60000);

test("river networks drain each continent to the sea through its own basins", () => {
  for (const seed of seeds) {
    const g = geography(seed, "continents-3"),
      a = g.atlas!;
    for (let n = 0; n < count; n++) {
      if (!(a.hydro[n] & HYDRO.river)) continue;
      const c = a.continent[n];
      expect(c).toBeGreaterThanOrEqual(0);
      // Downstream: flow grows, the continent never changes, and the
      // chain ends in water (the sea or a lake) within the cell count.
      let m = n,
        steps = 0;
      while (a.down[m] >= 0 && g.kind(a.down[m], 0) !== "ocean") {
        // Accumulated flow: 1 + Σ upstream × (0.9–1.1) jitter.
        expect(a.flow[a.down[m]]).toBeGreaterThan(0.9 * a.flow[m]);
        m = a.down[m];
        expect(a.continent[m]).toBe(c);
        expect(++steps).toBeLessThan(count);
      }
      expect(g.kind(a.down[m], 0)).toBe("ocean");
      expect(a.hydro[m] & HYDRO.river ? a.hydro[m] & HYDRO.mouth : HYDRO.mouth).toBeTruthy();
    }
    for (const c of a.continents) {
      expect(c.rivers.basins, c.id + " " + seed).toBeGreaterThanOrEqual(3);
      expect(c.rivers.main).toBeGreaterThan(0);
      expect(c.rivers.headwaters).toBeGreaterThan(0);
      expect(c.rivers.mouths).toBeGreaterThan(0);
    }
    // Headwaters (river sources) lie mostly in or next to mountains/hills.
    let high = 0,
      heads = 0;
    for (let n = 0; n < count; n++)
      if (a.hydro[n] & HYDRO.headwater) {
        heads++;
        if ([n, ...adjacent(n)].some((m) => a.terrain[m] === MOUNTAINS)) high++;
      }
    expect(high / heads).toBeGreaterThan(0.8);
    // Waterfalls and rapids are river reaches, never wadeable fords.
    for (let n = 0; n < count; n++)
      if (a.hydro[n] & (HYDRO.rapids | HYDRO.waterfall)) {
        expect(a.hydro[n] & HYDRO.river).toBeTruthy();
        expect(g.kind(n, 0)).toBe("deep");
      }
  }
}, 60000);

test("continental ecosystems differ through their configured environmental rules", () => {
  const P = continents3Config.profiles;
  for (const key of ["rainfall", "ridgeFrequency", "hillAmplitude", "riverFlow"] as const)
    expect(new Set(P.map((p) => p[key])).size).toBe(3);
  expect(new Set(Object.values(ecosystemsConfig.continents).map((c) => c.temperatureC)).size).toBe(3);
  for (const seed of seeds) {
    const a = atlasOf(seed);
    const [A, B, C] = a.continents;
    // Rugged C > ranges of A > rolling B; forests A and C; grassland B.
    expect(C.mountains).toBeGreaterThan(B.mountains);
    expect(A.mountains).toBeGreaterThan(B.mountains);
    expect(A.forest).toBeGreaterThan(B.forest);
    expect(C.forest).toBeGreaterThan(B.forest);
    expect(B.grassland).toBeGreaterThan(A.grassland);
    expect(B.grassland).toBeGreaterThan(C.grassland);
    // Rapids and waterfalls: more per land area on rugged C than rolling B.
    const falls = (c: typeof A) => (c.rivers.waterfalls + c.rivers.rapids) / c.area;
    expect(falls(C)).toBeGreaterThan(falls(B));
    const eco = ecosystemSummary(geography(seed, "continents-3"));
    expect(eco[1].biomes.grassland ?? 0).toBeGreaterThan(eco[2].biomes.grassland ?? 0);
    expect(eco[2].hazards.rockfall ?? 0).toBeGreaterThan(eco[1].hazards.rockfall ?? 0);
  }
}, 60000);

test("species-1 definitions and distribution are valid and plant-only", () => {
  const species = speciesConfig.species;
  const ids = new Set(species.map((s) => s.id));
  expect(ids.size).toBe(species.length);
  const flora = new Set(species.filter((s) => s.kind === "flora").map((s) => s.id));
  for (const s of species) {
    expect(s.continents.length).toBeGreaterThan(0);
    expect(s.continents.every((c) => continentIds.includes(c))).toBe(true);
    // Non-lethal, plant-only world: every food source is a plant species.
    expect(s.food.every((f) => flora.has(f)), s.id).toBe(true);
    expect(s.populationLimit).toBeGreaterThan(0);
  }
  expect(species.find((s) => s.id === "humanoid")!.continents).toEqual([...continentIds]);
  const catalog = new Set<string>(
    JSON.parse(readFileSync("public/assets/origins/catalog.json", "utf8")).assets.map((x: { id: string }) => x.id),
  );
  // Referenced models exist; animals without a model are reported.
  for (const s of species) for (const x of s.assets) expect(catalog.has(x), x).toBe(true);
  expect(missingAssets(catalog).map((m) => m.species).sort()).toEqual(["deer", "hare", "ibex"]);
  for (const seed of [73, 1, 2]) {
    const g = geography(seed, "continents-3");
    for (const d of speciesDistribution(g))
      for (const c of d.continents)
        if (c.present) expect(c.cells, `${seed} ${d.id} ${c.continent}`).toBeGreaterThan(5);
        else expect(c.cells).toBe(0);
    // speciesAt never lists a species outside its continents.
    for (let n = 0; n < count; n += 7) {
      const c = g.atlas!.continent[n];
      for (const s of speciesAt(g, n))
        expect(species.find((x) => x.id === s)!.continents).toContain(continentIds[c]);
    }
  }
}, 60000);

test("each continent has a suitable spawn region where a body can stand at every radius", () => {
  for (const seed of [73, 1, 2, 3]) {
    const g = geography(seed, "continents-3");
    const regions = spawnRegions(g);
    expect(regions.map((r) => r.continent)).toEqual([...continentIds]);
    for (const r of regions) {
      expect(r.score).toBeGreaterThanOrEqual(0.5);
      expect(g.atlas!.major[r.cell]).toBe(1);
      expect(continentIds[g.atlas!.continent[r.cell]]).toBe(r.continent);
      const h = habitatAt(g, r.up);
      expect(h.hazards).toEqual([]);
      expect(["grass", "forest"]).toContain(h.kind);
      // The region is a cell set: a body finds a standable point in it at
      // every radius (trunk density and relief scale with R).
      for (const R of [32, 128, 512]) {
        const A = authority(worldOf(R, seed, models.natural3));
        const v = spawnPoint(r, (u) => A.standable(u, 0.4));
        expect(v, `${seed} ${r.continent} R${R}`).toBeDefined();
        expect(r.cells).toContain(locate(v!));
      }
    }
  }
}, 60000);

test("cross-face geography is continuous and continents ignore cube-face edges", () => {
  const g = geography(73, "continents-3"),
    a = g.atlas!;
  // Points on cube edges: elevation, coast and continent agree on both sides.
  let checked = 0;
  for (let n = 0; n < count; n++) {
    const { x, y } = decode(n);
    if (Math.abs(x) !== 16 && Math.abs(y) !== 16) continue;
    const c = point(n, x === 16 ? 0.5 : x === -16 ? -0.5 : 0, y === 16 ? 0.5 : y === -16 ? -0.5 : 0);
    const off = (e: number): V => [c[0] * (1 + e), c[1] * (1 - e), c[2] * (1 + 0.5 * e)];
    const p = off(1e-7),
      q = off(-1e-7);
    if (region(p) === region(q)) continue;
    checked++;
    const ep = g.elevation!(p),
      eq = g.elevation!(q);
    expect(Math.abs(ep.height - eq.height)).toBeLessThan(1e-3);
    expect(Math.abs(ep.coast - eq.coast)).toBeLessThan(1e-3);
    if (Math.abs(ep.coast) > 1e-3) expect(a.continentAt(p)).toBe(a.continentAt(q));
  }
  expect(checked).toBeGreaterThan(50);
  // Every continent spans several cube faces.
  for (const seed of seeds) for (const c of atlasOf(seed).continents) expect(c.faces.length).toBeGreaterThanOrEqual(2);
  // Coast cell-edges are not concentrated on cube-face edges.
  let coast = 0,
    coastOnEdge = 0,
    links = 0,
    linksOnEdge = 0;
  for (let n = 0; n < count; n++)
    for (const m of adjacent(n)) {
      if (m < n) continue;
      const edge = region(point(n)) !== region(point(m));
      links++;
      if (edge) linksOnEdge++;
      if ((a.continent[n] < 0) !== (a.continent[m] < 0)) {
        coast++;
        if (edge) coastOnEdge++;
      }
    }
  expect(coastOnEdge / coast).toBeLessThan(2.5 * (linksOnEdge / links));
  // continentOfRegion: shares of a face sum to one; a continent can span
  // several regions and a region several continents.
  let multi = 0;
  for (const f of faces) {
    const s = continentOfRegion(g, f);
    expect(Object.values(s).reduce((x, y) => x + y, 0)).toBeCloseTo(1, 9);
    if (continentIds.filter((id) => s[id] > 0.02).length >= 2) multi++;
  }
  expect(multi).toBeGreaterThan(0);
}, 60000);

test("natural3 worlds start valid at every radius and record their continents", async () => {
  const sim = await load();
  for (const radius of [32, 128, 512]) {
    const s = await sim.create(owner, 73, true, { model: models.natural3, radius });
    const p = await sim.restore(s);
    expect(p.version).toBe(2);
    expect(p.world).toEqual(models.natural3);
    expect(p.continents).toEqual(continentRecords(geography(73, "continents-3").atlas!));
    const A = authority(worldOf(radius, 73, models.natural3));
    for (const r of p.regions) {
      for (const patch of r.patches) expect(A.standable(patch.up, 0.3)).toBe(true);
      for (const a of r.actors)
        expect(A.standable(a.up, characterShape(a.id).radius), a.id + " R" + radius).toBe(true);
    }
  }
  // NPCs start without planetary knowledge: same memories as a natural2
  // world, and nothing names a continent.
  const n3 = await sim.restore(await sim.create(owner, 73, true, { model: models.natural3, radius: 128 }));
  const n2 = await sim.restore(await sim.create(owner, 73, true, { model: models.natural2, radius: 128 }));
  const memories = (p: typeof n3) => p.regions.flatMap((r) => r.actors.map((a) => [a.id, a.memory]));
  expect(memories(n3)).toEqual(memories(n2));
  expect(JSON.stringify(n3.regions)).not.toMatch(/CONTINENT/);
  expect(JSON.stringify(n3.life)).not.toMatch(/CONTINENT/);
}, 120000);

test("natural3 NPCs never end a tick in deep water or inside a proxy", async () => {
  const sim = await load();
  let s = await sim.create(owner, 73, true, { model: models.natural3, radius: 128 });
  const w = worldOf(128, 73, models.natural3);
  const A = authority(w);
  for (let t = 0; t < 60; t++) {
    s = await sim.advance(s);
    const p = await sim.restore(s);
    for (const r of p.regions)
      for (const a of r.actors) {
        if (a.vitals.health <= 0) continue;
        for (const o of A.flora!.obstacles(a.up, 3)) expect(w.distance(o.up, a.up)).toBeGreaterThan(o.radius);
        expect(A.depth(a.up)).toBeLessThanOrEqual(0.5 + 1e-9);
      }
  }
}, 120000);

test("checkpoints with forged or missing continent records are rejected", async () => {
  const sim = await load();
  const s = await sim.create(owner, 73, true, { model: models.natural3, radius: 128 });
  const p = await sim.restore(s);
  const seal = async (x: typeof p) => {
    await expect(new RegionSnapshotManager().seal(x)).rejects.toThrow();
    const data = JSON.stringify(x);
    return { data, hash: await digest(data) };
  };
  const relabel = structuredClone(p);
  [relabel.continents![0].id, relabel.continents![1].id] = [relabel.continents![1].id, relabel.continents![0].id];
  await expect(sim.restore(await seal(relabel))).rejects.toThrow();
  const moved = structuredClone(p);
  moved.continents![2].centre[0] += 1;
  await expect(sim.restore(await seal(moved))).rejects.toThrow();
  const missing = structuredClone(p);
  delete missing.continents;
  await expect(sim.restore(await seal(missing))).rejects.toThrow();
  // A natural2 world may not carry continents, nor natural3 rules lose
  // their ecosystem and species rules.
  const n2 = await sim.restore(await sim.create(owner, 73, true, { model: models.natural2, radius: 128 }));
  const extra = structuredClone(n2);
  extra.continents = p.continents;
  await expect(sim.restore(await seal(extra))).rejects.toThrow();
  const bare = structuredClone(p);
  bare.world = { geography: "continents-3", terrain: "relief-2", collision: "trunks-2" };
  await expect(sim.restore(await seal(bare))).rejects.toThrow();
  expect((await sim.restore(s)).continents).toEqual(p.continents);
}, 60000);

test("legacy and natural2 worlds migrate to natural3 explicitly, keeping identity and memory", async () => {
  const sim = await load();
  const actors = (q: { regions: { actors: { id: string }[] }[] }) =>
    new Map(q.regions.flatMap((r) => r.actors).map((x) => [x.id, x]));
  for (const from of [undefined, models.natural2]) {
    let s = await sim.create(owner, 73, true, from ? { model: from, radius: 128 } : {});
    for (let i = 0; i < 6; i++) s = await sim.advance(s);
    const source = await sim.restore(s);
    const frozen = JSON.stringify(source);
    const policy = { stranded: "anchor" as const, radius: 128 };
    const a = migrateWorld(source, models.natural3, policy, s.hash);
    expect(JSON.stringify(source)).toBe(frozen);
    expect(JSON.stringify(a)).toBe(JSON.stringify(migrateWorld(source, models.natural3, policy, s.hash)));
    expect(planetModel(a.planet)).toEqual(models.natural3);
    expect(a.planet.continents!.map((c) => c.id)).toEqual([...continentIds]);
    expect(a.report.notes.some((x) => x.startsWith("Continents recorded"))).toBe(true);
    // Nothing deleted or silently moved: every actor accounted for.
    const before = actors(source),
      after = actors(a.planet);
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [id, x] of before) {
      const y = after.get(id)! as typeof x & Record<string, unknown>;
      const z = x as typeof x & Record<string, unknown>;
      for (const k of ["memory", "brain", "vitals", "policy", "age"]) expect(y[k]).toEqual(z[k]);
      const moved = JSON.stringify(y.up) !== JSON.stringify(z.up);
      expect(moved).toBe(a.report.relocated.some((r) => r.id === id));
    }
    expect(a.report.unchanged.length + a.report.relocated.length + a.report.stranded.length).toBe(a.report.actors);
    const m = await sim.migrateWorld(s, models.natural3, policy);
    let t = m.snapshot;
    for (let i = 0; i < 3; i++) t = await sim.advance(t);
    expect((await sim.restore(t)).continents).toEqual(a.planet.continents);
  }
  // natural3 → natural2 drops the record (and says so).
  const s3 = await sim.create(owner, 73, true, { model: models.natural3, radius: 128 });
  const back = migrateWorld(await sim.restore(s3), models.natural2, { stranded: "anchor" });
  expect(back.planet.continents).toBeUndefined();
  expect(back.report.notes).toContain("Continent record removed: the target geography has no continents-3 atlas.");
}, 120000);
