// Validation of vessels-1 / cargo-1 checkpoint state (M2). Headless.
//
// Called from `validateWorld` for every world whose model names the
// transport rules, so every seal, restore, replica and migration checks:
// fixed limits (seats, pens, sizes, cargo, payload, stability), unique ids
// (vessels, items, passengers in exactly one place), item conservation
// (units per type equal the recorded totals), region ownership (a vessel
// and everything aboard in the region that contains the hull) and sane
// physics values. `fenceVessels` rejects a tick that moves a hull further
// than its speed limit plus the strongest current allows (no teleport) or
// changes who is aboard outside a command.
import { dot, region, type V } from "../planet/geometry";
import { validWild } from "../biosphere/wildlife";
import {
  animalCatalog,
  cargoCatalog,
  vesselCatalog,
  vesselProfile,
  vesselTypes,
  type AnimalKind,
} from "./catalog";
import { cargoKg, heelOf, payloadOf, vesselStatuses, type CargoEntry, type TPlanet, type TRegion, type TransportRecord, type Vessel } from "./vessels";

function ok(x: unknown, why: string): asserts x {
  if (!x) throw Error("Invalid transport state: " + why);
}
const keys = (o: object, list: string) => Object.keys(o).sort().join() === list.split(" ").sort().join();
const nat = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
const fin = (n: unknown) => typeof n === "number" && Number.isFinite(n);
const unit = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(fin) && Math.abs(Math.hypot(...(v as number[])) - 1) < 1e-6;
const tangentTo = (up: V, f: V) => Math.abs(dot(up, f)) < 1e-6;
const ownerOk = (s: unknown) => typeof s === "string" && /^(community:CONTINENT_[ABC]|[A-Za-z][\w-]{0,23})$/.test(s);

function entry(e: CargoEntry, slot: boolean, unitsSeen: Map<string, number>, ids: Set<string>) {
  ok(keys(e, "id type category qty unitKg kg owner" + (slot ? " slot" : "")), "cargo entry keys");
  ok(typeof e.id === "string" && /^Item-[1-9]\d*$/.test(e.id) && !ids.has(e.id), "duplicate or invalid item id " + e.id);
  ids.add(e.id);
  const def = cargoCatalog.items[e.type];
  ok(def && def.category === e.category && def.kg === e.unitKg, "item type " + e.type);
  ok(Number.isSafeInteger(e.qty) && e.qty > 0, "quantity of " + e.id);
  ok(fin(e.kg) && e.kg > 0 && Math.abs(e.kg - e.qty * e.unitKg) < 1e-6, "mass of " + e.id);
  ok(ownerOk(e.owner), "owner of " + e.id);
  unitsSeen.set(e.type, (unitsSeen.get(e.type) ?? 0) + e.qty);
}

export function validateRecord(t: TransportRecord) {
  ok(keys(t, "version cargo next totals stats walks log"), "record keys");
  ok(t.version === "vessels-1" && t.cargo === "cargo-1", "rule ids");
  ok(nat(t.next), "id counter");
  ok(t.totals && typeof t.totals === "object" && Object.entries(t.totals).every(([k, n]) => k in cargoCatalog.items && nat(n)), "totals");
  ok(keys(t.stats, "launched boarded landed loaded unloaded rejected collisions exhausted crossings arrivals walks") && Object.values(t.stats).every(nat), "stats");
  ok(Array.isArray(t.log) && t.log.length <= 48 && t.log.every((e) => keys(e, "tick kind vessel entity detail") && nat(e.tick) && [e.kind, e.vessel, e.entity, e.detail].every((s) => typeof s === "string" && s.length <= 80)), "log");
  ok(Array.isArray(t.walks) && t.walks.length <= 16, "walks");
  for (const k of t.walks)
    ok(
      keys(k, "entity kind path index speed purpose replans") &&
        nat(k.replans) &&
        k.replans <= 2 &&
        typeof k.entity === "string" &&
        ["actor", "wild"].includes(k.kind) &&
        Array.isArray(k.path) &&
        k.path.length >= 1 &&
        k.path.length <= 256 &&
        k.path.every(unit) &&
        nat(k.index) &&
        k.index < k.path.length &&
        fin(k.speed) &&
        k.speed > 0 &&
        k.speed <= 2.4 &&
        typeof k.purpose === "string" &&
        k.purpose.length <= 24,
      "walk " + k.entity,
    );
}

function vessel(v: Vessel, r: TRegion, departures: boolean, neighbours: (f: TRegion["id"]) => readonly string[]) {
  ok(
    keys(v, "id type owner up forward velocity alt durability energy odometer status passengers animals cargo order launched"),
    "vessel keys",
  );
  ok(/^Vessel-[1-9]\d*$/.test(v.id) && vesselTypes.includes(v.type), "vessel id/type");
  const p = vesselProfile(v.type);
  ok(ownerOk(v.owner), "vessel owner");
  ok(unit(v.up) && unit(v.forward) && tangentTo(v.up, v.forward), "vessel pose");
  ok(Array.isArray(v.velocity) && v.velocity.length === 3 && v.velocity.every(fin) && Math.hypot(...v.velocity) <= p.maxSpeed + 3 + 1e-6, "vessel velocity");
  ok(region(v.up) === r.id || (departures && neighbours(r.id).includes(region(v.up))), "vessel region");
  ok(fin(v.alt) && Math.abs(v.alt) < 1e4, "vessel alt");
  ok(fin(v.durability) && v.durability >= 0 && v.durability <= p.durability, "durability within limit");
  ok(fin(v.energy) && v.energy >= 0 && v.energy <= p.range, "remaining range within limit");
  ok(fin(v.odometer) && v.odometer >= 0, "odometer");
  ok(vesselStatuses.includes(v.status), "status");
  ok(nat(v.launched), "launch tick");
  ok(Array.isArray(v.passengers) && v.passengers.length <= p.passengers, "passenger capacity");
  ok(Array.isArray(v.animals) && v.animals.length <= p.animals, "animal capacity");
  ok(Array.isArray(v.cargo) && v.cargo.length <= 64, "cargo entries");
  const seats = new Set<number>();
  for (const x of v.passengers) {
    ok(keys(x, "id seat") && typeof x.id === "string" && nat(x.seat) && x.seat < p.seats.length && !seats.has(x.seat), "seat");
    seats.add(x.seat);
  }
  const pens = new Set<number>();
  for (const x of v.animals) {
    ok(keys(x, "id kind pen wild") && (x.kind as AnimalKind) in animalCatalog && nat(x.pen) && x.pen < p.pens.length && !pens.has(x.pen), "pen");
    ok(p.animalSizes.includes(animalCatalog[x.kind].size), "animal size on " + v.type);
    pens.add(x.pen);
    if (x.kind === "deer") ok(x.wild === null && /^Deer-/.test(x.id), "deer aboard");
    else ok(x.wild !== null && validWild(x.wild) && x.wild.id === x.id && x.wild.species === x.kind, "animal record");
  }
  for (const c of v.cargo) ok(nat(c.slot) && c.slot < p.cargoSlots.length, "cargo slot");
  ok(cargoKg(v) <= p.cargoKg + 1e-6, "cargo mass limit");
  ok(payloadOf(v) <= p.payloadKg + 1e-6, "total payload limit");
  ok(Math.abs(heelOf(v)) <= p.heelMoment + 1e-6, "stability");
  if (v.order) {
    const o = v.order;
    ok(keys(o, "waypoints index planned dest held astern") && nat(o.held) && typeof o.astern === "boolean" && Array.isArray(o.waypoints) && o.waypoints.length >= 1 && o.waypoints.length <= 512 && o.waypoints.every(unit), "order");
    ok(nat(o.index) && o.index < o.waypoints.length && fin(o.planned) && o.planned >= 0 && typeof o.dest === "string" && o.dest.length <= 24, "order fields");
  }
}

/**
 * Whole-planet transport validation. `departures`: vessels may sit in a
 * neighbouring region until `migrate` moves them (the same allowance actors
 * and wildlife have between the step and the migration).
 */
export function validateTransport(p: TPlanet, neighbours: (f: TRegion["id"]) => readonly string[], departures = false) {
  const t = p.transport;
  ok(t, "transport record");
  validateRecord(t);
  const units = new Map<string, number>();
  const itemIds = new Set<string>();
  const vesselIds = new Set<string>();
  const storeIds = new Set<string>();
  const aboard = new Set<string>();
  const actors = new Map<string, { r: TRegion; a: TRegion["actors"][number] }>();
  for (const r of p.regions) for (const a of r.actors) actors.set(a.id, { r, a });
  const wild = new Set(p.regions.flatMap((r) => (r.wildlife ?? []).map((x) => x.id)));
  let top = 0;
  for (const r of p.regions) {
    ok(Array.isArray(r.vessels) && Array.isArray(r.stores), "region transport lists");
    ok(r.vessels!.length <= 16 && r.stores!.length <= 32, "region transport counts");
    for (const v of r.vessels!) {
      vessel(v, r, departures, neighbours);
      ok(!vesselIds.has(v.id), "duplicate vessel " + v.id);
      vesselIds.add(v.id);
      top = Math.max(top, Number(v.id.split("-")[1]));
      for (const c of v.cargo) {
        const { slot: _s, ...e } = c;
        void _s;
        entry(e, false, units, itemIds);
      }
      for (const x of [...v.passengers, ...v.animals]) {
        ok(!aboard.has(x.id), "entity aboard twice: " + x.id);
        aboard.add(x.id);
      }
      for (const x of v.passengers) {
        const a = actors.get(x.id);
        ok(a && !a.a.id.startsWith("Deer") && a.a.policy !== "orbit" && a.a.policy !== "survey", "passenger " + x.id);
        // Riding the hull: same direction, hence the same region once migrated.
        ok(dot(a.a.up, v.up) > 1 - 1e-9, "passenger " + x.id + " off the hull");
      }
      for (const x of v.animals) {
        if (x.wild) ok(!wild.has(x.id), "animal both aboard and ashore: " + x.id);
        else {
          const a = actors.get(x.id);
          ok(a && dot(a.a.up, v.up) > 1 - 1e-9, "deer " + x.id + " off the hull");
        }
      }
    }
    for (const s of r.stores!) {
      ok(keys(s, "id up owner items") && /^Store-[1-9]\d*$/.test(s.id) && !storeIds.has(s.id), "store id");
      storeIds.add(s.id);
      top = Math.max(top, Number(s.id.split("-")[1]));
      ok(unit(s.up) && region(s.up) === r.id && ownerOk(s.owner), "store pose/owner");
      ok(Array.isArray(s.items) && s.items.length >= 1 && s.items.length <= 32, "store items");
      for (const e of s.items) entry(e, false, units, itemIds);
    }
  }
  for (const id of itemIds) top = Math.max(top, Number(id.split("-")[1]));
  ok(t.next >= top, "id counter behind ids");
  // Conservation: every unit of every type is in exactly one store or hold.
  for (const type of new Set([...units.keys(), ...Object.keys(t.totals)]))
    ok((units.get(type) ?? 0) === (t.totals[type] ?? 0), "conservation of " + type);
  for (const k of t.walks) {
    ok(!aboard.has(k.entity), "walking while aboard: " + k.entity);
    ok(k.kind === "actor" ? actors.has(k.entity) : wild.has(k.entity), "walker " + k.entity);
  }
  ok(new Set(t.walks.map((k) => k.entity)).size === t.walks.length, "duplicate walk");
  return { vessels: vesselIds.size, aboard: aboard.size };
}

/** Wildlife carried in holds (ids must stay unique world-wide). */
export const animalsAboard = (p: TPlanet) =>
  p.regions.flatMap((r) => (r.vessels ?? []).flatMap((v) => v.animals.filter((x) => x.wild).map((x) => x.wild!)));

/**
 * Fence a transport tick: every vessel survives, moves at most its speed
 * limit plus the strongest current it may enter (per tick, + 1 mm
 * rounding), and carries exactly the same passengers, animals and cargo.
 */
export function fenceVessels(prior: TPlanet, next: TPlanet, distance: (a: V, b: V) => number) {
  const before = new Map(prior.regions.flatMap((r) => (r.vessels ?? []).map((v) => [v.id, v] as const)));
  const after = new Map(next.regions.flatMap((r) => (r.vessels ?? []).map((v) => [v.id, v] as const)));
  ok(before.size === after.size, "vessel count changed during a tick");
  for (const [id, b] of before) {
    const a = after.get(id);
    ok(a, "vessel lost: " + id);
    const p = vesselProfile(a.type);
    ok(a.type === b.type, "vessel type changed");
    ok(distance(b.up, a.up) <= (p.maxSpeed + p.maxCurrent) * vesselCatalog.dt + 1e-3, "vessel " + id + " moved too far (teleport)");
    const ids = (v: Vessel) => JSON.stringify([v.passengers, v.animals.map((x) => [x.id, x.pen]), v.cargo.map((c) => [c.id, c.qty])]);
    // Deaths aboard (ecology) may only remove entries.
    if (ids(a) !== ids(b)) {
      ok(a.cargo.length === b.cargo.length && a.passengers.every((x) => b.passengers.some((y) => y.id === x.id && y.seat === x.seat)) && a.animals.every((x) => b.animals.some((y) => y.id === x.id)), "manifest changed during a tick");
    }
  }
}
