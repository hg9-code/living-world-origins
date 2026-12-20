// Phase 12A.1R.2-OPT.4R.4-M1: wildlife query equivalence (exact-disc
// collision and tree queries), continents-5 plateaus, trunks-4 alpine
// vegetation, founders-1 continental populations (spawn safety, identity,
// checkpoints, determinism) and natural4 ⇄ natural5 migration.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { authority, floraOf, models, natural4Model, natural5Model, validModel, worldOf } from "../src/biosphere/authority";
import { continentIds, LANDFORM, MOUNTAINS } from "../src/biosphere/continents3";
import { habitatAt } from "../src/biosphere/ecosystems";
import { alpineAssets, footprint, sharedFlora } from "../src/biosphere/flora";
import { founderIds, founderSites, foundersConfig } from "../src/biosphere/founders";
import { geography } from "../src/biosphere/geography";
import { locate } from "../src/biosphere/terrain";
import { engine } from "../src/host/engine";
import { faces, normal, region, type V } from "../src/planet/geometry";
import { RegionSnapshotManager } from "../src/planet/state";
import { migrateWorld } from "../src/planet/world-migration";
import { pinned } from "../src/workers/protocol";

const load = () => engine(readFileSync("public/models/q1.json", "utf8"));
const owner = "11111111-2222-4333-8444-555555555555";
const R = 128;
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

/** Deterministic directions spread over the land of a world. */
function landPoints(seed: number, n: number) {
  const g = geography(seed, natural4Model.geography);
  const out: V[] = [];
  let k = 0;
  while (out.length < n && k < 50 * n) {
    k++;
    const v = normal([Math.sin(k * 12.9898) * 2 - 1, Math.sin(k * 78.233) * 2 - 1, Math.sin(k * 37.719) * 2 - 1]);
    if (g.atlas!.continent[locate(v)] >= 0) out.push(v);
  }
  return out;
}

test("exact-disc solids give the same first collision as obstacles", () => {
  const w = worldOf(R, 73, natural4Model);
  const f = floraOf(w)!;
  let hits = 0;
  for (const v of landPoints(73, 160))
    for (const radius of [0.21, 0.275, 0.4]) {
      const a = f.obstacles(v, radius + 1.5).filter((o) => w.distance(o.up, v) < o.radius + radius);
      const b = f.solids(v, radius + 2).filter((o) => w.distance(o.up, v) < o.radius + radius);
      // Every touching proxy, in the same order: the first hit is identical.
      expect(b.map((o) => o.id)).toEqual(a.map((o) => o.id));
      hits += a.length;
    }
  expect(hits).toBeGreaterThan(0);
}, 120_000);

test("trees() equals the obstacle trees whose base is within the distance", () => {
  const w = worldOf(R, 73, natural4Model);
  const f = floraOf(w)!;
  let n = 0;
  for (const v of landPoints(73, 120)) {
    const metres = 2.6;
    const a = f
      .obstacles(v, metres, ["tree"])
      .filter((o) => region(o.up) === region(v) && Math.acos(Math.min(1, o.up[0] * v[0] + o.up[1] * v[1] + o.up[2] * v[2])) * R <= metres)
      .map((o) => o.id);
    const b = f.trees(v, metres).map((t) => t.id);
    expect(b).toEqual(a);
    n += a.length;
  }
  expect(n).toBeGreaterThan(0);
}, 120_000);

test("continents-5 broadens CONTINENT_B plateaus and keeps layout, split, A and C", () => {
  for (const seed of [73, 1]) {
    const a4 = geography(seed, "continents-4").atlas!;
    const a5 = geography(seed, "continents-5").atlas!;
    expect(a5.valid).toBe(true);
    expect(Array.from(a5.continent)).toEqual(Array.from(a4.continent));
    expect(Array.from(a5.terrain)).toEqual(Array.from(a4.terrain));
    expect([a5.ocean, a5.mountains, a5.plains]).toEqual([a4.ocean, a4.mountains, a4.plains]);
    const b4 = a4.continents[1].highlands!,
      b5 = a5.continents[1].highlands!;
    expect(b5.plateau).toBeGreaterThan(2.5 * b4.plateau);
    expect(b5.plateaus).toBeGreaterThan(b4.plateaus);
    expect(b5.plateauStyles.grassland).toBeGreaterThan(b4.plateauStyles.grassland);
    // Plateaus stay inside the mountains/hills class.
    for (let n = 0; n < a5.landform!.length; n++)
      if (a5.landform![n] === LANDFORM.plateau) expect(a5.terrain[n]).toBe(MOUNTAINS);
    for (const i of [0, 2]) expect(a5.continents[i].highlands).toEqual(a4.continents[i].highlands);
  }
}, 240_000);

test("trunks-4 alpine plants: real catalog GLBs, slope-aware, grounded, never in older rules", () => {
  const catalog = JSON.parse(readFileSync("public/assets/origins/catalog.json", "utf8"));
  for (const id of alpineAssets) {
    const a = catalog.assets.find((x: { id: string }) => x.id === id);
    expect(a, id).toBeTruthy();
    expect(Object.keys(a.lod).sort()).toEqual(["high", "low", "medium"]);
    expect(a.license).toBe("CC0-1.0");
    expect(footprint[id as keyof typeof footprint]).toBeUndefined();
  }
  const f5 = sharedFlora(73, R, "continents-5", "relief-3", "trunks-4");
  const f4 = sharedFlora(73, R, "continents-4", "relief-3", "trunks-3");
  const ground = f5.relief;
  const g = geography(73, "continents-5");
  const A5 = authority(worldOf(R, 73, natural5Model));
  let alpine = 0;
  for (const face of faces) {
    const list = f5.within(face, -1, 1, -1, 1, ["alpine"]);
    for (const p of list) {
      expect(alpineAssets).toContain(p.asset);
      const s = ground.sample(p.up);
      // The base is the lowest support sample: never above the ground.
      expect(p.height).toBeLessThanOrEqual(s.height + 1e-9);
      expect(s.land).toBeGreaterThanOrEqual(0.12);
      // Dry ground (relief-3 water surfaces included); never ice or cliffs.
      expect(A5.depth(p.up)).toBe(0);
      expect(["ice", "cold", "cliff"]).not.toContain(g.kind(locate(p.up), 0));
      alpine++;
    }
    expect(f4.within(face, -1, 1, -1, 1, ["alpine"])).toEqual([]);
  }
  expect(alpine).toBeGreaterThan(1000);
}, 300_000);

test("founders-1 places a safe founder group on each continent, in its own region", () => {
  const sites = founderSites(73, R, natural5Model);
  expect(sites.map((s) => s.continent)).toEqual([...continentIds]);
  expect(new Set(sites.map((s) => s.face)).size).toBe(3);
  const w = worldOf(R, 73, natural5Model);
  const A = authority(w);
  const g = geography(73, natural5Model.geography);
  for (const s of sites) {
    expect(region(s.up)).toBe(s.face);
    expect(s.slopeDeg).toBeLessThanOrEqual(foundersConfig.maxSlope);
    expect(s.reachable).toBeGreaterThanOrEqual(foundersConfig.reachableShare);
    expect(s.founders.length).toBe(foundersConfig.founders[s.continent]);
    expect(habitatAt(g, s.up).continent).toBe(s.continent);
    expect(A.depth(s.up)).toBe(0);
    for (const f of s.founders) {
      expect(region(f.up)).toBe(s.face);
      expect(A.standable(f.up, 0.275)).toBe(true);
      expect(A.blocked(s.up, f.up, 0.275)).toBeUndefined();
    }
  }
  // The highland continent settles a plateau.
  const b = sites.find((s) => s.continent === foundersConfig.highland)!;
  expect(b.plateau).toBe(true);
  expect(g.atlas!.landform![locate(b.up)]).toBe(LANDFORM.plateau);
  expect(() => founderSites(73, 32, natural5Model)).toThrow(/radius of at least 128/);
}, 120_000);

test("natural5 world: founders on A, B and C with minds, checkpoints and deterministic replay", async () => {
  const sim = await load();
  const run = async () => {
    let s = await sim.create(owner, 73, false, { model: models.natural5, radius: R });
    const start = await sim.restore(s);
    for (let i = 0; i < 30; i++) s = await sim.advance(s);
    return { start, end: await sim.restore(s) };
  };
  const a = await run(),
    b = await run();
  const strip = (p: Record<string, unknown>) => ({ ...p, session: "" });
  expect(digest(strip(a.end))).toBe(digest(strip(b.end)));
  const ids = founderIds(founderSites(73, R, natural5Model));
  expect(ids.length).toBe(6);
  const founders = a.start.regions.flatMap((r) => r.actors.filter((x) => x.id.startsWith("Kin-")));
  expect(founders.map((x) => x.id).sort()).toEqual(ids);
  expect(founders.every((x) => x.brain && x.policy === pinned)).toBe(true);
  for (const q of a.start.populations!) expect(q.founders.some((id) => id.startsWith("Kin-" + q.continent.slice(-1)))).toBe(true);
  // No teleport: every founder moves at most walking speed per tick.
  const end = new Map(a.end.regions.flatMap((r) => r.actors).map((x) => [x.id, x]));
  const w = worldOf(R, 73, natural5Model);
  for (const f of founders) expect(w.distance(f.up, end.get(f.id)!.up)).toBeLessThanOrEqual(30 * 1.6 + 1e-6);
  // Checkpoint round trip: sealed, restored, byte-identical.
  const m = new RegionSnapshotManager();
  const sealed = await m.seal(a.end);
  expect(JSON.stringify(await m.restore(sealed))).toBe(JSON.stringify(a.end));
  expect(sealed.data.length).toBeLessThanOrEqual(64000);
}, 240_000);

test("natural5 rules exist only as a whole; natural4 is unchanged", () => {
  expect(validModel(natural5Model)).toBe(true);
  expect(validModel({ ...natural4Model, population: "founders-1" })).toBe(false);
  expect(validModel({ ...natural5Model, population: undefined })).toBe(false);
  expect(validModel({ ...natural4Model, collision: "trunks-4" })).toBe(false);
  expect(validModel({ ...natural4Model, geography: "continents-5" })).toBe(false);
  expect(natural4Model).toEqual({
    geography: "continents-4",
    terrain: "relief-3",
    collision: "trunks-3",
    ecosystem: "ecosystems-2",
    species: "species-2",
    fauna: "wildlife-1",
  });
});

test("natural4 → natural5 migration adds founders and preserves every NPC and animal", async () => {
  const sim = await load();
  let s = await sim.create(owner, 73, true, { model: models.natural4, radius: R });
  for (let i = 0; i < 8; i++) s = await sim.advance(s);
  const before = await sim.restore(s);
  const frozen = JSON.stringify(before);
  const { planet, report } = migrateWorld(before, natural5Model);
  expect(JSON.stringify(before)).toBe(frozen); // source untouched
  const actors = (p: typeof planet) => p.regions.flatMap((r) => r.actors);
  for (const a of actors(before)) {
    const b = actors(planet).find((x) => x.id === a.id)!;
    expect(b.memory).toEqual(a.memory);
    expect(b.brain).toEqual(a.brain);
    expect(b.vitals).toEqual(a.vitals);
  }
  expect(report.founders!.added.sort()).toEqual(founderIds(founderSites(73, R, natural5Model)));
  expect(planet.life!.births).toBe(before.life!.births);
  for (const id of report.founders!.added) expect(planet.life!.genes[id]).toBeTruthy();
  const wild = (p: typeof planet) => p.regions.flatMap((r) => r.wildlife!.map((x) => x.id)).sort();
  expect(wild(planet)).toEqual(wild(before));
  // Deterministic: the same input gives the same output.
  expect(JSON.stringify(migrateWorld(before, natural5Model).planet)).toBe(JSON.stringify(planet));
  // The migrated world keeps running.
  const m = new RegionSnapshotManager();
  let t = await m.seal(planet);
  for (let i = 0; i < 3; i++) t = await sim.advance(t);
  expect((await sim.restore(t)).regions[0].tick).toBe(before.regions[0].tick + 3);
  // Dropping founders from an ecology world is refused (use the backup).
  expect(() => migrateWorld(planet, natural4Model)).toThrow(/backup/);
}, 300_000);
