// Versioned vehicle and cargo catalogs (Phase 12A.1R.2-OPT.4R.4-M2).
//
// `vessels-1` fixes every limit of the three maritime vehicle types and
// `cargo-1` the stable item types that can be carried. Both are frozen
// simulation design values: a later change gets a new rule id instead of
// silently altering worlds that recorded these ids.
//
// Headless: no DOM, WebGL or Three.js. The renderer reads the hull frame
// (seats, pens, cargo slots, boarding anchors) from here and from the GLB
// catalog, never the other way round.

export const vesselTypes = ["RAFT", "BOAT", "SAILBOAT"] as const;
export type VesselType = (typeof vesselTypes)[number];
export const waterEnvs = ["river", "lake", "coast", "ocean"] as const;
export type WaterEnv = (typeof waterEnvs)[number];
export const animalSizes = ["small", "medium", "large"] as const;
export type AnimalSize = (typeof animalSizes)[number];
export const propulsions = ["pole", "oars", "sail"] as const;
export type Propulsion = (typeof propulsions)[number];

/** A point in the hull frame: x to starboard, y up from the waterline, z toward the bow (m). */
export type HullPoint = readonly [number, number, number];

export type VesselProfile = {
  type: VesselType;
  /** GLB asset id of the hull (catalog.json). */
  asset: string;
  passengers: number;
  animals: number;
  animalSizes: readonly AnimalSize[];
  /** Largest cargo mass (kg) and largest total payload: passengers + animals + cargo (kg). */
  cargoKg: number;
  payloadKg: number;
  /** Capability limits. */
  maxSpeed: number;
  /** Acceleration from rest at the reference load (m/s²). */
  acceleration: number;
  /** Largest yaw rate (rad/s) with steerage way; pole and oars can pivot slowly at rest. */
  turnRate: number;
  pivot: number;
  /** Minimum water depth (m) under every hull point. */
  minDepth: number;
  waters: readonly WaterEnv[];
  /** Operational range (m) at the reference load (half payload) in calm water. */
  range: number;
  /** Range recovered per tick while moored with crew aboard (m). */
  regen: number;
  durability: number;
  propulsion: Propulsion;
  /** Crew aboard needed for propulsion (pole, oars and sail all need hands). */
  crew: number;
  /** Strongest water current the hull may enter (m/s); rapids and falls are refused. */
  maxCurrent: number;
  /** Hull: length and beam (m), empty mass (kg), waterplane area (m²), draft when empty (m). */
  length: number;
  beam: number;
  hullKg: number;
  waterplane: number;
  baseDraft: number;
  /** Lateral damping time (s): keel and hull resistance to sideways motion. */
  lateral: number;
  /** Bare-hull windage (drag area, m²) for passive drift. */
  windage: number;
  /** Largest heeling moment from asymmetric loading (kg·m) before the hull is unstable. */
  heelMoment: number;
  /** Boarding reach (m) from a boarding anchor (sides and bow): a step, a plank or a gangplank. */
  reach: number;
  /** Strongest current at the hull for boarding and loading (m/s). */
  boardCurrent: number;
  boarding: readonly HullPoint[];
  seats: readonly HullPoint[];
  pens: readonly HullPoint[];
  cargoSlots: readonly HullPoint[];
};

/** `vessels-1`: the brief's suggested profiles plus the physical parameters they need. */
export const vesselCatalog = Object.freeze({
  id: "vessels-1" as const,
  /** Simulated seconds per tick and physics substeps per tick (as wildlife-1). */
  dt: 1,
  substeps: 4,
  /** Body mass of a humanoid passenger (kg); `characterShape` uses 70 kg. */
  npcKg: 70,
  /** Sea water deeper than this is open ocean; shallower sea water is coast (the shelf). */
  shelfDepth: 12,
  /** Steady wind (m/s) driving sails and passive drift. */
  wind: 5,
  /** A vessel slower than this (m/s) counts as stationary (boarding, loading, mooring). */
  still: 0.2,
  /** Keel clearance (m) added to the loaded draft. */
  clearance: 0.1,
  types: Object.freeze({
    RAFT: {
      type: "RAFT",
      asset: "raft-01",
      passengers: 2,
      animals: 1,
      animalSizes: ["small"],
      cargoKg: 80,
      payloadKg: 250,
      maxSpeed: 1.5,
      acceleration: 0.3,
      turnRate: 0.35,
      pivot: 0.4,
      minDepth: 0.3,
      waters: ["river", "lake"],
      range: 100,
      regen: 0.5,
      durability: 60,
      propulsion: "pole",
      crew: 1,
      maxCurrent: 1.2,
      length: 3,
      beam: 1.6,
      hullKg: 120,
      waterplane: 4.3,
      baseDraft: 0.1,
      lateral: 2.5,
      windage: 0.1,
      heelMoment: 45,
      reach: 1.6,
      boardCurrent: 0.9,
      boarding: [
        [0.85, 0.18, 0],
        [-0.85, 0.18, 0],
        [0, 0.18, 1.45],
      ],
      seats: [
        [0.35, 0.18, -0.6],
        [-0.35, 0.18, -0.6],
      ],
      pens: [[0, 0.18, 0.85]],
      cargoSlots: [
        [0.4, 0.18, 0.35],
        [-0.4, 0.18, 0.35],
      ],
    },
    BOAT: {
      type: "BOAT",
      asset: "boat-01",
      passengers: 4,
      animals: 2,
      animalSizes: ["small", "medium"],
      cargoKg: 300,
      payloadKg: 800,
      maxSpeed: 3,
      acceleration: 0.5,
      turnRate: 0.3,
      pivot: 0.3,
      minDepth: 0.8,
      waters: ["river", "lake", "coast"],
      range: 1000,
      regen: 5,
      durability: 150,
      propulsion: "oars",
      crew: 1,
      maxCurrent: 1.8,
      length: 5,
      beam: 1.8,
      hullKg: 220,
      waterplane: 6.3,
      baseDraft: 0.25,
      lateral: 1.5,
      windage: 0.2,
      heelMoment: 110,
      reach: 2,
      boardCurrent: 1.2,
      boarding: [
        [0.95, 0.4, -0.6],
        [-0.95, 0.4, -0.6],
        [0, 0.45, 2.4],
      ],
      seats: [
        [0.42, 0.25, -1.55],
        [-0.42, 0.25, -1.55],
        [0.42, 0.25, -0.55],
        [-0.42, 0.25, -0.55],
      ],
      pens: [
        [0.3, 0.2, 0.65],
        [-0.3, 0.2, 0.65],
      ],
      cargoSlots: [
        [0.35, 0.2, 1.45],
        [-0.35, 0.2, 1.45],
        [0, 0.2, 0.1],
      ],
    },
    SAILBOAT: {
      type: "SAILBOAT",
      asset: "sailboat-01",
      passengers: 8,
      animals: 4,
      animalSizes: ["small", "medium", "large"],
      cargoKg: 1200,
      payloadKg: 2500,
      maxSpeed: 6,
      acceleration: 0.35,
      turnRate: 0.18,
      pivot: 0.12,
      minDepth: 1.5,
      waters: ["coast", "ocean"],
      range: 10000,
      regen: 20,
      durability: 400,
      propulsion: "sail",
      crew: 1,
      maxCurrent: 1,
      length: 9,
      beam: 2.8,
      hullKg: 1800,
      waterplane: 16.4,
      baseDraft: 0.7,
      lateral: 0.8,
      windage: 0.3,
      heelMoment: 450,
      reach: 3,
      boardCurrent: 1,
      boarding: [
        [1.45, 0.75, -2.2],
        [-1.45, 0.75, -2.2],
        // Bow gangplank for landing bow-in.
        [0, 0.85, 4.4],
      ],
      seats: [
        [0.8, 0.75, -3.3],
        [-0.8, 0.75, -3.3],
        [0.8, 0.75, -2.5],
        [-0.8, 0.75, -2.5],
        [0.8, 0.75, -1.7],
        [-0.8, 0.75, -1.7],
        [0.6, 0.75, 2.6],
        [-0.6, 0.75, 2.6],
      ],
      pens: [
        [0.65, 0.6, 0.9],
        [-0.65, 0.6, 0.9],
        [0.65, 0.6, 1.8],
        [-0.65, 0.6, 1.8],
      ],
      cargoSlots: [
        [0.7, 0.6, -0.6],
        [-0.7, 0.6, -0.6],
        [0.7, 0.6, 0.1],
        [-0.7, 0.6, 0.1],
        [0, 0.6, 3.4],
      ],
    },
  }) as Readonly<Record<VesselType, VesselProfile>>,
});
export const vesselProfile = (t: VesselType): VesselProfile => vesselCatalog.types[t];

/** Animals that may travel: walkers with their size class and body mass (kg). */
export const animalCatalog = Object.freeze({
  hare: { size: "small", kg: 3.5 },
  ibex: { size: "medium", kg: 55 },
  // Deer are grazer actors (population.ts); `characterShape` gives 48 kg.
  deer: { size: "large", kg: 48 },
}) as Readonly<Record<"hare" | "ibex" | "deer", { size: AnimalSize; kg: number }>>;
export type AnimalKind = keyof typeof animalCatalog;

// ------------------------------------------------------------- cargo ----
export const cargoCategories = [
  "TOOLS",
  "OBJECTS",
  "WOOD",
  "STONE",
  "RAW_MATERIALS",
  "HARVESTED_PRODUCTS",
  "FOOD",
  "AGRICULTURAL_PRODUCTS",
] as const;
export type CargoCategory = (typeof cargoCategories)[number];
/**
 * `cargo-1` item types. Food is plant-only (the humanoid diet rule): no item
 * type is animal-derived. Unit masses in kg; `visual` names the GLB used to
 * show a stack of the item aboard.
 */
export const cargoCatalog = Object.freeze({
  id: "cargo-1" as const,
  items: Object.freeze({
    "stone-axe": { category: "TOOLS", kg: 1.2, visual: "crate-01" },
    "digging-stick": { category: "TOOLS", kg: 0.6, visual: "crate-01" },
    basket: { category: "OBJECTS", kg: 0.8, visual: "basket-01" },
    "water-gourd": { category: "OBJECTS", kg: 2, visual: "basket-01" },
    log: { category: "WOOD", kg: 22, visual: "log-01" },
    firewood: { category: "WOOD", kg: 4, visual: "branch-01" },
    stone: { category: "STONE", kg: 9, visual: "stone-01" },
    flint: { category: "STONE", kg: 1.5, visual: "crate-01" },
    fibre: { category: "RAW_MATERIALS", kg: 1, visual: "sack-01" },
    clay: { category: "RAW_MATERIALS", kg: 6, visual: "sack-01" },
    berries: { category: "HARVESTED_PRODUCTS", kg: 1, visual: "basket-01" },
    herbs: { category: "HARVESTED_PRODUCTS", kg: 0.3, visual: "basket-01" },
    roots: { category: "FOOD", kg: 1.5, visual: "sack-01" },
    nuts: { category: "FOOD", kg: 1, visual: "sack-01" },
    grain: { category: "AGRICULTURAL_PRODUCTS", kg: 5, visual: "sack-01" },
    seed: { category: "AGRICULTURAL_PRODUCTS", kg: 0.5, visual: "sack-01" },
  }) as Readonly<Record<string, { category: CargoCategory; kg: number; visual: string }>>,
});
export type ItemType = keyof typeof cargoCatalog.items;
export const itemTypes = Object.keys(cargoCatalog.items).sort();

/** Loaded draft (m): empty draft plus displaced water over the waterplane. */
export const draftOf = (p: VesselProfile, payloadKg: number) => p.baseDraft + payloadKg / (1000 * p.waterplane);
/** Depth a hull point needs (m) at a payload. */
export const requiredDepth = (p: VesselProfile, payloadKg: number) =>
  Math.max(p.minDepth, draftOf(p, payloadKg) + vesselCatalog.clearance);
/** Reference mass (kg): hull and half payload; the acceleration and top speed are given for it. */
export const referenceKg = (p: VesselProfile) => p.hullKg + p.payloadKg / 2;
/** Largest propulsive force (N) and the quadratic drag factor (N s²/m²) at the reference mass. */
export const thrustOf = (p: VesselProfile) => p.acceleration * referenceKg(p);
export const dragOf = (p: VesselProfile, massKg: number) =>
  (thrustOf(p) / (p.maxSpeed * p.maxSpeed)) * Math.pow(massKg / referenceKg(p), 2 / 3);
/**
 * Range consumption per metre travelled through the water under
 * propulsion: 0.6 empty, 1.0 at half payload (the nominal range), 1.4 at
 * full payload; ×1.15 in open ocean swell.
 */
export const consumption = (p: VesselProfile, payloadKg: number, env: WaterEnv | null) =>
  (0.6 + (0.8 * payloadKg) / p.payloadKg) * (env === "ocean" ? 1.15 : 1);
