// Survival rule tables (Phase 12A-S2).
//
// A world's physiology, nutrition, hydration and foraging limits are named
// by a rule id so a later calibration gets a new id instead of silently
// altering old worlds. `legacy` is exactly the constants natural1–natural7
// worlds have always used (src/planet/simulation.ts): it is documented here
// and never applied through this table, so those worlds stay byte-identical.
//
// Headless and deterministic; no DOM, WebGL or Three.js.
import { dt } from "../simulation/world";

export const survivalRules = ["survival-1"] as const;
export type SurvivalRule = (typeof survivalRules)[number];
export const forageRules = ["forage-1", "forage-2"] as const;
export type ForageRule = (typeof forageRules)[number];
export const dietRules = ["fauna-diet-1"] as const;
export type DietRule = (typeof dietRules)[number];
/** Safe initial habitats (Phase 12A-S2R.1, natural10 and natural11). */
export const habitatRules = ["habitat-1"] as const;
export type HabitatRule = (typeof habitatRules)[number];
/** Finite emergency reserves (Phase 12A-S2R.1, natural11). */
export const reserveRules = ["reserve-1"] as const;
export type ReserveRule = (typeof reserveRules)[number];

/** The plant food item types of cargo-1 that survival-1 lets a humanoid eat. */
export const edibleItems = ["berries", "nuts", "roots", "grain", "herbs", "seed"] as const;
export type EdibleItem = (typeof edibleItems)[number];

/** Legacy constants (natural1–natural7), for reference and tests only. */
export const legacySurvival = Object.freeze({
  id: "legacy" as const,
  hungerRate: 0.002,
  thirstRate: 0.003,
  effort: 0.025,
  recovery: 0.05,
  damage: 0.08,
  /** Patch consumption: hunger or thirst −0.6 per unit, within 1 m. */
  patchRelief: 0.6,
  reach: 1,
});

/**
 * survival-1. Rates are per simulated second (the existing `evolve` model,
 * dt = 1/20 per tick): hunger 0 → 1 in 1800 ticks, thirst 0 → 1 in 1200.
 */
export const survival1 = Object.freeze({
  id: "survival-1" as const,
  hungerRate: 1 / (1800 * dt),
  thirstRate: 1 / (1200 * dt),
  /**
   * Energy use while walking and recovery while resting (the unchanged
   * `evolve` model, recalibrated): a full charge lasts 2000 walking ticks
   * (≈ 200 m at 0.1 m per tick; the legacy 0.025 gave ≈ 80 m, less than
   * the distance to fresh water at several founder sites), resting
   * restores it 5× faster than walking spends it.
   */
  effort: 0.01,
  recovery: 0.05,
  /** Health loss per simulated second while hunger ≥ 1, thirst ≥ 1, energy ≤ 0 or |T − 37| > 2 (0.004 per tick). */
  damage: 0.08,
  /** Hunger removed per unit eaten (cargo-1 types; plant-only). */
  nutrition: Object.freeze({ berries: 0.22, nuts: 0.3, roots: 0.28, grain: 0.4, herbs: 0.05, seed: 0.12 }) as Readonly<Record<EdibleItem, number>>,
  /** Thirst removed per drink at a fresh-water point. */
  hydration: 0.45,
  /** Reach (m) from a body's centre to a plant base for harvesting and to a water edge for drinking. */
  harvestReach: 1,
  drinkReach: 1.2,
  /** Largest carried food mass (kg). */
  carryKg: 3,
  /** Units taken by one harvest action. */
  harvestUnits: 1,
  /** Walking step of every humanoid policy (m per tick: 2 m/s × dt), the orbit policy included. */
  step: 0.1,
  /** Body radius (m) for movement validation. */
  bodyRadius: 0.3,
  /** Needs at which foraging takes over from the base policy, and eating from inventory starts. */
  needThreshold: 0.3,
  eatThreshold: 0.3,
  /** Energy below which an actor rests unless a need is critical, and below which it always rests. */
  exhausted: 0.15,
  spent: 0.04,
  critical: 0.85,
  /** Range (m) at which running or lapping fresh water is heard (sight stays 9 m). */
  hearing: 60,
  /** Fence bounds (per tick): largest relief of one action and largest rise of a need. */
  fence: Object.freeze({ relief: 0.6, rise: 1 / 1200 + 1e-9 }),
});
export type SurvivalTable = typeof survival1;
export const survivalTable = (id: SurvivalRule): SurvivalTable => {
  if (id !== "survival-1") throw Error("Unknown survival rule " + id);
  return survival1;
};

/**
 * fauna-diet-1: hunger and thirst for wildlife and deer, the food pools
 * each species uses, and starvation / dehydration. Rates per tick.
 */
export const faunaDiet1 = Object.freeze({
  id: "fauna-diet-1" as const,
  species: Object.freeze({
    ibex: { food: ["grass", "browse"], hunger: 1 / 2400, thirst: 1 / 1600, bite: 0.04, relief: 0.03, drink: 0.5, moisture: 1 },
    hare: { food: ["grass", "berry"], hunger: 1 / 2000, thirst: 1 / 1600, bite: 0.02, relief: 0.035, drink: 0.5, moisture: 1 },
    finch: { food: ["seed"], hunger: 1 / 1400, thirst: 1 / 1800, bite: 0.01, relief: 0.04, drink: 0.5, moisture: 0.3 },
    chough: { food: ["berry"], hunger: 1 / 1600, thirst: 1 / 1800, bite: 0, relief: 0.2, drink: 0.5, moisture: 0.6 },
    gull: { food: ["shore"], hunger: 1 / 1600, thirst: 1 / 2000, bite: 0.02, relief: 0.04, drink: 0.5, moisture: 0.4 },
    deer: { food: ["grass", "berry"], hunger: 1 / 2000, thirst: 1 / 1400, bite: 0.04, relief: 0.03, drink: 0.5, moisture: 0.6 },
  }) as Readonly<Record<string, { food: readonly string[]; hunger: number; thirst: number; bite: number; relief: number; drink: number; moisture: number }>>,
  /** Need at which an animal looks for food or water. */
  need: 0.35,
  /** Energy lost per tick while starving or dehydrated; death at 0 energy while a need is unmet. */
  starve: 0.01,
  /** Biomass pools regrow by this fraction of capacity per tick at suitability 1. */
  regrow: Object.freeze({ grass: 0.004, browse: 0.002, seed: 0.003, shore: 0.003 }) as Readonly<Record<string, number>>,
  /** Reach (m) to drink and to browse a bush. */
  reach: 1.5,
});
export type DietTable = typeof faunaDiet1;

/**
 * habitat-1 (Phase 12A-S2R.1): host-side checks a spawn site must pass
 * before an NPC group or an animal is created there, on top of the
 * founders-1 / wildlife-1 checks (standable, slope, clearance, hazards,
 * connected local area, own region). Path lengths are measured by the
 * bounded A* of `reach` (src/survival/water.ts) against the authoritative
 * `blocked` (slope, step, water, trunks, rocks, logs), not straight lines.
 * Used only at world creation and explicit migration; nothing is moved
 * later, and no NPC learns any of it.
 */
export const habitat1 = Object.freeze({
  id: "habitat-1" as const,
  /** Longest walking path (m) from a humanoid site to an edible plant within harvest reach. */
  foodPath: 20,
  /** Longest walking path (m) from a humanoid site to a fresh drinking bank. */
  waterPath: 25,
  /** Straight-line search radius (m) for candidate plants and for the water points of banks. */
  foodSearch: 18,
  waterSearch: 24,
  /** Candidates tried per site, nearest first. */
  candidates: 6,
  /** A* node budget per candidate (0.5 m grid). */
  budget: 6000,
  /** Walking animals (ibex, hare): longest path (m) to fresh water from the spawn point. */
  wildWaterPath: 40,
  wildWaterSearch: 36,
  /** Birds fly: fresh (gull: also salt) water within this straight distance (m). */
  birdWater: 30,
});
export type HabitatTable = typeof habitat1;

/**
 * reserve-1 (Phase 12A-S2R.1): finite emergency reserves given once to each
 * entity when it is created (world creation, birth, or the one migration
 * that introduces the rule). A reserve is used only in a critical state
 * (hunger ≥ 0.85, thirst ≥ 0.85, energy ≤ 0.15) and only as much as brings
 * that need back just past its threshold (`margin`); it never refills.
 * Amounts are need fractions (0–1 scales).
 *  - humanoid food is a carried plant ration (nuts) and water a carried
 *    water skin: both count against the 3 kg carry limit;
 *  - animals (and deer actors) hold bounded physiological reserves.
 */
export const reserve1 = Object.freeze({
  id: "reserve-1" as const,
  hunger: 0.85,
  thirst: 0.85,
  energy: 0.15,
  margin: 0.05,
  profiles: Object.freeze({
    humanoid: Object.freeze({ food: 0.2, water: 0.25, energy: 0.2 }),
    deer: Object.freeze({ food: 0.15, water: 0.15, energy: 0.15 }),
    ibex: Object.freeze({ food: 0.15, water: 0.15, energy: 0.15 }),
    hare: Object.freeze({ food: 0.1, water: 0.1, energy: 0.1 }),
    finch: Object.freeze({ food: 0.08, water: 0.08, energy: 0.08 }),
    chough: Object.freeze({ food: 0.1, water: 0.1, energy: 0.1 }),
    gull: Object.freeze({ food: 0.1, water: 0.1, energy: 0.1 }),
  }) as Readonly<Record<string, Readonly<{ food: number; water: number; energy: number }>>>,
  /** Humanoid reserve mass: nuts (0.3 hunger per 1 kg unit) and water (kg per unit of thirst). */
  foodKgPerNeed: 1 / 0.3,
  waterKgPerNeed: 1,
});
export type ReserveTable = typeof reserve1;
