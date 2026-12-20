// Continental ecosystems, species distribution and spawn suitability
// (Phase 12A.1R.2-OPT.4R). Headless, deterministic, read-only.
//
// Everything here is derived from the authoritative continents-3 atlas
// (cells, terrain classes, hydrology, rainfall) through configured
// environmental rules (`ecosystems-1`) and species definitions
// (`species-1`). Nothing here changes the simulation: the per-region
// ecology (plant and water patches, grazers, founders) runs as before.
// These tables prepare continent-aware populations; queries are host-side
// world truth and must never be handed to an NPC policy (NPCs only learn
// their surroundings through their own sensors and memory).
import { faces, normal, type Face, type V } from "../planet/geometry";
import {
  continentIds,
  HYDRO,
  LANDFORM,
  MOUNTAINS,
  PLAINS,
  regionShares,
  type Atlas,
  type ContinentId,
} from "./continents3";
import type { Geography } from "./geography";
import { adjacent, locate, point, size, type Kind } from "./terrain";

export const ecosystemRules = ["ecosystems-1", "ecosystems-2"] as const;
export const speciesRules = ["species-1", "species-2"] as const;
export type EcosystemRule = (typeof ecosystemRules)[number];
export type SpeciesRule = (typeof speciesRules)[number];

export const biomes = [
  "ocean",
  "lake",
  "river",
  "coast",
  "floodplain",
  "grassland",
  "forest",
  "highland",
  "alpine",
  "tundra",
] as const;
/**
 * ecosystems-2 (continents-4) adds highland habitats from the landforms:
 * plateau grassland, highland forest, alpine meadow, rocky summit,
 * mountain valley and mesa summit. ecosystems-1 never produces them.
 */
export const highlandBiomes = [
  "plateau-grassland",
  "highland-forest",
  "alpine-meadow",
  "rocky-summit",
  "mountain-valley",
  "mesa-summit",
] as const;
export type Biome = (typeof biomes)[number] | (typeof highlandBiomes)[number];
/** ecosystems-2: the rules of a continents-4 (atlas-2) geography. */
export const highlandRules = (g: Geography) => g.atlas?.version === "atlas-2";
export const hazards = ["flood", "rapids", "waterfall", "rockfall", "cold"] as const;
export type Hazard = (typeof hazards)[number];

/**
 * ecosystems-1: environmental rules per continent. Rainfall comes from the
 * geography profile (continents3Config); these add temperature and the
 * vegetation growth multiplier, the hazard thresholds are shared. Every
 * ecological difference between continents follows from these values and
 * the generated terrain, not from per-continent biology.
 */
export const ecosystemsConfig = Object.freeze({
  id: "ecosystems-1" as EcosystemRule,
  /** Sea-level temperature at the equator (°C) and its falloff. */
  seaLevelC: 24,
  latitudeC: 26,
  /** °C per base metre of elevation (R-independent base relief). */
  lapseC: 2.2,
  /** Cold hazard below this temperature (°C). */
  coldC: 6,
  continents: Object.freeze({
    CONTINENT_A: Object.freeze({ temperatureC: 0, growth: 1.0 }),
    CONTINENT_B: Object.freeze({ temperatureC: 2, growth: 0.85 }),
    CONTINENT_C: Object.freeze({ temperatureC: -3, growth: 1.1 }),
  }) as Record<ContinentId, { temperatureC: number; growth: number }>,
});

export type Habitat = {
  continent: ContinentId | null;
  /** Largest landmass of its continent, or a minor island. */
  landmass: "continent" | "island" | null;
  terrain: "ocean" | "lake" | "plains" | "mountains";
  biome: Biome;
  kind: Kind;
  rainfall: number;
  temperatureC: number;
  /** Base elevation of the cell (m, before the radius-aware relief scale). */
  elevation: number;
  /** Fresh water (river or lake) in this or a neighbouring cell. */
  freshWater: boolean;
  hazards: Hazard[];
  cell: number;
};

const fresh = (a: Atlas, n: number) => !!(a.hydro[n] & (HYDRO.river | HYDRO.lake));

/** Biome of a cell from its class, kind, hydrology and climate. */
export function biomeOf(g: Geography, n: number): Biome {
  const a = g.atlas!;
  const k = g.kind(n, 0);
  if (highlandRules(g)) return biomeOf2(g, n);
  if (k === "ocean") return a.hydro[n] & HYDRO.lake ? "lake" : "ocean";
  if (a.hydro[n] & HYDRO.river) return "river";
  if (k === "ice" || k === "cold") return "tundra";
  if (k === "cliff" || k === "ridge" || k === "scree" || k === "pass") return "alpine";
  if (a.hydro[n] & HYDRO.floodplain) return "floodplain";
  if (adjacent(n).some((m) => g.kind(m, 0) === "ocean" && !(a.hydro[m] & HYDRO.lake))) return "coast";
  if (k === "forest") return "forest";
  return a.terrain[n] === MOUNTAINS ? "highland" : "grassland";
}

/**
 * ecosystems-2 biome: highland landforms first (mesa and plateau surfaces,
 * alpine meadows, highland valleys, rocky ground), then the ecosystems-1
 * lowland biomes.
 */
function biomeOf2(g: Geography, n: number): Biome {
  const a = g.atlas!;
  const k = g.kind(n, 0);
  const f = a.landform![n];
  if (k === "ocean") return a.hydro[n] & HYDRO.lake ? "lake" : "ocean";
  if (a.hydro[n] & HYDRO.tarn) return "lake";
  if (a.hydro[n] & HYDRO.river) return "river";
  if (k === "ice" || k === "cold") return "tundra";
  if (f === LANDFORM.mesa) return "mesa-summit";
  if (f === LANDFORM.meadow) return "alpine-meadow";
  if (f === LANDFORM.plateau) return k === "forest" ? "highland-forest" : k === "scree" ? "rocky-summit" : "plateau-grassland";
  if (f === LANDFORM.valley) return k === "forest" ? "highland-forest" : "mountain-valley";
  if (k === "cliff" || k === "ridge" || k === "scree" || k === "pass") return "rocky-summit";
  if (a.hydro[n] & HYDRO.floodplain) return "floodplain";
  if (adjacent(n).some((m) => g.kind(m, 0) === "ocean" && !(a.hydro[m] & HYDRO.lake))) return "coast";
  if (k === "forest") return a.terrain[n] === MOUNTAINS ? "highland-forest" : "forest";
  return a.terrain[n] === MOUNTAINS ? "highland" : "grassland";
}

function temperature(g: Geography, n: number, v: V) {
  const a = g.atlas!;
  const c = a.continent[n];
  const offset = c >= 0 ? ecosystemsConfig.continents[continentIds[c]].temperatureC : 0;
  return (
    ecosystemsConfig.seaLevelC -
    ecosystemsConfig.latitudeC * Math.abs(v[1]) ** 1.5 -
    ecosystemsConfig.lapseC * Math.max(0, a.height[n] - 0.3) +
    offset
  );
}

/** Environmental hazards of a cell under ecosystems-1. */
export function hazardsOf(g: Geography, n: number, temperatureC: number): Hazard[] {
  const a = g.atlas!;
  const out: Hazard[] = [];
  const near = [n, ...adjacent(n)];
  if (a.hydro[n] & HYDRO.floodplain || g.kind(n, 0) === "ford") out.push("flood");
  if (near.some((m) => a.hydro[m] & HYDRO.rapids)) out.push("rapids");
  if (near.some((m) => a.hydro[m] & HYDRO.waterfall)) out.push("waterfall");
  if (near.some((m) => g.kind(m, 0) === "cliff" || g.kind(m, 0) === "scree")) out.push("rockfall");
  if (temperatureC < ecosystemsConfig.coldC) out.push("cold");
  return out;
}

/** Habitat at a unit direction (cell data of the enclosing cell). */
export function habitatAt(g: Geography, v: V): Habitat {
  const a = g.atlas;
  if (!a) throw Error("habitatAt needs a continents-3 geography");
  const u = normal(v);
  const n = locate(u);
  const c = a.continent[n];
  const k = g.kind(n, 0);
  const t = temperature(g, n, u);
  return {
    continent: c >= 0 ? continentIds[c] : null,
    landmass: c < 0 ? null : a.major[n] ? "continent" : "island",
    terrain: c < 0 ? (a.hydro[n] & HYDRO.lake ? "lake" : "ocean") : a.terrain[n] === MOUNTAINS ? "mountains" : "plains",
    biome: biomeOf(g, n),
    kind: k,
    rainfall: a.rain[n],
    temperatureC: t,
    elevation: a.height[n],
    freshWater: [n, ...adjacent(n)].some((m) => fresh(a, m)),
    hazards: c < 0 ? [] : hazardsOf(g, n, t),
    cell: n,
  };
}

/** Continent of a unit direction (continuous coastline), or null at sea. */
export const continentAt = (g: Geography, v: V) => g.atlas?.continentAt(v) ?? null;
/** Area shares of each continent (and ocean) in an authority region. */
export const continentOfRegion = (g: Geography, face: Face) => {
  if (!g.atlas) throw Error("continentOfRegion needs a continents-3 geography");
  return regionShares(g.atlas, face);
};

// ----------------------------------------------------------- species ----
export type Species = {
  id: string;
  kind: "flora" | "fauna";
  /** Catalog asset ids used for presentation; [] when no model exists. */
  assets: string[];
  /**
   * 'active': present in the running world today (flora as GLB props and
   * trunk collision proxies, without growth; fauna as simulated agents);
   * 'prepared': definition only.
   */
  simulation: "active" | "prepared";
  continents: ContinentId[];
  /** Habitat preference weights (0–1) by biome. */
  habitat: Partial<Record<Biome, number>>;
  /** Food sources: species ids (plants only for every fauna). */
  food: string[];
  water: { required: boolean; withinCells: number };
  tolerance: { minC: number; maxC: number; minRain: number; maxRain: number };
  /** Upper bound of individuals per continent (fauna) or per suitable cell (flora). */
  populationLimit: number;
  reproduction:
    | { model: "none" }
    | { model: "vegetative"; regrowthTicks: number }
    | {
        model: "sexual-lottery";
        adultAgeTicks: number;
        intervalTicks: number;
        lifeSpanTicks: number;
        source: string;
      };
  notes?: string;
  /**
   * species-2: authoritative locomotion limits (wildlife-1 validates every
   * move with them). Walkers: steepest slope (°), step (m), wading depth (m),
   * current (m/s), speed (m/s). Fliers: cruise speed, glide ratio, turn
   * radius (m) and terrain clearance (m).
   */
  locomotion?:
    | { mode: "walk"; slope: number; step: number; wade: number; current: number; speed: number; width: number }
    | { mode: "fly"; speed: number; glide: number; turnRadius: number; clearance: number; walk: number };
  /** species-2 birds: where they nest and perch. */
  nesting?: ("tree" | "cliff" | "ground")[];
  /** Body length (m) for presentation scale. */
  size?: number;
};

/**
 * species-1. Flora reuse the validated GLB catalog. Fauna: humanoid NPCs
 * (skinned humanoid-01) and deer grazers are simulated today; the deer has
 * no GLB (the renderer draws a primitive placeholder, reported as a missing
 * asset). Ibex and hare are prepared definitions only: no simulation, no
 * model, no animation, listed as missing.
 */
export const speciesConfig = Object.freeze({
  id: "species-1" as SpeciesRule,
  species: Object.freeze([
    {
      id: "pine",
      kind: "flora",
      assets: ["pine-01", "pine-02"],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_C"],
      habitat: { forest: 1, highland: 0.8, alpine: 0.4, tundra: 0.3 },
      food: [],
      water: { required: false, withinCells: 0 },
      tolerance: { minC: -8, maxC: 24, minRain: 0.45, maxRain: 1.4 },
      populationLimit: 8,
      reproduction: { model: "vegetative", regrowthTicks: 0 },
      notes: "Trunks are trunks-2 collision proxies (flora.ts); no growth simulation.",
    },
    {
      id: "oak",
      kind: "flora",
      assets: ["oak-01", "oak-02"],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_B"],
      habitat: { forest: 1, floodplain: 0.8, grassland: 0.4, coast: 0.3 },
      food: [],
      water: { required: false, withinCells: 0 },
      tolerance: { minC: 2, maxC: 30, minRain: 0.35, maxRain: 1.2 },
      populationLimit: 8,
      reproduction: { model: "vegetative", regrowthTicks: 0 },
    },
    {
      id: "broadleaf",
      kind: "flora",
      assets: ["broadleaf-01"],
      simulation: "active",
      continents: ["CONTINENT_C", "CONTINENT_A"],
      habitat: { forest: 1, river: 0.5, floodplain: 0.6 },
      food: [],
      water: { required: true, withinCells: 3 },
      tolerance: { minC: 4, maxC: 32, minRain: 0.6, maxRain: 1.5 },
      populationLimit: 12,
      reproduction: { model: "vegetative", regrowthTicks: 0 },
    },
    {
      id: "berry",
      kind: "flora",
      assets: ["berry-01"],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"],
      habitat: { forest: 0.8, grassland: 0.7, floodplain: 0.9, coast: 0.4, highland: 0.4 },
      food: [],
      water: { required: false, withinCells: 0 },
      tolerance: { minC: 0, maxC: 32, minRain: 0.25, maxRain: 1.3 },
      populationLimit: 4,
      reproduction: { model: "vegetative", regrowthTicks: 30 },
      notes: "The region plant patch (simulation.ts) is the simulated food source.",
    },
    {
      id: "grass",
      kind: "flora",
      assets: ["grass-01", "grass-02"],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"],
      habitat: { grassland: 1, floodplain: 0.9, highland: 0.8, coast: 0.6, forest: 0.3 },
      food: [],
      water: { required: false, withinCells: 0 },
      tolerance: { minC: -4, maxC: 36, minRain: 0.1, maxRain: 1.3 },
      populationLimit: 40,
      reproduction: { model: "vegetative", regrowthTicks: 30 },
    },
    {
      id: "shrub",
      kind: "flora",
      assets: ["shrub-01"],
      simulation: "active",
      continents: ["CONTINENT_B", "CONTINENT_C"],
      habitat: { grassland: 0.8, highland: 1, alpine: 0.5, coast: 0.5 },
      food: [],
      water: { required: false, withinCells: 0 },
      tolerance: { minC: -6, maxC: 34, minRain: 0.15, maxRain: 1.1 },
      populationLimit: 6,
      reproduction: { model: "vegetative", regrowthTicks: 0 },
    },
    {
      id: "humanoid",
      kind: "fauna",
      assets: ["humanoid-01"],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"],
      habitat: { grassland: 1, floodplain: 0.9, forest: 0.8, coast: 0.8, highland: 0.6, river: 0.3 },
      food: ["berry"],
      water: { required: true, withinCells: 3 },
      tolerance: { minC: 4, maxC: 34, minRain: 0.2, maxRain: 1.4 },
      populationLimit: 12,
      reproduction: { model: "none" },
      notes: "Plant-only diet. Founders exist; no humanoid reproduction is simulated.",
    },
    {
      id: "deer",
      kind: "fauna",
      assets: [],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_B"],
      habitat: { grassland: 1, floodplain: 0.9, forest: 0.8, highland: 0.5, coast: 0.4 },
      food: ["grass", "berry"],
      water: { required: true, withinCells: 4 },
      tolerance: { minC: -2, maxC: 32, minRain: 0.2, maxRain: 1.3 },
      populationLimit: 20,
      reproduction: {
        model: "sexual-lottery",
        adultAgeTicks: 50,
        intervalTicks: 60,
        lifeSpanTicks: 480,
        source: "population.ts turnover (grazers)",
      },
      notes: "Simulated per region today (not yet per continent). Missing GLB: primitive placeholder.",
    },
    {
      id: "ibex",
      kind: "fauna",
      assets: [],
      simulation: "prepared",
      continents: ["CONTINENT_C"],
      habitat: { highland: 1, alpine: 0.9, forest: 0.3 },
      food: ["grass", "shrub"],
      water: { required: true, withinCells: 5 },
      tolerance: { minC: -10, maxC: 26, minRain: 0.2, maxRain: 1.4 },
      populationLimit: 10,
      reproduction: { model: "none" },
      notes: "Definition only: no simulation, no GLB model, no animation clips.",
    },
    {
      id: "hare",
      kind: "fauna",
      assets: [],
      simulation: "prepared",
      continents: ["CONTINENT_B"],
      habitat: { grassland: 1, coast: 0.6, floodplain: 0.7 },
      food: ["grass", "berry"],
      water: { required: false, withinCells: 0 },
      tolerance: { minC: -4, maxC: 34, minRain: 0.1, maxRain: 1.1 },
      populationLimit: 24,
      reproduction: { model: "none" },
      notes: "Definition only: no simulation, no GLB model, no animation clips.",
    },
  ] as Species[]),
});

const flora2 = speciesConfig.species
  .filter((x) => x.kind === "flora")
  .map((x) => ({
    ...x,
    habitat: {
      ...x.habitat,
      ...(x.id === "pine" ? { "highland-forest": 1, "rocky-summit": 0.3, "mountain-valley": 0.6 } : {}),
      ...(x.id === "oak" ? { "mountain-valley": 0.5 } : {}),
      ...(x.id === "broadleaf" ? { "highland-forest": 0.7, "mountain-valley": 0.6 } : {}),
      ...(x.id === "berry" ? { "mountain-valley": 0.8, "plateau-grassland": 0.5, "highland-forest": 0.6 } : {}),
      ...(x.id === "grass"
        ? { "plateau-grassland": 1, "alpine-meadow": 1, "mountain-valley": 0.9, "mesa-summit": 0.6, "rocky-summit": 0.3 }
        : {}),
      ...(x.id === "shrub" ? { "alpine-meadow": 0.8, "plateau-grassland": 0.6, "mesa-summit": 0.5, "rocky-summit": 0.4 } : {}),
    },
    notes: "trunks-3: slope-aware placement with stable support (flora.ts); no growth simulation.",
  }));
/**
 * species-2 (natural4): species-1 flora with highland habitats; humanoids
 * and deer as before (the deer keeps its population.ts simulation); ibex,
 * hare and three birds are simulated by wildlife-1 (wildlife.ts) with the
 * locomotion limits below. Every fauna diet is plants, seeds or
 * invertebrate gleaning: no predation is simulated.
 */
export const species2Config = Object.freeze({
  id: "species-2" as SpeciesRule,
  species: Object.freeze([
    ...flora2,
    {
      id: "humanoid",
      kind: "fauna",
      assets: ["humanoid-01"],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"],
      habitat: {
        grassland: 1,
        floodplain: 0.9,
        forest: 0.8,
        coast: 0.8,
        "plateau-grassland": 0.8,
        "mountain-valley": 0.9,
        "highland-forest": 0.6,
        highland: 0.6,
        river: 0.3,
      },
      food: ["berry"],
      water: { required: true, withinCells: 3 },
      tolerance: { minC: 4, maxC: 34, minRain: 0.2, maxRain: 1.4 },
      populationLimit: 12,
      reproduction: { model: "none" },
      locomotion: { mode: "walk", slope: 32, step: 0.3, wade: 0.5, current: 0.8, speed: 1.6, width: 0.55 },
      notes: "Plant-only diet. Founders exist; no humanoid reproduction is simulated. No climbing.",
      size: 1.8,
    },
    {
      id: "deer",
      kind: "fauna",
      assets: ["deer-01"],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_B"],
      habitat: { grassland: 1, floodplain: 0.9, forest: 0.8, highland: 0.8, "mountain-valley": 0.8, "plateau-grassland": 0.7, coast: 0.4 },
      food: ["grass", "berry"],
      water: { required: true, withinCells: 4 },
      tolerance: { minC: -2, maxC: 32, minRain: 0.2, maxRain: 1.3 },
      populationLimit: 20,
      reproduction: {
        model: "sexual-lottery",
        adultAgeTicks: 50,
        intervalTicks: 60,
        lifeSpanTicks: 480,
        source: "population.ts turnover (grazers)",
      },
      locomotion: { mode: "walk", slope: 32, step: 0.3, wade: 0.5, current: 0.8, speed: 1.6, width: 0.55 },
      notes: "The existing grazer actors (population.ts), unchanged; drawn with deer-01.",
      size: 1.6,
    },
    {
      id: "ibex",
      kind: "fauna",
      assets: ["ibex-01"],
      simulation: "active",
      continents: ["CONTINENT_C", "CONTINENT_A"],
      habitat: { "rocky-summit": 1, "alpine-meadow": 1, "mesa-summit": 0.8, highland: 0.7, "mountain-valley": 0.5 },
      food: ["grass", "shrub"],
      water: { required: true, withinCells: 5 },
      tolerance: { minC: -12, maxC: 24, minRain: 0.2, maxRain: 1.5 },
      populationLimit: 10,
      reproduction: {
        model: "sexual-lottery",
        adultAgeTicks: 120,
        intervalTicks: 240,
        lifeSpanTicks: 2400,
        source: "wildlife.ts",
      },
      // Sure-footed on steep rock but never on cliffs (cliff cells: 88°).
      locomotion: { mode: "walk", slope: 48, step: 0.7, wade: 0.35, current: 0.6, speed: 1.4, width: 0.3 },
      size: 1.4,
    },
    {
      id: "hare",
      kind: "fauna",
      assets: ["hare-01"],
      simulation: "active",
      continents: ["CONTINENT_B", "CONTINENT_A"],
      habitat: { grassland: 1, "plateau-grassland": 1, "alpine-meadow": 0.7, coast: 0.6, floodplain: 0.7 },
      food: ["grass", "berry"],
      water: { required: false, withinCells: 0 },
      tolerance: { minC: -6, maxC: 34, minRain: 0.1, maxRain: 1.1 },
      populationLimit: 24,
      reproduction: {
        model: "sexual-lottery",
        adultAgeTicks: 60,
        intervalTicks: 120,
        lifeSpanTicks: 1200,
        source: "wildlife.ts",
      },
      locomotion: { mode: "walk", slope: 30, step: 0.25, wade: 0.12, current: 0.3, speed: 2.4, width: 0.2 },
      size: 0.5,
    },
    {
      id: "finch",
      kind: "fauna",
      assets: ["bird-01"],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"],
      habitat: { forest: 1, "highland-forest": 1, "mountain-valley": 0.8, grassland: 0.6, floodplain: 0.6 },
      food: ["grass", "berry"],
      water: { required: true, withinCells: 6 },
      tolerance: { minC: -4, maxC: 34, minRain: 0.3, maxRain: 1.5 },
      populationLimit: 16,
      reproduction: { model: "none" },
      locomotion: { mode: "fly", speed: 7, glide: 4, turnRadius: 3, clearance: 1.5, walk: 0.3 },
      nesting: ["tree"],
      notes: "Seed-eater: perches and nests in trees, feeds on grassland seeds.",
      size: 0.16,
    },
    {
      id: "chough",
      kind: "fauna",
      assets: ["bird-01"],
      simulation: "active",
      continents: ["CONTINENT_C", "CONTINENT_A"],
      habitat: { "alpine-meadow": 1, "rocky-summit": 1, "mesa-summit": 0.8, "plateau-grassland": 0.6 },
      food: ["grass", "berry"],
      water: { required: false, withinCells: 0 },
      tolerance: { minC: -14, maxC: 24, minRain: 0.2, maxRain: 1.5 },
      populationLimit: 10,
      reproduction: { model: "none" },
      locomotion: { mode: "fly", speed: 9, glide: 9, turnRadius: 6, clearance: 2.5, walk: 0.5 },
      nesting: ["cliff"],
      notes: "Mountain soarer: cliff nests, rides slope lift, gleans seeds and insects on alpine meadows.",
      size: 0.38,
    },
    {
      id: "gull",
      kind: "fauna",
      assets: ["bird-01"],
      simulation: "active",
      continents: ["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"],
      habitat: { coast: 1, river: 0.5, lake: 0.6, floodplain: 0.4 },
      food: ["berry", "grass"],
      water: { required: true, withinCells: 3 },
      tolerance: { minC: -8, maxC: 34, minRain: 0.1, maxRain: 1.5 },
      populationLimit: 12,
      reproduction: { model: "none" },
      locomotion: { mode: "fly", speed: 10, glide: 12, turnRadius: 7, clearance: 2.5, walk: 0.5 },
      nesting: ["cliff", "ground"],
      notes: "Coastal glider; may cross straits between continents when its energy allows.",
      size: 0.45,
    },
  ] as Species[]),
});
/** Species rules of a geography: species-2 on continents-4, else species-1. */
export const speciesOf = (g: Geography) => (highlandRules(g) ? species2Config : speciesConfig);

/** Suitability (0–1) of a habitat for a species (ignores its continent list). */
export function suitability(s: Species, h: Habitat) {
  const pref = s.habitat[h.biome] ?? 0;
  if (!pref) return 0;
  const t = s.tolerance;
  if (h.temperatureC < t.minC || h.temperatureC > t.maxC) return 0;
  if (h.rainfall < t.minRain || h.rainfall > t.maxRain) return 0;
  if (s.water.required && !h.freshWater && s.water.withinCells <= 1) return 0;
  return pref;
}

/** Cell habitats of a continents-3 geography (cached per geography). */
const habitats = new WeakMap<Geography, Habitat[]>();
export function cellHabitats(g: Geography) {
  let list = habitats.get(g);
  if (!list) {
    list = [];
    const count = faces.length * size * size;
    for (let n = 0; n < count; n++) list.push(habitatAt(g, point(n)));
    habitats.set(g, list);
  }
  return list;
}

/** Fresh water within `r` cells of a cell (breadth-first, deterministic). */
function waterWithin(g: Geography, n: number, r: number) {
  const a = g.atlas!;
  let layer = [n];
  const seen = new Set(layer);
  for (let d = 0; d <= r; d++) {
    if (layer.some((m) => fresh(a, m) || (g.kind(m, 0) === "ocean" && d > 0))) return true;
    const next: number[] = [];
    for (const m of layer)
      for (const k of adjacent(m))
        if (!seen.has(k)) {
          seen.add(k);
          next.push(k);
        }
    layer = next;
  }
  return false;
}

/**
 * Species distribution: for each species and each of its continents, the
 * suitable area share of the planet, the suitable cells and the resulting
 * population limit.
 */
export function speciesDistribution(g: Geography) {
  const a = g.atlas!;
  const hab = cellHabitats(g);
  return speciesOf(g).species.map((s) => {
    const byContinent = continentIds.map((id, ci) => {
      let area = 0,
        cells = 0;
      if (s.continents.includes(id))
        for (let n = 0; n < hab.length; n++) {
          if (a.continent[n] !== ci) continue;
          const q = suitability(s, hab[n]);
          if (q < 0.5) continue;
          if (s.water.required && !waterWithin(g, n, s.water.withinCells)) continue;
          area += a.area[n];
          cells++;
        }
      return { continent: id, present: s.continents.includes(id), area, cells };
    });
    return {
      id: s.id,
      kind: s.kind,
      simulation: s.simulation,
      assets: s.assets,
      continents: byContinent,
    };
  });
}

/** Species expected at a cell (present on its continent and suitable). */
export function speciesAt(g: Geography, n: number) {
  const a = g.atlas!;
  const c = a.continent[n];
  if (c < 0) return [];
  const h = cellHabitats(g)[n];
  return speciesOf(g)
    .species.filter((s) => s.continents.includes(continentIds[c]) && suitability(s, h) >= 0.5)
    .map((s) => s.id);
}

// ------------------------------------------------------------- spawn ----
/**
 * Spawn suitability (0–1) of a cell for a humanoid population: open dry
 * land on a continent's main landmass, fresh water within two cells, plant
 * food (forest, grassland or floodplain) in the neighbourhood, gentle
 * terrain and no hazard nearby. Host-side planning data only.
 */
export function spawnSuitability(g: Geography, n: number) {
  const a = g.atlas!;
  const h = cellHabitats(g)[n];
  const k = h.kind;
  if (h.continent === null || h.landmass !== "continent") return 0;
  if (k !== "grass" && k !== "forest") return 0;
  if (h.hazards.length) return 0;
  const ring = [n, ...adjacent(n)];
  if (!ring.every((m) => ["grass", "forest", "rock"].includes(g.kind(m, 0)))) return 0;
  const water = waterWithin(g, n, 2) ? 1 : waterWithin(g, n, 4) ? 0.5 : 0;
  if (!water) return 0;
  // ecosystems-2: plateau grasslands, highland valleys and highland forests
  // also feed a population; plateau and valley floors are gentle ground
  // (cliffs and ridges are excluded by the ring test above).
  const highland = highlandRules(g);
  const foodBiomes = highland
    ? ["grassland", "forest", "floodplain", "coast", "plateau-grassland", "mountain-valley", "highland-forest"]
    : ["grassland", "forest", "floodplain", "coast"];
  const food = ring.filter((m) => foodBiomes.includes(cellHabitats(g)[m].biome)).length / ring.length;
  const f = highland ? a.landform![n] : -1;
  const gentle = a.terrain[n] === PLAINS ? 1 : f === LANDFORM.plateau || f === LANDFORM.valley ? 0.8 : 0.5;
  const climate = h.temperatureC >= 10 && h.temperatureC <= 28 ? 1 : 0.5;
  return 0.35 * water + 0.3 * food + 0.2 * gentle + 0.15 * climate;
}

export type SpawnRegion = {
  continent: ContinentId;
  cell: number;
  up: V;
  score: number;
  /** Cells within two rings that are themselves suitable (≥ 0.5). */
  cells: number[];
};
/**
 * One spawn region per continent: the cell whose two-ring neighbourhood has
 * the highest summed suitability (ties by cell index). Prepared for future
 * independent populations; today's founders still start at the E/F sites.
 */
/**
 * Best spawn region per continent. `centre` (M1, founders-1) restricts the
 * centre cells considered (e.g. to one face or to plateau cells); without
 * it the result is the natural4 one. Continents without any allowed centre
 * throw unless `optional` (then their entry is undefined).
 */
export function spawnRegions(g: Geography): SpawnRegion[];
export function spawnRegions(g: Geography, centre: (n: number) => boolean, optional: true): (SpawnRegion | undefined)[];
export function spawnRegions(g: Geography, centre?: (n: number) => boolean, optional = false): (SpawnRegion | undefined)[] {
  const a = g.atlas!;
  const count = faces.length * size * size;
  const score = spawnScores(g);
  return continentIds.map((id, ci) => {
    let best = -1,
      bestScore = -1,
      bestCells: number[] = [];
    for (let n = 0; n < count; n++) {
      if (a.continent[n] !== ci || score[n] < 0.5) continue;
      if (centre && !centre(n)) continue;
      const near = new Set<number>([n]);
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) near.add(locate(point(n, dx, dy)));
      const cells = [...near].filter((m) => score[m] >= 0.5);
      const total = cells.reduce((s, m) => s + score[m], 0);
      if (total > bestScore + 1e-12) {
        best = n;
        bestScore = total;
        bestCells = cells.sort((x, y) => x - y);
      }
    }
    if (best < 0) {
      if (optional) return undefined;
      throw Error("No suitable spawn region on " + id);
    }
    return { continent: id, cell: best, up: point(best), score: score[best], cells: bestCells };
  });
}
const scoreCache = new WeakMap<Geography, Float64Array>();
/** Spawn suitability of every cell (cached per geography). */
function spawnScores(g: Geography) {
  let score = scoreCache.get(g);
  if (!score) {
    const count = faces.length * size * size;
    score = new Float64Array(count);
    for (let n = 0; n < count; n++) score[n] = spawnSuitability(g, n);
    scoreCache.set(g, score);
  }
  return score;
}

/** Ecosystem summary per continent (all values measured from the atlas). */
export function ecosystemSummary(g: Geography) {
  const a = g.atlas!;
  const hab = cellHabitats(g);
  return continentIds.map((id, ci) => {
    const biome: Partial<Record<Biome, number>> = {};
    const hz: Partial<Record<Hazard, number>> = {};
    let landArea = 0,
      rain = 0,
      temp = 0,
      food = 0;
    for (let n = 0; n < hab.length; n++) {
      if (a.continent[n] !== ci) continue;
      const h = hab[n],
        w = a.area[n];
      landArea += w;
      biome[h.biome] = (biome[h.biome] ?? 0) + w;
      for (const x of h.hazards) hz[x] = (hz[x] ?? 0) + w;
      rain += w * h.rainfall;
      temp += w * h.temperatureC;
      if (["forest", "grassland", "floodplain"].includes(h.biome)) food += w;
    }
    for (const k of Object.keys(biome) as Biome[]) biome[k]! /= landArea;
    for (const k of Object.keys(hz) as Hazard[]) hz[k]! /= landArea;
    return {
      continent: id,
      config: ecosystemsConfig.continents[id],
      rainfall: rain / landArea,
      temperatureC: temp / landArea,
      biomes: biome,
      hazards: hz,
      /** Plant-food habitat share × growth multiplier (resource abundance). */
      plantAbundance: (food / landArea) * ecosystemsConfig.continents[id].growth,
      species: speciesOf(g)
        .species.filter((s) => s.continents.includes(id))
        .map((s) => s.id),
    };
  });
}

/** Catalog assets required by a species rule that do not exist, by species. */
export function missingAssets(catalog: Set<string>, rules: { species: readonly Species[] } = speciesConfig) {
  return rules.species
    .map((s) => ({
      species: s.id,
      missing: s.assets.length ? s.assets.filter((x) => !catalog.has(x)) : ["(no model defined)"],
    }))
    .filter((x) => x.missing.length);
}

/**
 * A standable point inside a spawn region (deterministic): the region's
 * cells in order, then a grid of offsets inside each cell (centre first),
 * tested with the caller's authoritative `standable` (radius-dependent
 * trunks, rocks, slopes and water). Undefined if none is found.
 */
export function spawnPoint(r: SpawnRegion, standable: (v: V) => boolean): V | undefined {
  const offsets: [number, number][] = [[0, 0]];
  for (let k = 1; k <= 4; k++)
    for (let dy = -k; dy <= k; dy++)
      for (let dx = -k; dx <= k; dx++)
        if (Math.max(Math.abs(dx), Math.abs(dy)) === k) offsets.push([dx * 0.1, dy * 0.1]);
  for (const n of [r.cell, ...r.cells.filter((m) => m !== r.cell)])
    for (const [dx, dy] of offsets) {
      const v = point(n, dx, dy);
      if (standable(v)) return v;
    }
}
