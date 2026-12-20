// Phase 12A-S2: grounded food, water, foraging and survival (natural8).
// Rules, resources, water, harvest/eat/drink, inventory, animal diets,
// bird feeding, regrowth, transported food, fencing, migration and replay.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { authority, models, natural7Model, natural8Model, sameModel, validModel, worldOf } from "../src/biosphere/authority";
import { engine } from "../src/host/engine";
import { dot, normal, region, tangent, type V } from "../src/planet/geometry";
import { RegionAuthorityManager, RegionSnapshotManager, validateWorld, type Planet } from "../src/planet/state";
import type { Region } from "../src/planet/simulation";
import { migrateWorld } from "../src/planet/world-migration";
import { validateAction } from "../src/safety";
import { configure, dt } from "../src/simulation/world";
import { faunaDiet1, legacySurvival, survival1 } from "../src/survival/rules";
import { foodNear, foodRole, graze, growthFactor, poolAt, regrow, sourceById, take, unitsOf, type FoodDelta } from "../src/survival/resources";
import { canDrink, drinkNear, reach, waterAt } from "../src/survival/water";
import { addCarry, carryKg, refuseCarry } from "../src/survival/inventory";
import { cueValue, emptyMemory, forage, observe, remember, type Proposal } from "../src/survival/forage";
import { survivalEpisode, survivalReward, survivalWeights } from "../src/survival/reward";
import { weights as legacyWeights } from "../src/rl/reward";
import { newLedger, perceiveFood, resolve, type StepContext, type Survivor } from "../src/survival/step";
import { fenceSurvival } from "../src/survival/record";
import { stepWildlife, type Wild } from "../src/biosphere/wildlife";

const q1 = () => readFileSync("public/models/q1.json", "utf8");
const O = "00000000-0000-4000-8000-0000000000a1";
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const snaps = new RegionSnapshotManager();
const cross3 = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Units of an item type in stores, holds and carries (the conservation set). */
const units = (p: Planet, type: string) =>
  p.regions.reduce(
    (n, r) =>
      n +
      (r.stores ?? []).flatMap((x) => x.items).filter((e) => e.type === type).reduce((m, e) => m + e.qty, 0) +
      (r.vessels ?? []).flatMap((v) => v.cargo).filter((e) => e.type === type).reduce((m, e) => m + e.qty, 0) +
      r.actors.flatMap((a) => a.carry ?? []).filter((e) => e.type === type).reduce((m, e) => m + e.qty, 0),
    0,
  );
const othersCarry = (p: Planet, id: string) =>
  p.regions.flatMap((r) => r.actors).filter((a) => a.id !== id).flatMap((a) => a.carry ?? []).filter((e) => e.type === "berries").reduce((n, e) => n + e.qty, 0);
const W = () => worldOf(128, 73, natural8Model);
const planet = (s: { data: string }) => JSON.parse(s.data) as Planet;
/** Put an actor at `up` with its heading re-projected onto the tangent plane. */
function place(a: { up: V; forward: V }, up: V) {
  a.up = up;
  a.forward = tangent(up, Math.abs(dot(a.forward, up)) > 0.99 ? (Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]) : a.forward);
}
async function world8(ticks = 0) {
  const sim = await engine(q1());
  let s = await sim.create(O, 73, false, { model: models.natural8, radius: 128 });
  for (let i = 0; i < ticks; i++) s = await sim.advance(s);
  return { sim, s };
}
const ctxOf = (w: ReturnType<typeof W>, r: Region): StepContext => ({
  w,
  r,
  config: configure({ hungerRate: survival1.hungerRate, thirstRate: survival1.thirstRate }),
  ledger: newLedger(),
  base: () => "stop",
});

test("survival-1 rule table: versioned calibration, legacy constants kept, natural8 only as one rule set", () => {
  expect(Math.round(1 / (survival1.hungerRate * dt))).toBe(1800);
  expect(Math.round(1 / (survival1.thirstRate * dt))).toBe(1200);
  expect(legacySurvival).toMatchObject({ hungerRate: 0.002, thirstRate: 0.003, patchRelief: 0.6 });
  expect(Object.isFrozen(survival1) && Object.isFrozen(faunaDiet1)).toBe(true);
  expect(validModel(natural8Model)).toBe(true);
  expect(validModel({ ...natural7Model, survival: "survival-1" })).toBe(false);
  expect(validModel({ ...natural8Model, diet: "fauna-diet-2" })).toBe(false);
  expect(sameModel(natural7Model, natural8Model)).toBe(false);
  expect(natural8Model).toMatchObject({ ...natural7Model, survival: "survival-1", forage: "forage-1", diet: "fauna-diet-1" });
});

test("legacy worlds are byte-identical to the pre-S2 rules (state digests pinned on main 18447b3+S1)", async () => {
  // Pinned with the same script on origin/main before any S2 change
  // (docs/performance/s2/legacy-digests.json); session and revision stripped.
  const pinned: Record<string, string> = {
    legacy: "a1c6faedd0400927044a19ef176cb5c484ab14babd1b91f1f06c53518f234c4d",
    natural7: "0c66beb160c349015465043234807e13d4c952446367181b7242d0256a6b643f",
  };
  const sim = await engine(q1());
  for (const [name, opts] of [["legacy", {}], ["natural7", { model: models.natural7, radius: 128 }]] as const) {
    let s = await sim.create(O, 73, false, opts);
    for (let i = 0; i < 150; i++) s = await sim.advance(s);
    const p = planet(s);
    expect(p.survival).toBeUndefined();
    expect(digest({ ...p, session: "", revision: 0 })).toBe(pinned[name]);
  }
}, 120000);

test("food sources are the edible flora placements themselves; decorative plants stay decorative", async () => {
  const { s } = await world8();
  const w = W();
  const p = planet(s);
  const kin = p.regions.flatMap((r) => r.actors).find((a) => a.id === "Kin-A1")!;
  const near = foodNear(w, kin.up, 9);
  expect(near.length).toBeGreaterThan(0);
  for (const f of near) {
    expect(["berry-bush", "nut-tree"]).toContain(f.kind);
    const pl = authority(w).flora!.placement(f.id)!;
    expect(pl.asset).toBe(f.asset);
    expect(pl.up).toEqual(f.position);
    expect(sourceById(w, f.id)).toEqual(f);
    expect(f.max).toBeGreaterThanOrEqual(3);
  }
  // Same set as a brute-force scan of the flora grid (no second map).
  const brute = authority(w)
    .flora!.nearby(kin.up, 9, ["shrub", "tree"])
    .filter((x) => foodRole(x.asset))
    .map((x) => x.id)
    .sort();
  expect(near.map((x) => x.id).sort()).toEqual(brute);
  expect(foodRole("broadleaf-01")).toBeUndefined();
  expect(foodRole("shrub-01")).toBeUndefined();
  expect(foodRole("grass-01")).toBeUndefined();
  expect(foodRole("berry-01")!.item).toBe("berries");
});

test("depletion never goes negative and one remaining unit goes to exactly one taker; regrowth is habitat- and season-aware", () => {
  const w = W();
  const s = foodNear(w, [0.7635359, -0.0711, 0.64] as V, 12)[0] ?? foodNear(w, normal([0.76, -0.07, 0.64]), 12)[0];
  expect(s).toBeDefined();
  const deltas: FoodDelta[] = [];
  expect(take(deltas, s, s.max - 1, 10)).toBe(s.max - 1);
  expect(unitsOf(deltas, s)).toBe(1);
  const first = take(deltas, s, 1, 11),
    second = take(deltas, s, 1, 11);
  expect([first, second]).toEqual([1, 0]);
  expect(unitsOf(deltas, s)).toBe(0);
  // Regrowth: one unit per regrowth time since the last change; full sources leave the list.
  let tick = 11,
    grown = 0;
  while (deltas.length && tick < 20000) grown += regrow(w, deltas, ++tick, "summer");
  expect(grown).toBe(s.max);
  expect(deltas.length).toBe(0);
  const base = { kind: "berry-bush" as const, rain: 0.7, temperatureC: 15, freshWater: false, habitat: "grassland" as const };
  expect(growthFactor(base, "winter")).toBeLessThan(growthFactor(base, "summer"));
  expect(growthFactor({ ...base, rain: 0.2 }, "summer")).toBeLessThan(growthFactor(base, "summer"));
  expect(growthFactor({ ...base, habitat: "rocky-summit" }, "summer")).toBeLessThan(growthFactor(base, "summer"));
  expect(growthFactor({ ...base, temperatureC: -5 }, "summer")).toBe(0);
  expect(growthFactor({ ...base, freshWater: true }, "summer")).toBeGreaterThan(growthFactor(base, "summer"));
});

test("drinking points come from fresh terrain water: dry standable bank, depth, safe current; the sea is not fresh", async () => {
  const { s } = await world8();
  const w = W();
  const A = authority(w);
  const actors = planet(s).regions.flatMap((r) => r.actors);
  let fresh = 0,
    salt = 0;
  for (const a of actors) {
    for (const p of drinkNear(w, a.up, 60, true)) {
      expect(A.depth(p.bank)).toBe(0);
      expect(A.standable(p.bank, 0.3)).toBe(true);
      expect(w.distance(p.bank, p.water)).toBeLessThanOrEqual(1.0001);
      const q = A.water(p.water);
      expect(q.wet && q.depth > 0.05 && q.current <= 0.8).toBe(true);
      if (p.fresh) {
        fresh++;
        expect(q.surface).toBeGreaterThan(0.05);
      } else {
        salt++;
        expect(waterAt(w, p.water).ok).toBe(false);
      }
    }
  }
  expect(fresh).toBeGreaterThan(0);
  expect(salt).toBeGreaterThan(0);
  // No drinking from dry ground (an actor at its own founder site, inland).
  const kin = actors.find((a) => a.id === "Kin-B1")!;
  expect(drinkNear(w, kin.up, survival1.drinkReach).length).toBe(0);
  // Bounded local reachability: a real path, never a 60 000-node search.
  const d = drinkNear(w, actors.find((a) => a.id === "Kin-A2")!.up, 40)[0];
  const r = reach(w, actors.find((a) => a.id === "Kin-A2")!.up, d.bank, 0.6, 2000);
  expect(r.ok).toBe(true);
  expect(r.expanded).toBeLessThanOrEqual(2000);
}, 60000);

test("harvest → carry → eat, with reach, stock, carry limit and plant-only validation", async () => {
  const { s } = await world8();
  const w = W();
  const p = planet(s);
  const r = p.regions.find((x) => x.id === "W")!;
  r.tick++;
  const a = r.actors.find((x) => x.id === "Kin-A1")! as Survivor;
  const bush = foodNear(w, a.up, 9).find((x) => x.kind === "berry-bush" && region(x.position) === "W")!;
  // Out of reach: refused, nothing changes.
  const ctx = ctxOf(w, r);
  // A point 3 m from the bush with no food plant within reach.
  const far = [0, 1, 2, 3, 4, 5, 6, 7]
    .map((k) => w.travel({ up: bush.position, forward: normal(tangent(bush.position, a.up).map((x, i) => x * Math.cos(k) + cross3(bush.position, tangent(bush.position, a.up))[i] * Math.sin(k)) as V) }, 3).up)
    .find((v) => foodNear(w, v, survival1.harvestReach).length === 0)!;
  place(a, far);
  expect(resolve(ctx, a, "harvest", perceiveFood(w, r, a)).action).toBe("stop");
  expect(r.food).toEqual([]);
  // Within reach: one unit into the carry, the bush loses one.
  place(a, w.travel({ up: bush.position, forward: tangent(bush.position, a.up) }, 0.6).up);
  const out = resolve(ctx, a, "harvest", perceiveFood(w, r, a));
  expect(out.action).toBe("interact");
  expect(a.carry).toMatchObject([{ type: "berries", qty: 1, kg: 1, owner: "Kin-A1" }]);
  expect(unitsOf(r.food!, bush)).toBe(bush.max - 1);
  expect(ctx.ledger.made).toEqual({ berries: 1 });
  // Eating: hunger falls by the berries' nutrition, the unit is gone.
  a.vitals = { ...a.vitals, hunger: 0.7 };
  const eat = resolve(ctx, a, "eat", perceiveFood(w, r, a));
  expect(eat).toMatchObject({ action: "consume", relief: { need: "hunger", amount: survival1.nutrition.berries } });
  expect(a.carry).toEqual([]);
  expect(resolve(ctx, a, "eat", perceiveFood(w, r, a)).action).toBe("stop");
  // Carry limit 3 kg; only plant food.
  const carry: Survivor["carry"] = [];
  let n = 0;
  addCarry(carry, "Kin-A1", "berries", 3, () => "Item-" + ++n);
  expect(carryKg(carry)).toBe(3);
  expect(refuseCarry(carry, "berries", 1)).toMatch(/carry limit/);
  expect(refuseCarry([], "stone-axe", 1)).toMatch(/only plant food/);
  expect(validateAction({ kind: "eat" }, { material: "animal", entityClass: "fauna", wouldIntentionallyHarm: false }).allowed).toBe(false);
  expect(validateAction({ kind: "harvest" }, { material: "animal", entityClass: "fauna", wouldIntentionallyHarm: false }).allowed).toBe(false);
  expect(validateAction({ kind: "hunt" }).allowed).toBe(false);
}, 60000);

test("drinking at a real river bank relieves thirst; drinking on dry land is refused", async () => {
  const { s } = await world8();
  const w = W();
  const p = planet(s);
  const r = p.regions.find((x) => x.id === "W")!;
  r.tick++;
  const a = r.actors.find((x) => x.id === "Kin-A2")! as Survivor;
  const ctx = ctxOf(w, r);
  expect(resolve(ctx, a, "drink", perceiveFood(w, r, a)).action).toBe("stop");
  const point = drinkNear(w, a.up, 40)[0];
  place(a, point.bank);
  expect(canDrink(w, a.up, point, survival1.drinkReach).ok).toBe(true);
  expect(resolve(ctx, a, "drink", perceiveFood(w, r, a))).toMatchObject({ action: "drink", relief: { need: "thirst", amount: survival1.hydration } });
  expect(a.forage.water).not.toBeNull();
}, 60000);

test("forage-1 learns which plant cues yield food and sees no coordinates, ids or stocks", () => {
  const m = emptyMemory();
  expect(cueValue(m, 22)).toBe(0.5);
  remember(m, 22, false);
  remember(m, 22, false);
  remember(m, 32, true);
  expect(cueValue(m, 22)).toBeLessThan(0.3);
  expect(cueValue(m, 32)).toBeGreaterThan(0.5);
  const base = {
    version: 1 as const,
    tick: 5,
    sampledAt: 5,
    vision: [
      { bearing: 0.1, distanceBand: 0 as const, angularSize: 1.0, hue: 0.22 },
      { bearing: -0.9, distanceBand: 1 as const, angularSize: 0.2, hue: 0.32 },
    ],
    hearing: [],
    touch: ["ground" as const],
    proprioception: { orientation: 0, speed: 0, direction: 0 as const, balanced: true },
    physiology: { hunger: 0.8, thirst: 0.2, fatigue: 0, energy: 1, temperature: 37, health: 1 },
  };
  const o = observe(base, { food: 0, kg: 0 });
  expect(Object.keys(o).sort()).toEqual(["carry", "hearing", "physiology", "proprioception", "recall", "sampledAt", "tick", "touch", "version", "vision"]);
  expect(JSON.stringify(o)).not.toMatch(/"(x|y|up|id|units|stock|max|nutrition)"/);
  // The bare bush (learned useless) is ignored; it steers to the ripe one.
  expect(forage(o, m, "stop").proposal).toBe("right");
  // Carried food is eaten first when hungry.
  expect(forage(observe(base, { food: 1, kg: 1 }), emptyMemory(), "stop").proposal).toBe("eat");
});

test("animals: hunger and thirst rise, grazing consumes cell biomass, birds feed only on the ground", async () => {
  const { s } = await world8();
  const w = W();
  const p = planet(s);
  const all = p.regions.flatMap((r) => (r.wildlife ?? []).map((x) => ({ r, x })));
  expect(all.every(({ x }) => x.hunger === 0.2 && x.thirst === 0.2)).toBe(true);
  // An ibex or hare made hungry on its own ground: it grazes the cell's pool.
  const { r, x } = all.find(({ x }) => x.species === "hare" || x.species === "ibex")!;
  const ledger = newLedger();
  const ctx = { food: [] as FoodDelta[], biomass: [] as Region["biomass"] & object[], ledger, region: r.id };
  const animal = x as Wild;
  animal.hunger = 0.9;
  animal.state = "graze";
  const before = poolAt(w, ctx.biomass, animal.up, faunaDiet1.species[animal.species].food[0] as "grass");
  for (let t = 1; t <= 5; t++) stepWildlife([animal], w, 1000 + t, undefined, undefined, ctx);
  if (before.amount > 0.05) {
    expect(ledger.counts.grazed ?? 0).toBeGreaterThan(0);
    expect(ctx.biomass.length).toBeGreaterThan(0);
    expect(animal.hunger).toBeLessThan(0.9);
  }
  // Starving drains energy; no free energy while resting hungry.
  const starving = { ...animal, hunger: 1, thirst: 1, energy: 0.5, state: "rest" as const };
  stepWildlife([starving], w, 2000, undefined, undefined, { food: [], biomass: [], ledger: newLedger(), region: r.id });
  expect(starving.energy).toBeLessThan(0.5);
  // A finch grazing seeds on the ground.
  const finch = all.find(({ x }) => x.species === "finch")!;
  const f = { ...finch.x, hunger: 0.8, state: "graze" as const, speed: 0, climb: 0 } as Wild;
  const fl = newLedger();
  const fctx = { food: [] as FoodDelta[], biomass: [] as NonNullable<Region["biomass"]>, ledger: fl, region: finch.r.id };
  for (let t = 1; t <= 3; t++) stepWildlife([f], w, 3000 + t, undefined, undefined, fctx);
  const seed = poolAt(w, [], f.up, "seed").amount;
  if (seed > 0.05) expect(fl.counts.birdFeeds ?? 0).toBeGreaterThan(0);
  // Grazing never takes more than is there.
  const b: NonNullable<Region["biomass"]> = [];
  let eaten = 0;
  for (let i = 0; i < 60; i++) eaten += graze(b, 7, "grass", 0.04, i);
  expect(eaten).toBeCloseTo(1, 6);
  expect(graze(b, 7, "grass", 0.04, 61)).toBe(0);
}, 60000);

test("natural8 run: every policy evolves vitals, nobody walks in deep water, survival activity happens, replay is deterministic", async () => {
  const { sim, s: s0 } = await world8();
  const w = W();
  const A = authority(w);
  let s = s0;
  let wet = 0;
  for (let i = 0; i < 120; i++) {
    s = await sim.advance(s);
    for (const a of planet(s).regions.flatMap((r) => r.actors)) if (A.depth(a.up) > 0.5) wet++;
  }
  const mid = structuredClone(s);
  const p = planet(s);
  const nova = p.regions.flatMap((r) => r.actors).find((a) => a.id === "Nova")!;
  expect(nova.vitals.hunger).toBeGreaterThan(0.1);
  expect(nova.vitals.thirst).toBeGreaterThan(0.1);
  expect(wet).toBe(0);
  expect(p.survival!.stats.harvests + p.survival!.stats.meals).toBeGreaterThan(0);
  expect(p.survival!.stats.birdFeeds + p.survival!.stats.grazed).toBeGreaterThan(0);
  // Conservation: every carried unit is counted in the transport totals.
  const carried = p.regions.flatMap((r) => r.actors).flatMap((a) => a.carry ?? []);
  for (const e of carried) expect(p.transport!.totals[e.type]).toBeGreaterThanOrEqual(e.qty);
  validateWorld(p);
  // Checkpoint → restore → continue gives the same state as never stopping.
  let a = s,
    b = await snaps.seal(JSON.parse(mid.data));
  for (let i = 0; i < 30; i++) {
    a = await sim.advance(a);
    b = await sim.advance(b);
  }
  expect(b.hash).toBe(a.hash);
}, 180000);

test("transported food: provision → ration into a carry → eat; stow back; units conserved", async () => {
  const { sim, s: s0 } = await world8();
  let s = s0;
  const kin = planet(s).regions.flatMap((r) => r.actors).find((a) => a.id === "Kin-B1")!;
  const prov = await sim.command(s, O, { kind: "provision", at: kin.up, owner: "Kin-B1", items: [{ type: "berries", qty: 4 }, { type: "grain", qty: 1 }] });
  expect(prov.result.ok).toBe(true);
  s = prov.snapshot;
  const store = planet(s).regions.flatMap((r) => r.stores ?? []).find((x) => x.owner === "Kin-B1")!;
  const berries = store.items.find((x) => x.type === "berries")!;
  // Carry limit: 4 kg of berries does not fit in 3 kg.
  const tooMuch = await sim.command(s, O, { kind: "ration", entity: "Kin-B1", store: store.id, item: berries.id, qty: 4 });
  expect(tooMuch.result.ok).toBe(false);
  const take2 = await sim.command(s, O, { kind: "ration", entity: "Kin-B1", store: store.id, item: berries.id, qty: 2 });
  expect(take2.result.ok).toBe(true);
  s = take2.snapshot;
  let p = planet(s);
  expect(p.transport!.totals.berries).toBe(4);
  const me = p.regions.flatMap((r) => r.actors).find((a) => a.id === "Kin-B1")!;
  expect(me.carry).toMatchObject([{ type: "berries", qty: 2 }]);
  // Someone else's food is refused.
  const other = await sim.command(s, O, { kind: "ration", entity: "Kin-B2", store: store.id, item: berries.id, qty: 1 });
  expect(other.result.ok).toBe(false);
  // Hungry: the carried berries are eaten during the next ticks (forage-1).
  const hungry = planet(s);
  const hk = hungry.regions.flatMap((r) => r.actors).find((a) => a.id === "Kin-B1")!;
  hk.vitals = { ...hk.vitals, hunger: 0.6 };
  s = await snaps.seal(hungry);
  for (let i = 0; i < 4; i++) s = await sim.advance(s);
  p = planet(s);
  const after = p.regions.flatMap((r) => r.actors).find((a) => a.id === "Kin-B1")!;
  const left = after.carry!.find((e) => e.type === "berries")?.qty ?? 0;
  expect(left).toBeLessThan(2);
  // Two units still in the store, the rest carried: eaten units left the totals.
  expect(p.transport!.totals.berries).toBe(units(p, "berries"));
  expect(units(p, "berries")).toBe(2 + left + othersCarry(p, "Kin-B1"));
  expect(p.survival!.log.some((e) => e.kind === "eat" && e.entity === "Kin-B1")).toBe(true);
  // Stow what is left (if any) back into a store: units move, none is lost.
  if (left) {
    const id = after.carry!.find((e) => e.type === "berries")!.id;
    const stow = await sim.command(s, O, { kind: "stow", entity: "Kin-B1", item: id, qty: left });
    expect(stow.result.ok).toBe(true);
    validateWorld(planet(stow.snapshot));
  }
}, 120000);

test("authority fence refuses impossible survival changes and stale writers", async () => {
  const { sim, s: s0 } = await world8();
  const s1 = await sim.advance(s0);
  const w = W();
  const before = planet(s0).regions.find((r) => r.id === "W")!;
  const ok = planet(s1).regions.find((r) => r.id === "W")!;
  expect(() => fenceSurvival(before, ok, w)).not.toThrow();
  // A bush stripped bare in one tick by fewer entities than units taken.
  const bush = foodNear(w, before.actors[0].up, 9).find((x) => region(x.position) === "W")!;
  const greedy = structuredClone(ok);
  greedy.food = [[bush.id, 0, ok.tick]];
  greedy.actors = greedy.actors.slice(0, 1);
  greedy.wildlife = [];
  if (bush.max > 1) expect(() => fenceSurvival({ ...before, actors: before.actors.slice(0, 1), wildlife: [] }, greedy, w)).toThrow(/food taken/);
  // Hunger dropping more than one action can relieve.
  const fed = structuredClone(ok);
  fed.actors[0].vitals = { ...fed.actors[0].vitals, hunger: Math.max(0, before.actors[0].vitals.hunger - 0.9) };
  if (before.actors[0].vitals.hunger > 0.7) expect(() => fenceSurvival(before, fed, w)).toThrow(/hunger/);
  // A stale epoch is refused before any of this.
  const stale = structuredClone(ok);
  stale.epoch = before.epoch + 1;
  expect(() => RegionAuthorityManager.fence(before, stale, before.owner)).toThrow();
}, 60000);

test("natural7 → natural8 migration keeps identities, minds, vitals and cargo; leaving natural8 is refused once food state exists", async () => {
  const sim = await engine(q1());
  let s = await sim.create(O, 73, false, { model: models.natural7, radius: 128 });
  for (let i = 0; i < 20; i++) s = await sim.advance(s);
  const seven = planet(s);
  const { planet: eight, report } = migrateWorld(seven, natural8Model, {}, s.hash);
  validateWorld(eight);
  expect(report.survival).toMatchObject({ added: true, removed: false });
  const pick = (p: Planet) => p.regions.flatMap((r) => r.actors.map(({ id, vitals, brain, memory, up }) => ({ id, vitals, brain, memory, up })));
  expect(pick(eight)).toEqual(pick(seven));
  expect(eight.transport).toEqual(seven.transport);
  expect(eight.regions.flatMap((r) => r.wildlife!.map((x) => x.id))).toEqual(seven.regions.flatMap((r) => r.wildlife!.map((x) => x.id)));
  // Fresh natural8 (nothing harvested, carried or learned) may go back.
  // (Wildlife are re-seated on the target relief by every fauna migration,
  // listed in the report; everything else returns exactly.)
  const back = migrateWorld(eight, natural7Model);
  expect(back.report.survival).toMatchObject({ added: false, removed: true });
  const keep = (p: Planet) => ({
    actors: p.regions.map((r) => r.actors),
    patches: p.regions.map((r) => r.patches),
    stores: p.regions.map((r) => r.stores),
    vessels: p.regions.map((r) => r.vessels),
    wild: p.regions.map((r) => r.wildlife!.map(({ alt: _alt, ...x }) => x)),
    transport: p.transport,
    world: p.world,
  });
  expect(digest(keep(back.planet))).toBe(digest(keep(seven)));
  for (const x of back.report.wildlife!.reseated) expect(Math.abs(x.to - x.from)).toBeLessThan(1e-3);
  // After survival activity, the reverse migration is refused.
  let t = await snaps.seal(eight);
  for (let i = 0; i < 60; i++) t = await sim.advance(t);
  const used = planet(t);
  const activity = used.regions.some((r) => r.food!.length || r.biomass!.length || r.actors.some((a) => a.carry!.length || a.forage!.cues.length));
  expect(activity).toBe(true);
  expect(() => migrateWorld(used, natural7Model)).toThrow(/Cannot drop survival-1/);
}, 180000);

test("survival-reward-1: small rewards for harvest/drink/eat/survival, penalties for invalid, waste, unsafe and effort; legacy weights unchanged", () => {
  expect(legacyWeights).toEqual({ recovery: 8, health: 3, time: 0.035, collision: 0.12, waste: 0.06 });
  const obs = (hunger: number, thirst: number, energy = 1, health = 1) =>
    observe(
      {
        version: 1,
        tick: 1,
        sampledAt: 1,
        vision: [],
        hearing: [],
        touch: ["ground"],
        proprioception: { orientation: 0, speed: 0, direction: 0, balanced: true },
        physiology: { hunger, thirst, fatigue: 0, energy, temperature: 37, health },
      },
      { food: 0, kg: 0 },
    );
  const r = (a: ReturnType<typeof obs>, b: ReturnType<typeof obs>, proposal: Proposal, accepted = true, unsafe = false) => survivalReward(a, b, { proposal, accepted, unsafe });
  expect(r(obs(0.5, 0.5), obs(0.5, 0.5), "harvest").components.harvest).toBe(survivalWeights.harvest);
  expect(r(obs(0.5, 0.5), obs(0.5, 0.05), "drink").components.drink).toBe(survivalWeights.drink);
  expect(r(obs(0.6, 0.2), obs(0.38, 0.2), "eat").components.eat).toBeCloseTo(survivalWeights.eat * 0.22, 9);
  expect(r(obs(0.05, 0.2), obs(0, 0.2), "eat").components.waste).toBe(-survivalWeights.waste);
  expect(r(obs(0.5, 0.5), obs(0.5, 0.5), "harvest", false).components.invalid).toBe(-survivalWeights.invalid);
  expect(r(obs(0.5, 0.5), obs(0.5, 0.5), "move", false, true).components.unsafe).toBe(-survivalWeights.unsafe);
  expect(r(obs(0.5, 0.5, 1), obs(0.5, 0.5, 0.9), "move").components.effort).toBeCloseTo(-survivalWeights.effort * 0.1, 9);
  expect(r(obs(0.9, 1, 0, 0.01), obs(0.9, 1, 0, 0), "rest").components.death).toBe(-survivalWeights.death);
  // Rewards never see world truth: only the two observations and the outcome.
  expect(survivalEpisode("Kin-A1", 200)).toEqual({ format: "survival-episode-1", world: "natural8", seed: 73, radius: 128, actor: "Kin-A1", ticks: 200, rewards: "survival-reward-1" });
});

test("survival episodes are reproducible: the same descriptor gives the same trajectory and event log", async () => {
  const ep = survivalEpisode("Kin-A1", 80);
  const run = async () => {
    const sim = await engine(q1());
    let s = await sim.create(O, ep.seed, false, { model: models[ep.world], radius: ep.radius });
    const path: unknown[] = [];
    for (let i = 0; i < ep.ticks; i++) {
      s = await sim.advance(s);
      const p = planet(s);
      const a = p.regions.flatMap((r) => r.actors).find((x) => x.id === ep.actor)!;
      path.push([a.up, a.vitals, a.carry]);
    }
    return digest([path, planet(s).survival]);
  };
  expect(await run()).toBe(await run());
}, 180000);
