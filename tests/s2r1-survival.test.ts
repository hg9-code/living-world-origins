// Phase 12A-S2R.1: safe initial habitats (habitat-1, natural10) and finite
// emergency reserves (reserve-1, natural11); natural9 and older unchanged.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { models, natural10Model, natural11Model, natural9Model, sameModel, validModel, worldOf } from "../src/biosphere/authority";
import { founderSites, sharedSite } from "../src/biosphere/founders";
import { birdWater, HabitatError, waterPath } from "../src/biosphere/habitat";
import { spawnWildlife, type WildHabitatReport } from "../src/biosphere/wildlife";
import { engine } from "../src/host/engine";
import { validateWorld, type Planet } from "../src/planet/state";
import { fenceSurvival } from "../src/survival/record";
import { fitReserve, grantReserve, notRefilled, profileKind, reserveKg, useReserve, validReserve } from "../src/survival/reserve";
import { habitat1, reserve1, survival1 } from "../src/survival/rules";
import { refuseCarry } from "../src/survival/inventory";
import { drinkNear, reach } from "../src/survival/water";

const q1 = () => readFileSync("public/models/q1.json", "utf8");
const O = "00000000-0000-4000-8000-0000000000a1";
const planet = (s: { data: string }) => JSON.parse(s.data) as Planet;
const blind = (s: { data: string }) => {
  const p = JSON.parse(s.data);
  p.session = "";
  return createHash("sha256").update(JSON.stringify(p)).digest("hex").slice(0, 16);
};
/** One engine and one natural11 run (creation and 60 ticks) shared by the tests. */
const shared = (() => {
  let p: Promise<{ sim: Awaited<ReturnType<typeof engine>>; s0: { data: string; hash: string }; s60: { data: string; hash: string } }> | null = null;
  return () =>
    (p ??= (async () => {
      const sim = await engine(q1());
      const s0 = await sim.create(O, 73, false, { model: models.natural11, radius: 128 });
      let s60 = s0;
      for (let t = 1; t <= 60; t++) s60 = await sim.advance(s60);
      return { sim, s0, s60 };
    })());
})();

test("natural10 and natural11 are versioned successors; natural9 keeps its rules", () => {
  expect({ ...natural10Model, habitat: undefined }).toEqual({ ...natural9Model, habitat: undefined });
  expect(natural10Model.habitat).toBe("habitat-1");
  expect(natural10Model.reserve).toBeUndefined();
  expect(natural11Model).toEqual({ ...natural10Model, reserve: "reserve-1" });
  expect(natural9Model.habitat).toBeUndefined();
  expect(validModel(natural10Model) && validModel(natural11Model)).toBe(true);
  expect(validModel({ ...natural9Model, reserve: "reserve-1" } as never)).toBe(false);
  expect(validModel({ ...natural11Model, habitat: undefined } as never)).toBe(false);
  expect(sameModel(natural9Model, natural10Model)).toBe(false);
  expect(sameModel(natural10Model, natural11Model)).toBe(false);
});

test("natural9 and natural8 trajectories are unchanged (digests recorded on the S2R commit db1b033)", async () => {
  const sim = await engine(q1());
  const at: Record<string, string> = {};
  for (const m of ["natural9", "natural8"] as const) {
    let s = await sim.create(O, 73, false, { model: models[m], radius: 128 });
    for (let t = 1; t <= 100; t++) s = await sim.advance(s);
    at[m] = blind(s);
  }
  expect(at).toEqual({ natural9: "6767529eb897df23", natural8: "12d4754a14fcf98b" });
}, 240000);

test("reserve-1: finite, used only when critical, only the minimum, never refilled", () => {
  const r = grantReserve("humanoid");
  expect(r).toEqual(reserve1.profiles.humanoid);
  // Below every threshold: nothing used.
  expect(useReserve(r, { hunger: 0.84, thirst: 0.84, energy: 0.16 }).used).toEqual([]);
  // Critical hunger: brought just below the threshold (0.80), no more.
  const a = useReserve(r, { hunger: 0.9, thirst: 0.5, energy: 0.6 });
  expect(a.used).toEqual([{ need: "food", amount: 0.1 }]);
  expect(a.hunger).toBeCloseTo(0.8, 9);
  expect(a.reserve.food).toBeCloseTo(0.1, 9);
  // Thirst and energy.
  const b = useReserve(r, { hunger: 0.2, thirst: 0.85, energy: 0.1 });
  expect(b.used.map((u) => u.need)).toEqual(["water", "energy"]);
  expect(b.thirst).toBeCloseTo(0.8, 9);
  expect(b.energy).toBeCloseTo(0.2, 9);
  // Depletion: repeated crises empty it, and then nothing more is given.
  let x = r,
    hunger = 1;
  for (let i = 0; i < 10; i++) {
    const u = useReserve(x, { hunger, thirst: 0, energy: 1 });
    expect(notRefilled(x, u.reserve)).toBe(true);
    x = u.reserve;
    hunger = 1;
  }
  expect(x.food).toBe(0);
  expect(useReserve(x, { hunger: 1, thirst: 0, energy: 1 }).used).toEqual([]);
  expect(notRefilled(x, r)).toBe(false);
  // Profiles and bounds per species.
  for (const k of Object.keys(reserve1.profiles)) expect(validReserve(grantReserve(k), k)).toBe(true);
  expect(validReserve({ ...grantReserve("hare"), food: 0.2 }, "hare")).toBe(false);
  expect(validReserve({ food: 0.1, water: 0.1 }, "hare")).toBe(false);
  expect(() => grantReserve("wolf")).toThrow();
  expect(profileKind({ id: "Kin-A1", policy: "pinned" })).toBe("humanoid");
  expect(profileKind({ id: "Deer-E", policy: "grazer" })).toBe("deer");
  expect(profileKind({ id: "Hare-3", species: "hare" })).toBe("hare");
});

test("reserve-1: the humanoid ration and water skin are plant food and water within the 3 kg carry", () => {
  const kg = reserveKg(grantReserve("humanoid"));
  expect(kg).toBeCloseTo(0.2 / 0.3 + 0.25, 6);
  expect(reserveKg(grantReserve("deer"), "deer")).toBe(0);
  // A carry of 2.5 kg leaves 0.5 kg: water first, then food, rounded down.
  const fit = fitReserve(grantReserve("humanoid"), "humanoid", 0.5);
  expect(fit.water).toBe(0.25);
  expect(fit.food).toBeCloseTo(0.075, 6);
  expect(reserveKg(fit)).toBeLessThanOrEqual(0.5 + 1e-9);
  expect(fitReserve(grantReserve("humanoid"), "humanoid", 0)).toEqual({ food: 0, water: 0, energy: 0.2 });
  // Harvests are refused when the reserve fills the carry.
  expect(refuseCarry([], "nuts", 3, kg)).toMatch(/carry limit/);
  expect(refuseCarry([], "nuts", 2, kg)).toBe("");
});

test("habitat-1: founders on A, B and C and the shared regions have walking paths to food and fresh water", () => {
  const m = natural10Model;
  const sites = founderSites(73, 128, m);
  expect(sites.map((s) => s.continent)).toEqual(["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"]);
  const shared = (["E", "F"] as const).map((f) => sharedSite(73, 128, m, f)).filter((x) => !!x);
  const w = worldOf(128, 73, m);
  for (const s of [...sites, ...shared]) {
    expect(s!.paths!.food.metres).toBeLessThanOrEqual(habitat1.foodPath);
    expect(s!.paths!.water.metres).toBeLessThanOrEqual(habitat1.waterPath);
  }
  // Independent check of each site's water path with the unbounded A* (no length cap).
  for (const s of sites) {
    const best = drinkNear(w, s.up, habitat1.waterSearch)
      .slice(0, habitat1.candidates)
      .map((d) => reach(w, s.up, d.bank, 0.6, 20000))
      .filter((r) => r.ok)
      .reduce((m, r) => Math.min(m, r.metres!), Infinity);
    expect(best).toBeLessThanOrEqual(Math.min(habitat1.waterPath, s.paths!.water.metres + 0.01)); // recorded to the centimetre
  }
  // natural9 has no shared habitat sites (founders-1 unchanged).
  expect(sharedSite(73, 128, natural9Model, "F")).toBeUndefined();
  expect(founderSites(73, 128, natural9Model).every((s) => s.paths === undefined)).toBe(true);
}, 120000);

test("habitat-1: no safe habitat is a structured failure, never a forced spawn", () => {
  let err: unknown;
  try {
    founderSites(73, 32, natural10Model);
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(HabitatError);
  const rep = (err as HabitatError).report;
  expect(rep.rule).toBe("habitat-1");
  expect(rep.missing).toEqual(["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"]);
  expect(rep.reasons.CONTINENT_C).toEqual({ radius: 1 });
  // natural9 keeps the founders-1 message.
  expect(() => founderSites(73, 32, natural9Model)).toThrow(/founders-1 needs a planetary radius/);
});

test("natural11: every entity gets one bounded reserve at creation; uses are recorded and nothing refills", async () => {
  const { s0, s60 } = await shared();
  const p0 = planet(s0),
    p60 = planet(s60);
  const ents = (p: Planet) => p.regions.flatMap((r) => [...r.actors, ...(r.wildlife ?? [])]) as { id: string; species?: string; policy?: string; reserve?: ReturnType<typeof grantReserve> }[];
  for (const x of ents(p0)) {
    expect(validReserve(x.reserve, profileKind(x))).toBe(true);
    expect(x.reserve).toEqual(grantReserve(profileKind(x)));
  }
  const before = new Map(ents(p0).map((x) => [x.id, x.reserve!]));
  let used = 0;
  for (const x of ents(p60)) {
    const b = before.get(x.id);
    if (!b) continue;
    expect(notRefilled(b, x.reserve!)).toBe(true);
    if (!notRefilled(x.reserve!, b)) used++;
  }
  // NPCs with a mind start at hunger 0.85 (existing engine setting): their first food use is at tick 1.
  expect(used).toBeGreaterThan(0);
  for (const a of p60.regions.flatMap((r) => r.actors)) expect(a.carry!.reduce((n, e) => n + e.kg, 0) + reserveKg(a.reserve, profileKind(a))).toBeLessThanOrEqual(survival1.carryKg + 1e-9);
}, 240000);

test("natural11: the authority refuses a refilled or out-of-profile reserve; replay is deterministic", async () => {
  const { sim, s60 } = await shared();
  const p = planet(s60);
  const w = worldOf(128, 73, natural11Model);
  const r = p.regions.find((x) => x.actors.some((a) => a.reserve!.food < reserve1.profiles.humanoid.food))!;
  const next = structuredClone(r);
  const a = next.actors.find((x) => x.reserve!.food < reserve1.profiles.humanoid.food)!;
  a.reserve!.food = reserve1.profiles.humanoid.food;
  expect(() => fenceSurvival(r, next, w)).toThrow(/reserve refilled/);
  const bad = (f: (q: Planet) => void) => {
    const q = structuredClone(p);
    f(q);
    try {
      validateWorld(q);
      return true;
    } catch {
      return false;
    }
  };
  expect(bad(() => undefined)).toBe(true);
  expect(bad((q) => (q.regions[0].actors[0].reserve!.water = 0.9))).toBe(false);
  expect(bad((q) => delete q.regions[0].actors[0].reserve)).toBe(false);
  expect(bad((q) => delete q.regions.find((x) => x.wildlife?.length)!.wildlife![0].reserve)).toBe(false);
  // Restore and replay.
  await sim.restore(JSON.parse(JSON.stringify(s60)));
  let x = s60,
    y = JSON.parse(JSON.stringify(s60));
  for (let i = 0; i < 30; i++) {
    x = await sim.advance(x);
    y = await sim.advance(y);
  }
  expect(blind(x)).toBe(blind(y));
}, 240000);

test("habitat-1: every animal spawns with fresh water in reach (walkers by path, birds within flight)", () => {
  const w = worldOf(128, 73, natural10Model);
  const report: WildHabitatReport = { placed: {}, rejected: {}, short: [] };
  const wild = spawnWildlife(w, report);
  expect(wild.length).toBeGreaterThan(0);
  for (const x of wild) {
    if (["finch", "chough", "gull"].includes(x.species)) expect(birdWater(w, x.up, x.species === "gull")).toBe(true);
    else expect(waterPath(w, x.up, habitat1, habitat1.wildWaterPath, habitat1.wildWaterSearch)!.metres).toBeLessThanOrEqual(habitat1.wildWaterPath);
  }
  expect(Object.values(report.placed).reduce((a, b) => a + b, 0)).toBe(wild.length);
  // natural9 never checks water (no habitat rejection).
  const legacy: WildHabitatReport = { placed: {}, rejected: {}, short: [] };
  spawnWildlife(worldOf(128, 73, natural9Model), legacy);
  expect(legacy.rejected).toEqual({});
}, 240000);
