// Maritime vehicles, passengers, animals and cargo (Phase 12A.1R.2-OPT.4R.4-M2).
//
// Rule `vessels-1` with item rule `cargo-1`, active only in worlds whose
// model names them (natural6). Headless and deterministic: vessel state is
// region data in the checkpoint, simulated by the region owner after the
// actor and wildlife step, and moved between regions by `migrate` together
// with everything aboard.
//
// Physics (no CFD): a point hull with heading, water-relative velocity,
// quadratic drag scaled by displacement, keel damping of sideways motion,
// propulsion (pole, oars or sail with a wind polar), river currents from
// the hydrology, wind drift, a yaw-rate limit and buoyancy (the hull rides
// the authoritative water surface with a payload-dependent draft). Every
// substep is validated against the authoritative water at 11 hull-outline points:
// a move into land, shallow water, a forbidden environment, rapids, a too
// strong current or another hull is rejected (the hull stops; an impact
// above 0.3 m/s costs durability). Nothing is ever placed: positions only
// change by integrated motion.
//
// Helm: a vessel with an order steers toward its next waypoint and picks
// the clear heading closest to it from probes ahead of the bow (local
// sensing, at most ~30 m). Orders come from the host (feasibility checked
// in `route.ts`); NPC policies never see them.
import { cross, dot, mix, normal, region, tangent, type Face, type V } from "../planet/geometry";
import { authority, type CargoRule, type ModelWorld, type TransportRule } from "../biosphere/authority";
import { characterShape } from "../biosphere/body";
import { species2Config } from "../biosphere/ecosystems";
import { walker } from "../biosphere/terrain";
import { clean, isBird, type Fauna, type Wild } from "../biosphere/wildlife";
import {
  animalCatalog,
  cargoCatalog,
  consumption,
  dragOf,
  requiredDepth,
  thrustOf,
  vesselCatalog,
  vesselProfile,
  vesselTypes,
  draftOf,
  type AnimalKind,
  type CargoCategory,
  type HullPoint,
  type ItemType,
  type VesselProfile,
  type VesselType,
  type WaterEnv,
} from "./catalog";
import { along, hullWater, turning, walkRoute, waterRoute } from "./route";
import { waters, windAt } from "./water";


export type CargoEntry = {
  id: string;
  type: ItemType;
  category: CargoCategory;
  qty: number;
  unitKg: number;
  kg: number;
  /** An NPC id or `community:<CONTINENT>`. */
  owner: string;
};
export type Stowed = CargoEntry & { slot: number };
export type Passenger = { id: string; seat: number };
/** An animal aboard: a wildlife walker carried with its full record, or a deer actor (held in its region). */
export type Aboard = { id: string; kind: AnimalKind; pen: number; wild: Wild | null };
/** `astern`: the first leg is backed off astern (leaving a bow-in berth). */
export type Order = { waypoints: V[]; index: number; planned: number; dest: string; held: number; astern: boolean };
export const vesselStatuses = ["moored", "underway", "drifting", "exhausted", "disabled"] as const;
export type VesselStatus = (typeof vesselStatuses)[number];
export type Vessel = {
  id: string;
  type: VesselType;
  owner: string;
  up: V;
  forward: V;
  /** Ground velocity (m/s, tangent vector). */
  velocity: V;
  /** Water surface elevation at the hull (m). */
  alt: number;
  durability: number;
  /** Remaining operational range (m at the reference load). */
  energy: number;
  odometer: number;
  status: VesselStatus;
  passengers: Passenger[];
  animals: Aboard[];
  cargo: Stowed[];
  order: Order | null;
  launched: number;
};
export type Store = { id: string; up: V; owner: string; items: CargoEntry[] };
export type Walk = { entity: string; kind: "actor" | "wild"; path: V[]; index: number; speed: number; purpose: string; replans: number };
export type TransportEvent = { tick: number; kind: string; vessel: string; entity: string; detail: string };
export type TransportRecord = {
  version: TransportRule;
  cargo: CargoRule;
  next: number;
  /** Units in existence per item type: every unit is in exactly one store or hold. */
  totals: Record<string, number>;
  stats: {
    launched: number;
    boarded: number;
    landed: number;
    loaded: number;
    unloaded: number;
    rejected: number;
    collisions: number;
    exhausted: number;
    crossings: number;
    arrivals: number;
    walks: number;
  };
  walks: Walk[];
  log: TransportEvent[];
};
/** Region state the transport rules use (a subset of `Region`). */
export type TRegion = {
  id: Face;
  tick: number;
  seed: number;
  radius: number;
  owner: string;
  epoch: number;
  actors: { id: string; up: V; forward: V; policy: string; distance: number; vitals: { health: number } }[];
  wildlife?: Wild[];
  vessels?: Vessel[];
  stores?: Store[];
};
export type TPlanet = {
  regions: TRegion[];
  transport?: TransportRecord;
  fauna?: Fauna;
  populations?: { continent: string; founders: string[] }[];
};

export const emptyTransport = (): TransportRecord => ({
  version: "vessels-1",
  cargo: "cargo-1",
  next: 0,
  totals: {},
  stats: {
    launched: 0,
    boarded: 0,
    landed: 0,
    loaded: 0,
    unloaded: 0,
    rejected: 0,
    collisions: 0,
    exhausted: 0,
    crossings: 0,
    arrivals: 0,
    walks: 0,
  },
  walks: [],
  log: [],
});

// ------------------------------------------------------------ helpers ----
const round = (x: number) => Math.round(x * 1e7) / 1e7;
const roundV = (v: V): V => [round(v[0]), round(v[1]), round(v[2])];
const scale = (v: V, s: number): V => [v[0] * s, v[1] * s, v[2] * s];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const len = (v: V) => Math.hypot(v[0], v[1], v[2]);
/** Project a tangent vector onto the tangent plane at `up`, keeping its length. */
function carry(up: V, v: V): V {
  const l = len(v);
  if (l < 1e-12) return [0, 0, 0];
  const t = mix(v, 1, up, -dot(v, up));
  const m = len(t);
  return m < 1e-12 ? [0, 0, 0] : scale(t, l / m);
}
const rotate = (up: V, f: V, angle: number): V => normal(mix(f, Math.cos(angle), cross(up, f), Math.sin(angle)));
/** Signed angle (rad) from tangent `a` to tangent `b` about `up` (positive toward cross(up, a)). */
const angleTo = (up: V, a: V, b: V) => Math.atan2(dot(cross(up, a), b), dot(a, b));
/** Starboard (right) tangent of a heading. */
export const starboard = (up: V, forward: V): V => normal(cross(forward, up));
/** A hull point (x starboard, z bow) on the sphere. */
export function hullAt(w: ModelWorld, up: V, forward: V, h: HullPoint): V {
  let v = up;
  if (h[2]) v = w.travel({ up, forward }, h[2]).up;
  if (h[0]) {
    const f = tangent(v, forward);
    v = w.travel({ up: v, forward: starboard(v, f) }, h[0]).up;
  }
  return v;
}

export function payloadOf(v: Pick<Vessel, "passengers" | "animals" | "cargo">) {
  return (
    v.passengers.length * vesselCatalog.npcKg +
    v.animals.reduce((s, a) => s + animalCatalog[a.kind].kg, 0) +
    v.cargo.reduce((s, c) => s + c.kg, 0)
  );
}
export const cargoKg = (v: Pick<Vessel, "cargo">) => v.cargo.reduce((s, c) => s + c.kg, 0);
/** Heeling moment (kg·m, positive to starboard) of everything aboard. */
export function heelOf(v: Pick<Vessel, "type" | "passengers" | "animals" | "cargo">) {
  const p = vesselProfile(v.type);
  return (
    v.passengers.reduce((s, x) => s + vesselCatalog.npcKg * p.seats[x.seat][0], 0) +
    v.animals.reduce((s, x) => s + animalCatalog[x.kind].kg * p.pens[x.pen][0], 0) +
    v.cargo.reduce((s, x) => s + x.kg * p.cargoSlots[x.slot][0], 0)
  );
}
const speedOf = (v: Vessel) => len(v.velocity);

function log(t: TransportRecord, e: TransportEvent) {
  t.log.push(e);
  if (t.log.length > 48) t.log.splice(0, t.log.length - 48);
}

/** Every vessel of a planet with its region. */
export function allVessels(p: TPlanet) {
  return p.regions.flatMap((r) => (r.vessels ?? []).map((v) => ({ v, r })));
}
export function findVessel(p: TPlanet, id: string) {
  return allVessels(p).find((x) => x.v.id === id);
}
function findActor(p: TPlanet, id: string) {
  for (const r of p.regions) {
    const a = r.actors.find((x) => x.id === id);
    if (a) return { a, r };
  }
}
function findWild(p: TPlanet, id: string) {
  for (const r of p.regions) {
    const x = r.wildlife?.find((y) => y.id === id);
    if (x) return { x, r };
  }
}
function findStore(p: TPlanet, id: string) {
  for (const r of p.regions) {
    const s = r.stores?.find((x) => x.id === id);
    if (s) return { s, r };
  }
}
/** Actor and wildlife ids the transport rules move this tick (passengers, deer aboard, walkers led). */
export function heldIds(p: TPlanet) {
  const held = new Set<string>();
  if (!p.transport) return held;
  for (const { v } of allVessels(p)) {
    for (const x of v.passengers) held.add(x.id);
    for (const x of v.animals) if (!x.wild) held.add(x.id);
  }
  for (const k of p.transport.walks) held.add(k.entity);
  return held;
}
export const aboardOf = (p: TPlanet, id: string) =>
  allVessels(p).find(({ v }) => v.passengers.some((x) => x.id === id) || v.animals.some((x) => x.id === id))?.v;

/** Continent community of an NPC (from the checkpoint's population records). */
export function communityOf(p: TPlanet, id: string) {
  const c = p.populations?.find((q) => q.founders.includes(id));
  return c ? "community:" + c.continent : null;
}
const humanoid = (a: { id: string; policy: string }) => !a.id.startsWith("Deer") && a.policy !== "orbit" && a.policy !== "survey";
const kindOfAnimal = (id: string, species?: string): AnimalKind | null =>
  id.startsWith("Deer-") ? "deer" : species === "hare" ? "hare" : species === "ibex" ? "ibex" : null;

// ------------------------------------------------------------ capacity ----
export type Addition = { npc?: true; animal?: AnimalKind; cargo?: { kg: number } };
/** Reason the addition would break a limit of the vessel, or null. Also picks the seat, pen or slot. */
export function capacity(v: Vessel, add: Addition): { reason: string } | { reason: null; index: number } {
  const p = vesselProfile(v.type);
  let extra = 0,
    moment = 0,
    index = -1;
  const base = heelOf(v);
  const pick = (points: readonly HullPoint[], used: Set<number>, kg: number, many = false) => {
    let best = -1,
      score = Infinity;
    points.forEach((h, i) => {
      if (!many && used.has(i)) return;
      const s = Math.abs(base + kg * h[0]);
      if (s < score - 1e-9) {
        score = s;
        best = i;
      }
    });
    return best;
  };
  if (add.npc) {
    if (v.passengers.length >= p.passengers) return { reason: "passenger slots full" };
    index = pick(p.seats, new Set(v.passengers.map((x) => x.seat)), vesselCatalog.npcKg);
    extra = vesselCatalog.npcKg;
    moment = extra * p.seats[index][0];
  } else if (add.animal) {
    const a = animalCatalog[add.animal];
    if (!p.animalSizes.includes(a.size)) return { reason: `animal size ${a.size} not allowed on ${v.type}` };
    if (v.animals.length >= p.animals) return { reason: "animal slots full" };
    index = pick(p.pens, new Set(v.animals.map((x) => x.pen)), a.kg);
    extra = a.kg;
    moment = extra * p.pens[index][0];
  } else if (add.cargo) {
    const kg = add.cargo.kg;
    if (!(Number.isFinite(kg) && kg > 0)) return { reason: "invalid cargo mass" };
    if (cargoKg(v) + kg > p.cargoKg + 1e-9) return { reason: `cargo ${round(cargoKg(v) + kg)} kg exceeds ${p.cargoKg} kg` };
    index = pick(p.cargoSlots, new Set(), kg, true);
    extra = kg;
    moment = kg * p.cargoSlots[index][0];
  } else return { reason: "nothing to add" };
  const total = payloadOf(v) + extra;
  if (total > p.payloadKg + 1e-9) return { reason: `payload ${round(total)} kg exceeds ${p.payloadKg} kg` };
  if (Math.abs(base + moment) > p.heelMoment + 1e-9) return { reason: "unstable: heeling moment" };
  return { reason: null, index };
}

// ------------------------------------------------------------- physics ----
type Ctx = { w: ModelWorld; tick: number; t: TransportRecord; all: Vessel[] };

/**
 * Hull outline at the waterline (11 points): the centre, the stem and the
 * stern, the beam amidships and the shoulders and quarters (where the hull
 * is still 0.8 of its beam a third of the length from the middle, as the
 * GLB hulls are), so no part of the waterplane overhangs land unchecked.
 */
const hullPoints = (p: VesselProfile): HullPoint[] => {
  const b = p.beam / 2,
    l = p.length / 2;
  return [
    [0, 0, 0],
    [0, 0, l],
    [0, 0, -l],
    [b, 0, 0],
    [-b, 0, 0],
    [0.8 * b, 0, 0.6 * l],
    [-0.8 * b, 0, 0.6 * l],
    [0.8 * b, 0, -0.6 * l],
    [-0.8 * b, 0, -0.6 * l],
    [0.4 * b, 0, 0.85 * l],
    [-0.4 * b, 0, 0.85 * l],
  ];
};
/**
 * Depth shortfall (m, summed over the hull outline points) of a pose whose
 * every point is allowed water: 0 when the hull floats freely; Infinity on
 * land, in forbidden water, in rapids or against another hull.
 */
function hullDeficit(ctx: Ctx, v: Vessel, p: VesselProfile, up: V, forward: V, payload: number) {
  const W = waters(ctx.w);
  const need = requiredDepth(p, payload);
  let short = 0;
  for (const h of hullPoints(p)) {
    const s = W.at(hullAt(ctx.w, up, forward, h));
    if (!s.env || !p.waters.includes(s.env) || s.current > p.maxCurrent || s.fall >= 0.5) return Infinity;
    short += Math.max(0, need - s.depth);
  }
  for (const o of ctx.all) if (o !== v && ctx.w.distance(o.up, up) < 0.45 * (p.length + vesselProfile(o.type).length)) return Infinity;
  return short;
}
/** Is the hull at (up, forward) in allowed water for its payload, clear of other hulls? */
function hullClear(ctx: Ctx, v: Vessel, p: VesselProfile, up: V, forward: V, payload: number) {
  const W = waters(ctx.w);
  const need = requiredDepth(p, payload);
  for (const h of hullPoints(p)) {
    const q = hullAt(ctx.w, up, forward, h);
    const s = W.at(q);
    if (!s.env) return "shore";
    if (!p.waters.includes(s.env)) return "water " + s.env;
    if (s.depth < need) return "shallow";
    if (s.current > p.maxCurrent || s.fall >= 0.5) return "current";
  }
  for (const o of ctx.all) {
    if (o === v) continue;
    const q = vesselProfile(o.type);
    if (ctx.w.distance(o.up, up) < 0.45 * (p.length + q.length)) return "hull " + o.id;
  }
  return "";
}

const arrivalRadius = (p: VesselProfile) => Math.max(0.6, 0.1 * p.length);
/**
 * Berthing guidance: on the final leg of a berth order (approach point →
 * berth, surveyed with the hull along the line), once the hull is within
 * 0.8 m of the line, heading along it within 0.12 rad and short of the
 * berth: the line's plane normal and the creep speed. Null otherwise.
 */
function berthing(w: ModelWorld, v: Vessel, p: VesselProfile, payload: number) {
  const o = v.order;
  if (!o || o.astern || o.index !== o.waypoints.length - 1 || o.waypoints.length < 2) return null;
  const a = o.waypoints[o.waypoints.length - 2],
    b = o.waypoints[o.waypoints.length - 1];
  const total = w.distance(a, b);
  if (total < 0.5) return null;
  const side = normal(cross(a, b));
  const xt = Math.asin(Math.max(-1, Math.min(1, dot(v.up, side)))) * w.radius;
  if (Math.abs(xt) > 0.8) return null;
  const line = tangent(v.up, cross(side, v.up));
  if (Math.abs(angleTo(v.up, v.forward, line)) > 0.12) return null;
  const dist = w.distance(v.up, b);
  if (dist > total + 1) return null;
  void payload;
  const speed = dist < 0.1 || (dist < arrivalRadius(p) && typeof findLanding(w, v, p, 0.3, walker) !== "string") ? 0 : Math.min(p.maxSpeed, 0.25 + 0.15 * Math.max(0, dist - 0.5), dist < p.length ? 0.28 : Infinity);
  return { side, speed };
}

/** Sail polar: thrust share by the angle (rad) between heading and the wind's direction. */
function polar(theta: number) {
  const d = (theta * 180) / Math.PI;
  if (d <= 90) return 0.75 + 0.25 * Math.sin(theta);
  if (d <= 140) return 1 - ((d - 90) / 50) * 0.75;
  // Close-hauled into the wind: auxiliary oars only.
  return 0.25;
}

/** Helm decision once per tick: heading and throttle (−0.5…1), from probes ahead (local sensing). */
function helm(ctx: Ctx, v: Vessel, p: VesselProfile, payload: number) {
  const o = v.order!;
  const w = ctx.w;
  let wp = o.waypoints[o.index];
  let dist = w.distance(v.up, wp);
  let last = o.index === o.waypoints.length - 1;
  // Waypoints are passed within a hull length; the berth approach point
  // (the one before the berth) must be reached closely: it is where the
  // hull has room to turn onto the final leg.
  const passRadius = () => (o.index === o.waypoints.length - 2 ? Math.max(1, 0.15 * p.length) : Math.max(3, p.length));
  const uf = dot(v.velocity, v.forward);
  // Backing off a bow-in berth: straight astern, no turn, slowly.
  if (o.astern && o.index === 0) {
    if (dist < Math.max(1, 0.15 * p.length)) {
      o.astern = false;
      o.index = Math.min(o.index + 1, o.waypoints.length - 1);
      return { heading: v.forward, throttle: uf < -0.05 ? 0.5 : 0, arrived: false };
    }
    const want = -Math.min(1, 0.3 + 0.2 * dist);
    // Keep the heading; the stern is aimed by backing along the planned leg.
    return { heading: v.forward, throttle: Math.max(-0.6, Math.min(0.6, (want - uf) / (0.3 * p.maxSpeed))), arrived: false };
  }
  while (!last && dist < passRadius()) {
    o.index++;
    wp = o.waypoints[o.index];
    dist = w.distance(v.up, wp);
    last = o.index === o.waypoints.length - 1;
  }
  // Alongside short of the berth: held there for several ticks, slow, near
  // it, and a body can step ashore from here.
  if (last && (o.held >= 3 || speedOf(v) < 0.05) && dist < Math.max(2, 0.6 * p.length) && speedOf(v) < 0.3 && typeof findLanding(w, v, p, 0.3, walker) !== "string")
    return { heading: v.forward, throttle: uf > 0.05 ? -0.5 : 0, arrived: speedOf(v) < 0.15 };
  // At the berth: arrived once slow, with a safe landing from where the
  // hull lies (else berthing guidance creeps on to within 0.1 m).
  if (last && dist < arrivalRadius(p) && (dist < 0.1 || typeof findLanding(w, v, p, 0.3, walker) !== "string"))
    return { heading: v.forward, throttle: uf > 0.05 ? -0.5 : 0, arrived: speedOf(v) < 0.15 };
  // Wedged for several ticks: back straight off astern before trying again.
  const bearing = dist > 1e-6 ? tangent(v.up, wp) : v.forward;
  // Far off the bearing with room to turn where the hull lies (a berth's
  // departure point, open water): stop and turn before making way.
  const turnInPlace = { heading: bearing, throttle: uf > 0.05 ? -0.5 : uf < -0.05 ? 0.5 : 0, arrived: false };
  if (!last && Math.abs(angleTo(v.up, v.forward, bearing)) > 0.6 && speedOf(v) < 0.5 && hullWater(w, p, payload, v.up)) return turnInPlace;
  // Held: work free, alternately astern and ahead toward the waypoint side.
  if (o.held >= 3 && o.held % 12 < 4) return { heading: v.forward, throttle: -0.5, arrived: false };
  if (o.held >= 3 && o.held % 12 >= 8) return { heading: rotate(v.up, v.forward, Math.sign(angleTo(v.up, v.forward, bearing)) * 0.6), throttle: 0.4, arrived: false };
  // Braking: reverse thrust plus drag stop the loaded hull at about this rate.
  const mass = p.hullKg + payload;
  // (conservative: 60 % of the reverse thrust alone, no drag).
  const decel = (0.6 * 0.5 * thrustOf(p)) / mass;
  const stopping = (d: number) => Math.sqrt(2 * decel * Math.max(0, d)) + 0.1;
  // Final leg (validated straight from the approach point): pivot onto the
  // line first, then creep in along it.
  if (last) {
    // Pure pursuit of the surveyed leg (approach point → berth): aim at the
    // point 3 m further along the line than the hull's projection; berthing
    // guidance takes over once on the line (see `berthing`).
    let aim = bearing;
    if (o.waypoints.length >= 2) {
      const a = o.waypoints[o.waypoints.length - 2];
      const total = w.distance(a, wp);
      if (total > 0.5) {
        const lineDir = tangent(a, wp);
        const off = w.distance(a, v.up);
        const along = off > 1e-6 ? off * Math.cos(Math.abs(angleTo(a, lineDir, tangent(a, v.up)))) : 0;
        const t = Math.min(total, Math.max(0, along) + 3);
        const target = t >= total ? wp : w.travel({ up: a, forward: lineDir }, t).up;
        if (w.distance(v.up, target) > 1e-3) aim = tangent(v.up, target);
      }
    }
    const err = angleTo(v.up, v.forward, aim);
    if (Math.abs(err) > 0.12) return { heading: aim, throttle: uf > 0.05 ? -0.5 : uf < -0.05 ? 0.5 : 0, arrived: false };
    // Within a hull length of the berth: below the impact speed (0.3 m/s),
    // so touching the bank costs no durability.
    const want = Math.min(p.maxSpeed, 0.25 + 0.15 * Math.max(0, dist - 0.5), stopping(dist - 0.5), dist < p.length ? 0.28 : Infinity);
    return { heading: aim, throttle: Math.max(-0.5, Math.min(1, (want - uf) / (0.3 * p.maxSpeed))), arrived: false };
  }
  const look = Math.max(1.5 * p.length, 4 * speedOf(v), 4);
  const step = 0.75;
  const offsets = [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1, 1.5, -1.5, 2, -2, 2.6, -2.6];
  // Probe the whole hull (bow, stern, beam) at points ahead along a heading.
  const sensed = (dir: V, reach: number) => {
    for (let d = Math.min(step, reach); d <= reach + 1e-9; d += step) {
      const ahead = w.travel({ up: v.up, forward: dir }, d);
      if (hullClear(ctx, v, p, ahead.up, ahead.forward, payload)) return false;
    }
    return true;
  };
  // Can the hull swing from its heading to `dir` where it lies (the bow and
  // stern sweep through water deep enough)?
  const swing = (dir: V) => {
    const a = angleTo(v.up, v.forward, dir);
    // Steps that move the bow at most 0.25 m.
    const n = Math.ceil(Math.abs(a) / Math.min(0.12, 0.5 / p.length));
    for (let i = 1; i <= n; i++) if (hullClear(ctx, v, p, v.up, rotate(v.up, v.forward, (a * i) / n), payload)) return false;
    return true;
  };
  const reach = last ? Math.min(look, Math.max(step, dist - 0.5)) : look;
  const approach = o.index === o.waypoints.length - 2;
  for (const off of offsets) {
    const dir = rotate(v.up, bearing, off);
    if (!sensed(dir, reach) || !swing(dir)) continue;
    // Final leg: a slow approach (about 0.15 m/s per metre to go); the
    // approach point and confined water ahead also slow the hull (it must
    // be able to stop within the clear water it senses).
    let free = reach;
    while (free < look && sensed(dir, Math.min(look, free + step))) free += step;
    // Distance along the plan to the approach point: brake in time for it.
    let ahead = dist;
    for (let k = o.index; k < o.waypoints.length - 2; k++) ahead += w.distance(o.waypoints[k], o.waypoints[k + 1]);
    const brake = Math.min(approach ? 0.6 + 0.2 * dist : p.maxSpeed, stopping(ahead - 0.5));
    const want = Math.min(p.maxSpeed, brake, free >= look ? p.maxSpeed : 0.4 + 0.25 * free) * Math.max(0.35, Math.cos(Math.min(Math.abs(off), 1.2)));
    return { heading: dir, throttle: Math.max(-0.5, Math.min(1, (want - uf) / (0.3 * p.maxSpeed))), arrived: false };
  }
  // Nothing clear ahead but room to turn where the hull lies: stop and
  // turn toward the waypoint.
  if (hullWater(w, p, payload, v.up)) return turnInPlace;
  // Otherwise back off astern (pole, oars or sweeps) while turning toward
  // the side with more water.
  const left = sensed(rotate(v.up, v.forward, 1.2), look / 2),
    right = sensed(rotate(v.up, v.forward, -1.2), look / 2);
  return { heading: rotate(v.up, v.forward, left || !right ? 0.6 : -0.6), throttle: -0.4, arrived: false };
}

/** Near land? (a dry point within the boarding reach of the hull side) */
function ashore(w: ModelWorld, v: Vessel, p: VesselProfile) {
  const W = waters(w);
  for (let k = 0; k < 8; k++) {
    const dir = rotate(v.up, v.forward, (k * Math.PI) / 4);
    const q = w.travel({ up: v.up, forward: dir }, p.beam / 2 + p.reach).up;
    if (!W.at(q).env) return true;
  }
  return false;
}

function stepVessel(ctx: Ctx, v: Vessel) {
  const { w, tick, t } = ctx;
  const p = vesselProfile(v.type);
  const W = waters(w);
  const payload = payloadOf(v);
  const mass = p.hullKg + payload;
  const k = dragOf(p, mass);
  const crew = v.passengers.length >= p.crew;
  let steer = { heading: v.forward, throttle: 0, arrived: false };
  const propel = !!v.order && crew && v.energy > 0 && v.durability > 0;
  if (propel) steer = helm(ctx, v, p, payload);
  if (steer.arrived && v.order) {
    log(t, { tick, kind: "arrived", vessel: v.id, entity: "", detail: v.order.dest });
    t.stats.arrivals++;
    v.order = null;
    steer = { heading: v.forward, throttle: 0, arrived: false };
  }
  const dt = vesselCatalog.dt / vesselCatalog.substeps;
  const guide = propel ? berthing(w, v, p, payload) : null;
  // Without an order a sound hull is made fast (moored or at anchor): no
  // current or wind moves it. A hull with an order but no propulsion
  // (range exhausted, no crew) or a disabled hull drifts freely.
  const anchored = !v.order && v.durability > 0;
  let hit = "";
  for (let i = 0; i < vesselCatalog.substeps; i++) {
    const here = W.at(v.up);
    const cur = anchored ? ([0, 0, 0] as V) : scale(here.flow, here.current);
    const f = v.forward;
    const side = starboard(v.up, f);
    let u: V = mix(v.velocity, 1, cur, -1);
    const wind = anchored ? ([0, 0, 0] as V) : windAt(v.up, tick);
    // Propulsion.
    let thrust = 0;
    if (propel && steer.throttle !== 0) {
      let eff = 1;
      if (p.propulsion === "sail" && steer.throttle > 0) {
        const ws = len(wind);
        eff = ws > 1e-6 ? polar(Math.acos(Math.max(-1, Math.min(1, dot(f, wind) / ws)))) : 0.25;
      } else if (p.propulsion === "pole" && here.depth > 2.5) eff = 0.5; // paddling where the pole finds no bottom
      thrust = steer.throttle * thrustOf(p) * eff;
    }
    // Wind drift on the hull (and rig) when not under sail.
    const air = p.propulsion === "sail" && propel ? 0 : 0.6 * p.windage;
    const ul = len(u);
    const force = add(add(scale(f, thrust), scale(u, -k * ul)), scale(wind, air * len(wind)));
    u = add(u, scale(force, dt / mass));
    // Keel: damp the sideways component.
    const lat = dot(u, side);
    u = mix(u, 1, side, -lat * (1 - Math.exp(-dt / p.lateral)));
    const us = len(u);
    if (us > p.maxSpeed) u = scale(u, p.maxSpeed / us);
    // Turning: yaw-rate limit, with steerage way (pole and oars pivot slowly).
    let heading = f;
    if (propel) {
      const want = angleTo(v.up, f, tangent(v.up, steer.heading));
      const rate = p.turnRate * (p.pivot + (1 - p.pivot) * Math.min(1, Math.abs(dot(u, f)) / (0.5 * p.maxSpeed)));
      heading = rotate(v.up, f, Math.max(-rate * dt, Math.min(rate * dt, want)));
    }
    let ground = add(u, cur);
    if (guide) {
      // Berthing: the crew holds the hull on the surveyed line (pole, oars,
      // warps) and creeps along it; current and wind are held off.
      const line = tangent(v.up, cross(guide.side, v.up));
      const xt = Math.asin(Math.max(-1, Math.min(1, dot(v.up, guide.side)))) * w.radius;
      heading = line;
      u = mix(scale(line, guide.speed), 1, tangent(v.up, guide.side), -Math.sign(xt) * Math.min(0.2, Math.abs(xt) / dt));
      ground = u;
    }
    const d = len(ground) * dt;
    const moved = (h: V): [V, V] => {
      if (d <= 1e-9) return [v.up, h];
      const up = w.travel({ up: v.up, forward: normal(ground) }, d).up;
      return [up, tangent(up, h)];
    };
    // A hull already short of water (wedged on a shoal edge) may make any
    // move that reduces its shortfall without touching land: it can work
    // itself free, never deeper into the shallows.
    const wedged = hullDeficit(ctx, v, p, v.up, f, payload);
    const check = (a: V, b: V) => {
      const why = hullClear(ctx, v, p, a, b, payload);
      if (!why || wedged === 0 || wedged === Infinity || why !== "shallow") return why;
      return hullDeficit(ctx, v, p, a, b, payload) < wedged - 1e-6 ? "" : why;
    };
    let [up, fwd] = moved(heading);
    let why = d > 1e-9 || heading !== f ? check(up, fwd) : "";
    // A turn the hull has no room for (the stern would swing into the
    // shallows): try the move without the turn, then the turn alone.
    if (why && heading !== f && d > 1e-9) {
      [up, fwd] = moved(f);
      why = check(up, fwd);
      if (why && Math.abs(angleTo(v.up, f, heading)) > 1e-4 && !check(v.up, heading)) {
        // The way ahead is blocked but the hull can turn where it lies:
        // turn, stop, and count the tick as held (progress was refused).
        if (!hit) hit = why;
        up = v.up;
        fwd = heading;
        why = "";
        u = [0, 0, 0];
      }
    }
    if (why) {
      // Rejected: the hull stays where it is; the impact stops it.
      const impact = len(ground);
      if (impact > 0.3 && (why === "shore" || why === "shallow" || why.startsWith("hull"))) {
        v.durability = Math.max(0, round(v.durability - 10 * impact * impact));
      }
      if (!hit) hit = why;
      v.velocity = [0, 0, 0];
      continue;
    }
    if (propel && (thrust !== 0 || guide)) {
      const used = len(u) * dt * consumption(p, payload, here.env);
      v.energy = Math.max(0, v.energy - used);
    }
    const step = w.distance(v.up, up);
    v.up = up;
    v.forward = fwd;
    v.velocity = step > 1e-9 ? carry(up, ground) : [0, 0, 0];
    v.odometer += step;
  }
  if (v.order) v.order.held = hit ? Math.min(v.order.held + 1, 1000) : 0;
  // Held for 40 ticks in a row: the helm gives the voyage up where the hull
  // is (it anchors there; nothing is moved) rather than keep bumping.
  if (v.order && v.order.held >= 40) {
    log(t, { tick, kind: "aborted", vessel: v.id, entity: "", detail: `${v.order.dest}: held (${hit})` });
    v.order = null;
  }
  if (hit) {
    t.stats.collisions++;
    log(t, { tick, kind: "held", vessel: v.id, entity: "", detail: hit });
  }
  const before = v.status;
  const s = speedOf(v);
  if (v.durability <= 0) v.status = "disabled";
  else if (v.energy <= 0) v.status = "exhausted";
  else if (v.order && crew) v.status = "underway";
  else v.status = s < vesselCatalog.still ? "moored" : "drifting";
  if (v.status === "exhausted" && before !== "exhausted") {
    t.stats.exhausted++;
    log(t, { tick, kind: "exhausted", vessel: v.id, entity: "", detail: `odometer ${Math.round(v.odometer)} m` });
  }
  // Rest and repairs of the rig and crew while stationary at a shore.
  if (s < vesselCatalog.still && crew && v.energy < p.range && ashore(w, v, p)) {
    v.energy = Math.min(p.range, v.energy + p.regen);
    if (v.status === "exhausted" && v.energy > 0) v.status = v.order ? "underway" : "moored";
  }
  v.alt = W.at(v.up).surface;
  // Full precision: passengers share this pose and actor poses must stay
  // exactly orthonormal (validateRegion).
  v.up = normal(v.up);
  v.forward = tangent(v.up, v.forward);
  v.velocity = roundV(carry(v.up, v.velocity));
  v.energy = round(v.energy);
  v.odometer = round(v.odometer);
  v.alt = round(v.alt);
}

/**
 * One transport tick (after actors, wildlife, the fence and turnover):
 * reconcile life events, step every vessel, carry passengers, advance
 * approach walks. Deterministic (fixed region and vessel order).
 */
export function stepTransport(p: TPlanet, w: ModelWorld) {
  const t = p.transport;
  if (!t) return;
  const tick = p.regions[0].tick;
  // Passengers that died (ecology turnover) leave the manifest: lifecycle, not a loss.
  for (const { v } of allVessels(p)) {
    v.passengers = v.passengers.filter((x) => {
      if (findActor(p, x.id)) return true;
      log(t, { tick, kind: "died-aboard", vessel: v.id, entity: x.id, detail: "" });
      return false;
    });
    v.animals = v.animals.filter((x) => {
      if (x.wild) {
        x.wild.age++;
        const life = species2Config.species.find((s) => s.id === x.wild!.species)!.reproduction;
        if (life.model === "sexual-lottery" && x.wild.age >= life.lifeSpanTicks) {
          if (p.fauna) p.fauna.deaths++;
          log(t, { tick, kind: "died-aboard", vessel: v.id, entity: x.id, detail: "age" });
          return false;
        }
        return true;
      }
      if (findActor(p, x.id)) return true;
      log(t, { tick, kind: "died-aboard", vessel: v.id, entity: x.id, detail: "" });
      return false;
    });
  }
  const all = allVessels(p).map((x) => x.v);
  const ctx: Ctx = { w, tick, t, all };
  for (const v of all) stepVessel(ctx, v);
  // Everyone aboard rides with the hull (same direction, same region).
  for (const { v, r } of allVessels(p)) {
    for (const x of v.passengers) {
      const a = findActor(p, x.id)!.a;
      a.up = v.up;
      a.forward = v.forward;
    }
    for (const x of v.animals) {
      if (x.wild) {
        x.wild.up = v.up;
        x.wild.forward = v.forward;
        x.wild.alt = v.alt;
        x.wild.speed = 0;
        x.wild.climb = 0;
        x.wild.state = "rest";
        x.wild.target = null;
        Object.assign(x.wild, clean(x.wild));
      } else {
        const a = findActor(p, x.id)!.a;
        a.up = v.up;
        a.forward = v.forward;
      }
    }
    void r;
  }
  stepWalks(p, w);
}

// --------------------------------------------------------------- walks ----
function stepWalks(p: TPlanet, w: ModelWorld) {
  const t = p.transport!;
  const tick = p.regions[0].tick;
  const A = authority(w);
  t.walks = t.walks.filter((k) => {
    const actor = k.kind === "actor" ? findActor(p, k.entity) : undefined;
    const wild = k.kind === "wild" ? findWild(p, k.entity) : undefined;
    const body = actor?.a ?? wild?.x;
    if (!body) {
      log(t, { tick, kind: "walk-ended", vessel: "", entity: k.entity, detail: "gone" });
      return false;
    }
    const { radius, cap } = walkerOf(k.entity, wild?.x.species);
    let budget = k.speed * vesselCatalog.dt;
    while (budget > 1e-9 && k.index < k.path.length) {
      const goal = k.path[k.index];
      const d = w.distance(body.up, goal);
      const go = Math.min(d, budget);
      const next = go >= d - 1e-9 ? goal : w.travel({ up: body.up, forward: tangent(body.up, goal) }, go).up;
      // The rest of the planned leg is re-validated as the planner judged it
      // (a whole leg, not the 1-tick sub-step, whose slope sampling differs);
      // the last half metre of a leg is inside the validated segment.
      const stop = go > 1e-9 && d > 0.5 ? A.blocked(body.up, goal, radius, cap, tick) : undefined;
      if (stop) {
        // Re-plan once from here (the step sampled the ground differently
        // from the plan, or a ford flooded); otherwise the walk ends here.
        const final = k.path[k.path.length - 1];
        const again = k.replans < 2 ? walkRoute(w, (a, b, r, c) => A.blocked(a, b, r, c, tick), radius, cap, body.up, final, 150) : null;
        if (again?.ok) {
          k.path = again.waypoints.slice(1);
          k.index = 0;
          k.replans++;
          continue;
        }
        log(t, { tick, kind: "walk-blocked", vessel: "", entity: k.entity, detail: stop.reason + (stop.obstacle ? " " + stop.obstacle : "") });
        return false;
      }
      const heading = go > 1e-9 ? tangent(body.up, goal) : body.forward;
      body.up = normal(next);
      body.forward = tangent(body.up, mix(heading, 1, body.up, 0));
      if (actor) actor.a.distance = round(actor.a.distance + go);
      budget -= go;
      if (go >= d - 1e-9) k.index++;
    }
    if (wild) {
      const s = A.relief.sample(wild.x.up);
      wild.x.alt = s.height;
      wild.x.state = "walk";
      wild.x.speed = k.speed;
      Object.assign(wild.x, clean(wild.x));
    }
    if (k.index >= k.path.length) {
      log(t, { tick, kind: "walk-done", vessel: "", entity: k.entity, detail: k.purpose });
      return false;
    }
    return true;
  });
}
export function walkerOf(id: string, species?: string) {
  if (species) {
    const s = species2Config.species.find((x) => x.id === species)!;
    const l = s.locomotion as { slope: number; step: number; width: number; wade: number; current: number; speed: number };
    return { radius: species === "ibex" ? 0.35 : 0.15, cap: { slope: l.slope, step: l.step, width: l.width, wade: l.wade, current: l.current, speed: l.speed, efficiency: 1 }, speed: l.speed };
  }
  return { radius: characterShape(id).radius, cap: walker, speed: 1.2 };
}

// ------------------------------------------------------------ commands ----
export type Command =
  | { kind: "launch"; type: VesselType; at: V; forward: V; owner: string }
  | { kind: "provision"; at: V; owner: string; items: { type: ItemType; qty: number }[] }
  | { kind: "walk"; entity: string; to: V; purpose?: string }
  | { kind: "board"; vessel: string; entity: string }
  | { kind: "disembark"; vessel: string; entity: string; to?: V }
  | { kind: "load"; vessel: string; store: string; item: string; qty: number; by: string }
  | { kind: "unload"; vessel: string; item: string; qty: number; by: string; to?: V }
  | { kind: "voyage"; vessel: string; to: V; dest: string; berth?: V }
  | { kind: "stop"; vessel: string };
export type CommandResult = { ok: true; detail?: unknown } | { ok: false; reason: string };

/** Regions a command touches (the issuer must own every one at the epoch it saw). */
export function commandRegions(p: TPlanet, c: Command): Face[] {
  const out = new Set<Face>();
  const vessel = "vessel" in c ? findVessel(p, c.vessel) : undefined;
  if (vessel) out.add(vessel.r.id);
  if ("entity" in c) {
    const a = findActor(p, c.entity) ?? findWild(p, c.entity);
    if (a) out.add(a.r.id);
  }
  if (c.kind === "load") {
    const s = findStore(p, c.store);
    if (s) out.add(s.r.id);
  }
  if ((c.kind === "launch" || c.kind === "provision") && c.at) out.add(region(normal(c.at)));
  if ((c.kind === "disembark" || c.kind === "unload") && c.to) out.add(region(normal(c.to)));
  return [...out];
}

const unitV = (v: unknown): v is V =>
  Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && Math.abs(Math.hypot(...(v as number[])) - 1) < 1e-6;
const posInt = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0;

/**
 * Apply one transport command to a planet (mutates it on success; on a
 * rejection only the rejection counter and log change). The caller has
 * checked authority (region owner and epoch).
 */
export function applyCommand(p: TPlanet, w: ModelWorld, c: Command): CommandResult {
  const t = p.transport;
  if (!t) return { ok: false, reason: "transport rules not active" };
  const tick = p.regions[0].tick;
  const result = run(p, w, t, c);
  if (!result.ok) {
    t.stats.rejected++;
    log(t, { tick, kind: "rejected:" + c.kind, vessel: "vessel" in c ? String(c.vessel) : "", entity: "entity" in c ? String(c.entity) : "", detail: result.reason.slice(0, 64) });
  }
  return result;
}

function run(p: TPlanet, w: ModelWorld, t: TransportRecord, c: Command): CommandResult {
  const tick = p.regions[0].tick;
  const A = authority(w);
  const W = waters(w);
  const fail = (reason: string): CommandResult => ({ ok: false, reason });
  if (!c || typeof c !== "object") return fail("invalid command");
  switch (c.kind) {
    case "launch": {
      if (!vesselTypes.includes(c.type)) return fail("unknown vessel type");
      if (!unitV(c.at) || !unitV(c.forward) || Math.abs(dot(c.at, c.forward)) > 1e-6) return fail("invalid pose");
      if (typeof c.owner !== "string" || !c.owner) return fail("invalid owner");
      const prof = vesselProfile(c.type);
      const v: Vessel = {
        id: "Vessel-" + (t.next + 1),
        type: c.type,
        owner: c.owner,
        up: normal(c.at),
        forward: tangent(normal(c.at), c.forward),
        velocity: [0, 0, 0],
        alt: 0,
        durability: prof.durability,
        energy: prof.range,
        odometer: 0,
        status: "moored",
        passengers: [],
        animals: [],
        cargo: [],
        order: null,
        launched: tick,
      };
      const ctx: Ctx = { w, tick, t, all: allVessels(p).map((x) => x.v) };
      const why = hullClear(ctx, v, prof, v.up, v.forward, 0);
      if (why) return fail("launch site: " + why);
      v.alt = round(W.at(v.up).surface);
      t.next++;
      p.regions.find((r) => r.id === region(v.up))!.vessels!.push(v);
      t.stats.launched++;
      log(t, { tick, kind: "launched", vessel: v.id, entity: "", detail: c.type });
      return { ok: true, detail: { id: v.id } };
    }
    case "provision": {
      if (!unitV(c.at) || typeof c.owner !== "string" || !/^(community:CONTINENT_[ABC]|[A-Za-z][\w-]{0,23})$/.test(c.owner))
        return fail("invalid provision");
      if (!Array.isArray(c.items) || !c.items.length || c.items.length > 8) return fail("invalid items");
      for (const it of c.items) {
        if (!(it.type in cargoCatalog.items)) return fail("unknown item " + String(it.type));
        if (!posInt(it.qty) || it.qty > 500) return fail("invalid quantity");
      }
      if (!A.standable(c.at, 0.3) || A.depth(c.at) > 0) return fail("store site not dry standable ground");
      const r = p.regions.find((x) => x.id === region(c.at))!;
      const s: Store = { id: "Store-" + ++t.next, up: roundV(c.at), owner: c.owner, items: [] };
      for (const it of c.items) {
        const def = cargoCatalog.items[it.type];
        s.items.push({ id: "Item-" + ++t.next, type: it.type, category: def.category, qty: it.qty, unitKg: def.kg, kg: round(it.qty * def.kg), owner: c.owner });
        t.totals[it.type] = (t.totals[it.type] ?? 0) + it.qty;
      }
      r.stores!.push(s);
      log(t, { tick, kind: "provisioned", vessel: "", entity: s.id, detail: c.items.map((x) => x.qty + " " + x.type).join(", ").slice(0, 64) });
      return { ok: true, detail: { id: s.id, items: s.items.map((x) => x.id) } };
    }
    case "walk": {
      if (!unitV(c.to)) return fail("invalid target");
      if (t.walks.some((k) => k.entity === c.entity)) return fail("already walking");
      if (aboardOf(p, c.entity)) return fail("aboard a vessel");
      const actor = findActor(p, c.entity),
        wild = actor ? undefined : findWild(p, c.entity);
      if (actor && !(humanoid(actor.a) || actor.a.id.startsWith("Deer-"))) return fail("this actor cannot be led");
      if (wild && (isBird(wild.x.species) || !kindOfAnimal(c.entity, wild.x.species))) return fail("this animal cannot be led");
      const body = actor?.a ?? wild?.x;
      if (!body) return fail("unknown entity");
      const { radius, cap, speed } = walkerOf(c.entity, wild?.x.species);
      if (!A.standable(c.to, radius, cap)) return fail("target not standable");
      const r = walkRoute(w, A.blocked, radius, cap, body.up, c.to, 150);
      if (!r.ok) return fail("no walking route: " + r.reason);
      t.walks.push({ entity: c.entity, kind: actor ? "actor" : "wild", path: r.waypoints.slice(1), index: 0, speed: round(Math.min(speed, 1.4)), purpose: (c.purpose ?? "approach").slice(0, 24), replans: 0 });
      t.stats.walks++;
      log(t, { tick, kind: "walk", vessel: "", entity: c.entity, detail: `${Math.round(r.metres)} m` });
      return { ok: true, detail: { metres: round(r.metres), waypoints: r.waypoints.length } };
    }
    case "board": {
      const found = findVessel(p, c.vessel);
      if (!found) return fail("unknown vessel");
      const v = found.v,
        prof = vesselProfile(v.type);
      if (aboardOf(p, c.entity)) return fail("already aboard");
      if (t.walks.some((k) => k.entity === c.entity)) return fail("still walking");
      const actor = findActor(p, c.entity),
        wild = actor ? undefined : findWild(p, c.entity);
      if (!actor && !wild) return fail("unknown entity");
      let add: Addition;
      if (actor && humanoid(actor.a)) add = { npc: true };
      else {
        const kind = kindOfAnimal(c.entity, wild?.x.species);
        if (!kind || (wild && isBird(wild.x.species))) return fail("not transportable");
        add = { animal: kind };
      }
      const body = actor?.a ?? wild!.x;
      const cond = conditions(w, v, prof);
      if (cond) return fail(cond);
      const anchor = nearestAnchor(w, v, prof, body.up);
      if (anchor.metres > prof.reach) return fail(`too far: ${anchor.metres.toFixed(2)} m from the boarding point`);
      const radius = actor ? characterShape(c.entity).radius : walkerOf(c.entity, wild!.x.species).radius;
      const path = gangway(w, body.up, anchor.at, radius);
      if (path) return fail("boarding path blocked: " + path);
      const cap = capacity(v, add);
      if (cap.reason !== null) return fail(cap.reason);
      if (add.npc) v.passengers.push({ id: c.entity, seat: cap.index });
      else if (wild) {
        // The animal leaves its region list and rides in the hold with its full record.
        wild.r.wildlife = wild.r.wildlife!.filter((x) => x.id !== c.entity);
        v.animals.push({ id: c.entity, kind: add.animal!, pen: cap.index, wild: clean({ ...wild.x, up: v.up, forward: v.forward, alt: v.alt, speed: 0, climb: 0, state: "rest", target: null }) });
      } else v.animals.push({ id: c.entity, kind: add.animal!, pen: cap.index, wild: null });
      if (actor) {
        actor.a.up = v.up;
        actor.a.forward = v.forward;
      }
      t.stats.boarded++;
      log(t, { tick, kind: "boarded", vessel: v.id, entity: c.entity, detail: (add.npc ? "seat " : "pen ") + cap.index });
      return { ok: true, detail: { index: cap.index, payload: round(payloadOf(v)) } };
    }
    case "disembark": {
      const found = findVessel(p, c.vessel);
      if (!found) return fail("unknown vessel");
      const v = found.v,
        prof = vesselProfile(v.type);
      const pi = v.passengers.findIndex((x) => x.id === c.entity),
        ai = v.animals.findIndex((x) => x.id === c.entity);
      if (pi < 0 && ai < 0) return fail("not aboard this vessel");
      if (speedOf(v) >= vesselCatalog.still) return fail("vessel is moving");
      const animal = ai >= 0 ? v.animals[ai] : null;
      const radius = animal?.wild ? walkerOf(c.entity, animal.wild.species).radius : characterShape(c.entity).radius;
      const cap = animal?.wild ? walkerOf(c.entity, animal.wild.species).cap : walker;
      const landing = c.to ? safeLanding(w, v, prof, normal(c.to), radius, cap) : findLanding(w, v, prof, radius, cap);
      if (typeof landing === "string") return fail(landing);
      if (pi >= 0) v.passengers.splice(pi, 1);
      else v.animals.splice(ai, 1);
      const to = normal(landing.at);
      const dest = p.regions.find((r) => r.id === region(to))!;
      if (animal?.wild) {
        const s = A.relief.sample(to);
        dest.wildlife!.push(clean({ ...animal.wild, up: to, forward: tangent(to, landing.facing), alt: s.height, state: "rest", speed: 0, climb: 0, target: null, home: to, homeAlt: s.height }));
      } else {
        const a = findActor(p, c.entity)!;
        a.a.up = to;
        a.a.forward = tangent(to, landing.facing);
        if (a.r !== dest) {
          a.r.actors = a.r.actors.filter((x) => x !== a.a);
          dest.actors.push(a.a);
        }
      }
      t.stats.landed++;
      log(t, { tick, kind: "landed", vessel: v.id, entity: c.entity, detail: `${landing.metres.toFixed(2)} m` });
      return { ok: true, detail: { at: to, metres: round(landing.metres) } };
    }
    case "load": {
      const found = findVessel(p, c.vessel);
      if (!found) return fail("unknown vessel");
      const v = found.v,
        prof = vesselProfile(v.type);
      const st = findStore(p, c.store);
      if (!st) return fail("unknown store");
      const entry = st.s.items.find((x) => x.id === c.item);
      if (!entry) return fail("item not in store");
      if (!posInt(c.qty)) return fail("invalid quantity");
      if (c.qty > entry.qty) return fail(`only ${entry.qty} ${entry.type} in store`);
      const own = ownership(p, w, c.by, entry.owner, v, st.s.up);
      if (own) return fail(own);
      const cond = conditions(w, v, prof);
      if (cond) return fail(cond);
      const anchor = nearestAnchor(w, v, prof, st.s.up);
      if (anchor.metres > prof.reach + 1) return fail(`store ${anchor.metres.toFixed(2)} m from the vessel`);
      const kg = round(c.qty * entry.unitKg);
      const cap = capacity(v, { cargo: { kg } });
      if (cap.reason !== null) return fail(cap.reason);
      const moved = c.qty === entry.qty ? entry : { ...entry, id: "Item-" + ++t.next, qty: c.qty, kg };
      if (moved !== entry) {
        entry.qty -= c.qty;
        entry.kg = round(entry.qty * entry.unitKg);
      } else st.s.items = st.s.items.filter((x) => x !== entry);
      v.cargo.push({ ...moved, slot: cap.index });
      if (!st.s.items.length) st.r.stores = st.r.stores!.filter((x) => x !== st.s);
      t.stats.loaded++;
      log(t, { tick, kind: "loaded", vessel: v.id, entity: moved.id, detail: `${c.qty} ${entry.type} (${kg} kg)` });
      return { ok: true, detail: { item: moved.id, kg, cargoKg: round(cargoKg(v)), payload: round(payloadOf(v)) } };
    }
    case "unload": {
      const found = findVessel(p, c.vessel);
      if (!found) return fail("unknown vessel");
      const v = found.v,
        prof = vesselProfile(v.type);
      const entry = v.cargo.find((x) => x.id === c.item);
      if (!entry) return fail("item not aboard");
      if (!posInt(c.qty) || c.qty > entry.qty) return fail("invalid quantity");
      if (speedOf(v) >= vesselCatalog.still) return fail("vessel is moving");
      const landing = c.to ? safeLanding(w, v, prof, normal(c.to), 0.3, walker) : findLanding(w, v, prof, 0.3, walker);
      if (typeof landing === "string") return fail(landing);
      const own = ownership(p, w, c.by, entry.owner, v, landing.at);
      if (own) return fail(own);
      const to = roundV(landing.at);
      const dest = p.regions.find((r) => r.id === region(to))!;
      let s = dest.stores!.find((x) => x.owner === entry.owner && w.distance(x.up, to) <= 1);
      if (!s) {
        s = { id: "Store-" + ++t.next, up: to, owner: entry.owner, items: [] };
        dest.stores!.push(s);
      }
      const kg = round(c.qty * entry.unitKg);
      const { slot: _slot, ...plain } = entry;
      void _slot;
      const moved: CargoEntry = c.qty === entry.qty ? plain : { ...plain, id: "Item-" + ++t.next, qty: c.qty, kg };
      if (c.qty === entry.qty) v.cargo = v.cargo.filter((x) => x !== entry);
      else {
        entry.qty -= c.qty;
        entry.kg = round(entry.qty * entry.unitKg);
      }
      s.items.push(moved);
      t.stats.unloaded++;
      log(t, { tick, kind: "unloaded", vessel: v.id, entity: moved.id, detail: `${c.qty} ${entry.type} → ${s.id}` });
      return { ok: true, detail: { item: moved.id, store: s.id, at: to } };
    }
    case "voyage": {
      const found = findVessel(p, c.vessel);
      if (!found) return fail("unknown vessel");
      const v = found.v,
        prof = vesselProfile(v.type);
      if (!unitV(c.to)) return fail("invalid destination");
      if (v.durability <= 0) return fail("vessel disabled");
      if (v.passengers.length < prof.crew) return fail("no crew aboard for propulsion");
      const payload = payloadOf(v);
      const W2 = W.at(c.to);
      if (!W2.env) return fail("destination is not water");
      if (!prof.waters.includes(W2.env)) return fail(`destination water ${W2.env} not allowed for ${v.type}`);
      // A berth (heading given) is reached along a straight final leg from an
      // approach point with room to turn; a plain destination needs room to
      // turn itself.
      let goal = c.to;
      if (c.berth !== undefined) {
        if (!unitV(c.berth) || Math.abs(dot(c.berth, c.to)) > 1e-6) return fail("invalid berth heading");
        const leg = berthLeg(w, v.type, payload, c.to, c.berth);
        if (typeof leg === "string") return fail(leg);
        goal = leg;
      } else if (!hullWater(w, prof, payload, c.to)) return fail(`destination too shallow or confined for the loaded hull (${requiredDepth(prof, payload).toFixed(2)} m, ${turning(prof).toFixed(1)} m turning circle)`);
      // Leaving a berth without room to turn: back straight off astern to the
      // point the berth was approached from (it has room to turn).
      let start = v.up;
      if (!hullWater(w, prof, payload, v.up)) {
        const out = backOff(w, v.type, payload, v.up, v.forward);
        if (typeof out === "string") return fail("no room to leave: " + out);
        start = out;
      }
      const per = consumption(prof, payload, null);
      const r = waterRoute(w, prof, payload, start, goal, Math.min(v.energy / per, prof.range * 2));
      if (!r.ok) return fail(r.reason === "no route" ? `no ${prof.waters.join("/")} route at ${requiredDepth(prof, payload).toFixed(2)} m draft within the remaining range` : r.reason);
      if (start !== v.up) {
        r.metres += w.distance(v.up, start);
        r.waypoints.unshift(v.up);
      }
      if (goal !== c.to) {
        r.metres += w.distance(goal, c.to);
        r.waypoints.push(c.to);
      }
      if (r.metres * per * 1.1 > v.energy) return fail(`range: ${Math.round(r.metres)} m route needs ${Math.round(r.metres * per * 1.1)} of ${Math.round(v.energy)} m`);
      v.order = { waypoints: r.waypoints.slice(1), index: 0, planned: round(r.metres), dest: String(c.dest ?? "").slice(0, 24), held: 0, astern: start !== v.up };
      v.status = "underway";
      log(t, { tick, kind: "voyage", vessel: v.id, entity: "", detail: `${Math.round(r.metres)} m to ${v.order.dest}` });
      return { ok: true, detail: { metres: round(r.metres), waypoints: r.waypoints.length, expanded: r.expanded } };
    }
    case "stop": {
      const found = findVessel(p, c.vessel);
      if (!found) return fail("unknown vessel");
      found.v.order = null;
      log(t, { tick, kind: "stopped", vessel: found.v.id, entity: "", detail: "" });
      return { ok: true };
    }
  }
  return fail("unknown command");
}

/** Water conditions and motion for boarding and loading. */
function conditions(w: ModelWorld, v: Vessel, p: VesselProfile) {
  if (speedOf(v) >= vesselCatalog.still) return "vessel is moving";
  const s = waters(w).at(v.up);
  if (!s.env) return "vessel aground";
  if (s.env === "ocean") return "open ocean: no boarding or loading";
  if (s.current > p.boardCurrent) return `current ${s.current.toFixed(2)} m/s too strong`;
  if (v.durability <= 0) return "vessel disabled";
  return "";
}
function nearestAnchor(w: ModelWorld, v: Vessel, p: VesselProfile, to: V) {
  let best = { at: v.up, metres: Infinity };
  for (const h of p.boarding) {
    const at = hullAt(w, v.up, v.forward, h);
    const m = w.distance(at, to);
    if (m < best.metres) best = { at, metres: m };
  }
  return best;
}
/** A gangway or step between shore and deck: no trunk, rock, log or cliff in between. */
function gangway(w: ModelWorld, from: V, to: V, radius: number) {
  const A = authority(w);
  let top = -Infinity;
  const pts = along(w, from, to, 0.2);
  const start = A.relief.sample(from).height;
  for (const q of pts) {
    for (const o of A.flora?.solids(q, radius + 2) ?? []) if (w.distance(o.up, q) < o.radius + radius) return o.asset;
    const s = A.relief.sample(q);
    top = Math.max(top, s.height);
  }
  if (top - Math.max(start, 0) > 1.2) return "cliff";
  return "";
}
/** Who may move an item: its owner or a member of the owning community, at hand (aboard, or within 2 m ashore). */
function ownership(p: TPlanet, w: ModelWorld, by: string, owner: string, v: Vessel, site: V) {
  const a = findActor(p, by);
  if (!a || !humanoid(a.a)) return "unknown or unsuitable handler";
  if (owner !== by && owner !== communityOf(p, by)) return `${by} does not own ${owner}`;
  const aboard = v.passengers.some((x) => x.id === by);
  if (!aboard && w.distance(a.a.up, site) > 2) return `${by} is not at hand`;
  return "";
}
type Landing = { at: V; metres: number; facing: V };
function safeLanding(w: ModelWorld, v: Vessel, p: VesselProfile, to: V, radius: number, cap: typeof walker): Landing | string {
  const A = authority(w);
  const anchor = nearestAnchor(w, v, p, to);
  if (anchor.metres > p.reach) return `landing ${anchor.metres.toFixed(2)} m from the boarding point (reach ${p.reach} m)`;
  if (!A.standable(to, radius, cap)) return "landing not standable";
  if (A.depth(to) > 0.3) return "landing water too deep";
  // Slope over 0.5 m in four directions. The directions are fixed by the
  // landing point alone (not the hull's heading), so a surveyed landing
  // gives the same answer from any berth pose that reaches it.
  const h0 = A.relief.sample(to).height;
  const f = tangent(to, Math.abs(to[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  for (let k = 0; k < 4; k++) {
    const q = w.travel({ up: to, forward: rotate(to, f, (k * Math.PI) / 2) }, 0.5).up;
    if (Math.abs(A.relief.sample(q).height - h0) / 0.5 > Math.tan((25 * Math.PI) / 180)) return "landing slope too steep";
  }
  const path = gangway(w, anchor.at, to, radius);
  if (path) return "landing path blocked: " + path;
  // The surrounding area is reachable: at least four of eight 1.5 m moves are clear.
  let open = 0;
  for (let k = 0; k < 8; k++) {
    const q = w.travel({ up: to, forward: rotate(to, f, (k * Math.PI) / 4) }, 1.5).up;
    if (!A.blocked(to, q, radius, cap)) open++;
  }
  if (open < 4) return "landing enclosed";
  return { at: to, metres: anchor.metres, facing: tangent(to, mix(to, 1, anchor.at, -1)) };
}
function findLanding(w: ModelWorld, v: Vessel, p: VesselProfile, radius: number, cap: typeof walker): Landing | string {
  let reason = "no safe landing within reach";
  for (const h of p.boarding) {
    const at = hullAt(w, v.up, v.forward, h);
    const out = starboard(v.up, v.forward);
    const side = h[0] >= 0 ? out : scale(out, -1);
    for (let d = 0.4; d <= p.reach + 1e-9; d += 0.2)
      for (const off of [0, 0.4, -0.4, 0.8, -0.8]) {
        const q = w.travel({ up: at, forward: rotate(at, tangent(at, side), off) }, d).up;
        const l = safeLanding(w, v, p, q, radius, cap);
        if (typeof l !== "string") return l;
        reason = l;
      }
  }
  return "no safe landing within reach (" + reason + ")";
}

/**
 * Approach point of a berth: one and a half hull lengths astern along the
 * berth heading, with room to turn, and a straight final leg on which the
 * hull (oriented along the berth) floats everywhere. The reason otherwise.
 */
export function berthLeg(w: ModelWorld, type: VesselType, payloadKg: number, to: V, berth: V): V | string {
  const p = vesselProfile(type);
  const fwd = tangent(to, berth);
  if (!hullOk(w, type, payloadKg, to, fwd)) return "berth too shallow or confined for the loaded hull";
  const back = w.travel({ up: to, forward: scale(fwd, -1) }, 1.5 * p.length);
  if (!hullWater(w, p, payloadKg, back.up)) return "no room to turn at the berth approach";
  for (const q of along(w, back.up, to, 0.75)) if (!hullOk(w, type, payloadKg, q, tangent(q, fwd))) return "final leg to the berth obstructed";
  return back.up;
}

/** Where a berthed hull can back off to: straight astern (1–3 hull lengths) to water with room to turn. */
export function backOff(w: ModelWorld, type: VesselType, payloadKg: number, up: V, forward: V): V | string {
  const p = vesselProfile(type);
  const fwd = tangent(up, forward);
  let reason = "no room to turn astern";
  for (const turn of [0, 0.15, -0.15, 0.3, -0.3])
    for (const k of [1, 1.5, 2, 2.5, 3]) {
      const dir = rotate(up, scale(fwd, -1), turn);
      const back = w.travel({ up, forward: dir }, k * p.length);
      if (!hullWater(w, p, payloadKg, back.up)) continue;
      // The hull keeps its heading while backing (a slight crab astern).
      const blocked = along(w, up, back.up, 0.75).find((q) => !hullOk(w, type, payloadKg, q, tangent(q, fwd)));
      if (!blocked) return back.up;
      reason = "astern leg obstructed";
    }
  return reason;
}

/** Eleven-point hull outline check without other vessels (harbour search, tests). */
export function hullOk(w: ModelWorld, type: VesselType, payloadKg: number, up: V, forward: V) {
  const t = emptyTransport();
  const v = { id: "", type, up, forward } as unknown as Vessel;
  return !hullClear({ w, tick: 0, t, all: [] }, v, vesselProfile(type), up, forward, payloadKg);
}
/** Safe landing for a body from a berthed hull, or the reason there is none. */
export function landingFrom(w: ModelWorld, type: VesselType, up: V, forward: V, radius = 0.3, cap: typeof walker = walker) {
  const v = { id: "", type, up, forward, velocity: [0, 0, 0] } as unknown as Vessel;
  return findLanding(w, v, vesselProfile(type), radius, cap);
}

/** Presentation of a vessel (no hidden state): pose, draft, heel and what is aboard where. */
export function vesselView(v: Vessel) {
  const p = vesselProfile(v.type);
  const payload = payloadOf(v);
  return {
    id: v.id,
    type: v.type,
    up: v.up,
    forward: v.forward,
    alt: v.alt,
    speed: round(speedOf(v)),
    draft: round(draftOf(p, payload)),
    heel: round(Math.atan((heelOf(v) / p.heelMoment) * 0.12)),
    status: v.status,
    energy: v.energy,
    durability: v.durability,
    payload: round(payload),
    passengers: v.passengers.map((x) => ({ id: x.id, seat: x.seat })),
    animals: v.animals.map((x) => ({ id: x.id, kind: x.kind, pen: x.pen })),
    cargo: v.cargo.map((x) => ({ type: x.type, qty: x.qty, slot: x.slot, kg: x.kg })),
  };
}
export const storeView = (s: Store) => ({ id: s.id, up: s.up, owner: s.owner, items: s.items.map((x) => ({ type: x.type, qty: x.qty })) });
export type VesselView = ReturnType<typeof vesselView>;
export type StoreView = ReturnType<typeof storeView>;
/** Water environment at a point (evidence and tests). */
export const environmentAt = (w: ModelWorld, v: V): WaterEnv | null => waters(w).at(v).env;

/** The helm decision a vessel would take now (tests and diagnostics; no state change). */
export function helmFor(w: ModelWorld, v: Vessel, all: Vessel[]) {
  const copy = structuredClone(v);
  return helm({ w, tick: 0, t: emptyTransport(), all: all.map((x) => (x.id === v.id ? copy : x)) }, copy, vesselProfile(v.type), payloadOf(v));
}
