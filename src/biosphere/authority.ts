// Versioned authoritative world model (Phase 12A.1R.2 authority migration).
//
// A world records which rules decide its geography, elevation and
// collisions. Legacy checkpoints (Planet.version 1) carry no model and keep
// the original rules exactly: fixture geography, cell-profile elevation and
// cell-only collision. Version 2 worlds name each rule by id so a later
// algorithm change gets a new id instead of silently altering old worlds.
//
// Headless: used by the simulation, the Dedicated Host and the renderer.
import { SphericalWorld, normal, type V } from "../planet/geometry";
import { floraRuleOf, sharedFlora } from "./flora";
import { geography, geographies, type GeographyId } from "./geography";
import { relief, type ReliefSample } from "./relief";
import {
  ecosystemRules,
  speciesRules,
  type EcosystemRule,
  type SpeciesRule,
} from "./ecosystems";
import { evaluate, locate, surface, walker, type Kind } from "./terrain";
import type { DietRule, ForageRule, HabitatRule, ReserveRule, SurvivalRule } from "../survival/rules";

export const terrainRules = ["cells-1", "relief-1", "relief-2", "relief-3"] as const;
export const collisionRules = ["cells-1", "trunks-1", "trunks-2", "trunks-3", "trunks-4"] as const;
/** Wildlife rules (OPT.4R highlands): birds, ibex and hare as region entities. */
export const faunaRules = ["wildlife-1"] as const;
export type FaunaRule = (typeof faunaRules)[number];
/** Population rules (M1): founders-1 continental founder groups. */
export const populationRules = ["founders-1"] as const;
export type PopulationRule = (typeof populationRules)[number];
/** Maritime vehicle and cargo rules (M2): vessels-1 vehicles, cargo-1 items. */
export const transportRules = ["vessels-1", "vessels-2"] as const;
export type TransportRule = (typeof transportRules)[number];
export const cargoRules = ["cargo-1"] as const;
export type CargoRule = (typeof cargoRules)[number];
export type WorldModel = {
  geography: GeographyId;
  terrain: (typeof terrainRules)[number];
  collision: (typeof collisionRules)[number];
  /**
   * Continental ecosystem rules and species distribution (OPT.4R). Present
   * exactly when the geography is continents-3; older models have neither.
   */
  ecosystem?: EcosystemRule;
  species?: SpeciesRule;
  /** Wildlife entities (continents-4/5 worlds only). */
  fauna?: FaunaRule;
  /** Continental founder populations (natural5 and natural6, M1). */
  population?: PopulationRule;
  /** Maritime vehicles and their cargo (natural6: vessels-1, M2; natural7: vessels-2, M2R). */
  transport?: TransportRule;
  cargo?: CargoRule;
  /**
   * Grounded survival (natural8, Phase 12A-S2): survival-1 physiology and
   * food/water actions, forage-1 local foraging, fauna-diet-1 animal diets.
   */
  survival?: SurvivalRule;
  forage?: ForageRule;
  diet?: DietRule;
  /**
   * Safe initial habitats (natural10 and natural11, Phase 12A-S2R.1):
   * founder, shared-region and wildlife spawn sites need walking paths to
   * edible food and fresh water (habitat-1).
   */
  habitat?: HabitatRule;
  /** Finite emergency reserves given once per entity (natural11, reserve-1). */
  reserve?: ReserveRule;
};
export const legacyModel: WorldModel = Object.freeze({
  geography: "fixture-1",
  terrain: "cells-1",
  collision: "cells-1",
});
/** Relief and trunk rules on the original fixture (old-world migration). */
export const compatibleModel: WorldModel = Object.freeze({
  geography: "fixture-1",
  terrain: "relief-1",
  collision: "trunks-1",
});
/** Procedural continents with relief and trunk rules (new worlds). */
export const naturalModel: WorldModel = Object.freeze({
  geography: "continents-1",
  terrain: "relief-1",
  collision: "trunks-1",
});
/**
 * OPT.4 natural geography at planetary scale: continents-2 (oceans and
 * ocean-centred faces allowed; resource sites from the geography),
 * scale-aware relief-2 and trunks-2 vegetation density. Recommended with
 * R = 128 for new worlds; existing worlds change only by explicit migration.
 */
export const natural2Model: WorldModel = Object.freeze({
  geography: "continents-2",
  terrain: "relief-2",
  collision: "trunks-2",
});
/**
 * OPT.4R three-continent world: continents-3 geography (exactly three
 * continents, 60 % ocean, 20 % mountains/hills, 20 % plains), relief-2,
 * trunks-2, ecosystems-1 environmental rules and species-1 distribution.
 */
export const natural3Model: WorldModel = Object.freeze({
  geography: "continents-3",
  terrain: "relief-2",
  collision: "trunks-2",
  ecosystem: "ecosystems-1",
  species: "species-1",
});
/**
 * OPT.4R highlands, the successor of natural3: the same three continents
 * and 60 / 20 / 20 split (continents-4 keeps the continents-3 layout and
 * terrain classes) with plateaus, mesas, highland valleys, alpine meadows
 * and mountain lakes; relief-3 water surfaces above sea level; trunks-3
 * slope-aware vegetation; ecosystems-2 highland habitats; species-2 and
 * wildlife-1 animals and birds. natural3 worlds change only by migration.
 */
export const natural4Model: WorldModel = Object.freeze({
  geography: "continents-4",
  terrain: "relief-3",
  collision: "trunks-3",
  ecosystem: "ecosystems-2",
  species: "species-2",
  fauna: "wildlife-1",
});
/**
 * Phase 12A.1R.2-OPT.4R.4-M1, the successor of natural4: continents-5
 * (broader CONTINENT_B grassland plateaus, more table mountains and access
 * ramps; same continents and 60 / 20 / 20 split), relief-3, trunks-4
 * (trunks-3 plus alpine flowers, mountain shrubs and low plants), the
 * natural4 ecosystem, species and wildlife rules, and founders-1 founder
 * groups on all three continents. natural4 worlds change only by explicit
 * migration.
 */
export const natural5Model: WorldModel = Object.freeze({
  geography: "continents-5",
  terrain: "relief-3",
  collision: "trunks-4",
  ecosystem: "ecosystems-2",
  species: "species-2",
  fauna: "wildlife-1",
  population: "founders-1",
});
/**
 * Phase 12A.1R.2-OPT.4R.4-M2, the successor of natural5: every natural5 rule
 * unchanged plus vessels-1 maritime vehicles (raft, boat, sailboat with fixed
 * capacity, payload, speed, depth, water and range limits) and cargo-1 item
 * types. natural5 worlds change only by explicit migration.
 */
export const natural6Model: WorldModel = Object.freeze({
  ...natural5Model,
  transport: "vessels-1",
  cargo: "cargo-1",
});
/**
 * Phase 12A.1R.2-OPT.4R.4-M2R, the successor of natural6: the same vessel
 * types, limits and physics with vessels-2 rules: voyages are planned
 * asynchronously off the tick (a persistent planning request, accepted only
 * for the vessel state it was computed for), routes are validated with the
 * physics hull outline, stalled voyages are replanned, and landings, berths
 * and cargo drops are reserved. natural6 worlds keep vessels-1 exactly and
 * change only by explicit migration.
 */
export const natural7Model: WorldModel = Object.freeze({
  ...natural5Model,
  transport: "vessels-2",
  cargo: "cargo-1",
});
/**
 * Phase 12A-S2, the successor of natural7: every natural7 rule unchanged
 * plus survival-1 (versioned physiology rates; food from edible flora
 * placements; drinking from fresh terrain water; harvest, carry and eat;
 * every policy evolves and every move is validated), forage-1 (local food
 * and water goals over the base policy) and fauna-diet-1 (animal hunger,
 * thirst, grazing biomass, bird feeding). natural7 worlds change only by
 * explicit migration.
 */
export const natural8Model: WorldModel = Object.freeze({
  ...natural7Model,
  survival: "survival-1",
  forage: "forage-1",
  diet: "fauna-diet-1",
});
/**
 * Phase 12A-S2R, the successor of natural8: every natural8 rule unchanged
 * except forage-2 (private cognitive spatial memory of places it used and
 * where it got stuck, obstacle-loop detection and recovery, experience-
 * based water and food navigation; still no map, no hidden locations and
 * no routes). natural8 worlds change only by explicit migration.
 */
export const natural9Model: WorldModel = Object.freeze({
  ...natural8Model,
  forage: "forage-2",
});
/**
 * Phase 12A-S2R.1, the successor of natural9: every natural9 rule unchanged
 * plus habitat-1 (spawn sites of founders, of the shared regions' NPCs and
 * of wildlife are chosen only where walking paths to edible food and fresh
 * water exist; otherwise creation fails with structured reasons). No
 * reserves: the "safe habitat only" world of the S2R.1 comparison.
 */
export const natural10Model: WorldModel = Object.freeze({
  ...natural9Model,
  habitat: "habitat-1",
});
/**
 * Phase 12A-S2R.1: natural10 plus reserve-1 (finite emergency food, water
 * and energy reserves given once per entity, used only in critical states,
 * never refilled).
 */
export const natural11Model: WorldModel = Object.freeze({
  ...natural10Model,
  reserve: "reserve-1",
});
export const models = {
  legacy: legacyModel,
  compatible: compatibleModel,
  natural: naturalModel,
  natural2: natural2Model,
  natural3: natural3Model,
  natural4: natural4Model,
  natural5: natural5Model,
  natural6: natural6Model,
  natural7: natural7Model,
  natural8: natural8Model,
  natural9: natural9Model,
  natural10: natural10Model,
  natural11: natural11Model,
};

export function validModel(m: unknown): m is WorldModel {
  if (!m || typeof m !== "object") return false;
  const o = m as Record<string, unknown>;
  // survival-1 / fauna-diet-1 exist only as natural8 (forage-1, S2) and
  // natural9 (forage-2, S2R).
  // habitat-1 and reserve-1 exist only as natural10 and natural11 (S2R.1).
  if ("habitat" in o || "reserve" in o)
    return (
      Object.keys(o).sort().join() ===
        "cargo,collision,diet,ecosystem,fauna,forage,geography,habitat,population," + ("reserve" in o ? "reserve," : "") + "species,survival,terrain,transport" &&
      (sameModel(o as WorldModel, natural10Model) || sameModel(o as WorldModel, natural11Model))
    );
  if ("survival" in o || "forage" in o || "diet" in o)
    return (
      Object.keys(o).sort().join() === "cargo,collision,diet,ecosystem,fauna,forage,geography,population,species,survival,terrain,transport" &&
      (sameModel(o as WorldModel, natural8Model) || sameModel(o as WorldModel, natural9Model))
    );
  // vessels-1 / cargo-1 exist only as natural6 (M2), vessels-2 only as natural7 (M2R).
  if ("transport" in o || "cargo" in o)
    return (
      Object.keys(o).sort().join() === "cargo,collision,ecosystem,fauna,geography,population,species,terrain,transport" &&
      (sameModel(o as WorldModel, natural6Model) || sameModel(o as WorldModel, natural7Model))
    );
  // continents-5 / trunks-4 / founders-1 exist only as natural5 (M1).
  if (o.geography === "continents-5" || o.collision === "trunks-4" || "population" in o)
    return (
      Object.keys(o).sort().join() === "collision,ecosystem,fauna,geography,population,species,terrain" &&
      sameModel(o as WorldModel, natural5Model)
    );
  // continents-4 has exactly one rule set (its rules exist only together).
  if (o.geography === "continents-4" || Object.values(o).some((x) => ["relief-3", "trunks-3", "ecosystems-2", "species-2"].includes(x as string)) || "fauna" in o)
    return (
      Object.keys(o).sort().join() === "collision,ecosystem,fauna,geography,species,terrain" &&
      sameModel(o as WorldModel, natural4Model)
    );
  const continental = o.geography === "continents-3";
  return (
    Object.keys(o).sort().join() ===
      (continental
        ? "collision,ecosystem,geography,species,terrain"
        : "collision,geography,terrain") &&
    (!continental ||
      (ecosystemRules.includes(o.ecosystem as EcosystemRule) &&
        speciesRules.includes(o.species as SpeciesRule))) &&
    geographies.includes(o.geography as GeographyId) &&
    terrainRules.includes(o.terrain as WorldModel["terrain"]) &&
    collisionRules.includes(o.collision as WorldModel["collision"])
  );
}
export const sameModel = (a: WorldModel, b: WorldModel) =>
  a.geography === b.geography &&
  a.terrain === b.terrain &&
  a.collision === b.collision &&
  a.ecosystem === b.ecosystem &&
  a.species === b.species &&
  a.fauna === b.fauna &&
  a.population === b.population &&
  a.transport === b.transport &&
  a.cargo === b.cargo &&
  a.survival === b.survival &&
  a.forage === b.forage &&
  a.diet === b.diet &&
  a.habitat === b.habitat &&
  a.reserve === b.reserve;

/** Planetary scale presets. Cells stay 33×33 per face, so cells grow with R. */
export const scales = {
  "legacy-32m": 32,
  "hamlet-128m": 128,
  "valley-512m": 512,
} as const;
export const cellMetres = (radius: number) => (Math.PI * radius) / 2 / 33;

/** A SphericalWorld that knows its authoritative model. */
export class ModelWorld extends SphericalWorld {
  constructor(
    radius: number,
    seed: number,
    readonly model: WorldModel = legacyModel,
  ) {
    super(radius, seed);
  }
}
export const worldOf = (radius: number, seed: number, model?: WorldModel) =>
  new ModelWorld(radius, seed, model ?? legacyModel);
export function modelOf(w: SphericalWorld): WorldModel {
  return w instanceof ModelWorld ? w.model : legacyModel;
}

/** Presentation flora of a world under its rules (trunks-2 or trunks-1). */
export function floraOf(w: SphericalWorld) {
  const m = modelOf(w);
  return sharedFlora(
    w.seed,
    w.radius,
    m.geography,
    m.terrain,
    floraRuleOf(m.collision),
  );
}

export type Blocker = {
  reason: "slope" | "step" | "depth" | "current" | "tree" | "rock" | "log";
  at: V;
  obstacle?: string;
};

/**
 * Farthest placement base (m beyond a body's radius) whose collision proxy
 * can touch the body: the largest proxy (cliff block, 1.755 m × 0.95) or a
 * log end circle (1.1 m × 0.9 off its base, 0.27 m × 0.9), with margin.
 * Collision queries use the exact disc (`flora.solids`), M1.
 */
const reach = 2;
/** Authoritative queries for one world (cached per seed, radius and model). */
export function authority(w: SphericalWorld) {
  const model = modelOf(w);
  const geo = geography(w.seed, model.geography);
  const ground = relief(w.seed, model.geography, model.terrain, w.radius);
  const flora =
    model.collision !== "cells-1"
      ? floraOf(w)
      : undefined;
  const kind = (n: number, tick: number): Kind => geo.kind(n, tick);
  const surfaceWater = model.terrain === "relief-3";
  /**
   * Water at a point under the relief rule: surface elevation, depth,
   * current and white water. relief-3 water surfaces follow rivers and
   * lakes above sea level; older rules have the sea-level plane only.
   */
  function water(v: V) {
    return waterOf(ground.sample(v));
  }
  /** `water` from an existing sample of the same point (no second sample). */
  function waterOf(s: ReliefSample) {
    if (!surfaceWater) {
      const d = Math.max(0, -s.height);
      return { surface: 0, depth: d, current: 0, fall: 0, wet: d > 0 };
    }
    const wet = s.land < 0;
    return {
      surface: s.water ?? 0,
      depth: wet ? Math.max(0, (s.water ?? 0) - s.height) : 0,
      current: s.current ?? 0,
      fall: s.fall ?? 0,
      wet,
    };
  }
  /** Water depth (m) at a point under the relief rule; 0 on land. */
  const depth = (v: V) => (surfaceWater ? water(v).depth : Math.max(0, -ground.sample(v).height));
  /**
   * Continuous checks for a straight move from `a` to `b` (unit directions)
   * by a body of `radius` metres. Only active rules contribute; legacy
   * worlds always return undefined here and use the cell checks alone.
   */
  function blocked(
    a: V,
    b: V,
    radius: number,
    cap = walker,
    tick = 0,
  ): Blocker | undefined {
    const metres = w.distance(a, b);
    if (!metres) return;
    const steps = Math.max(1, Math.ceil(metres / 0.25));
    let prev = model.terrain !== "cells-1" ? ground.sample(a).height : 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const v = normal([
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]);
      if (model.terrain !== "cells-1") {
        const s = ground.sample(v);
        const h = s.height;
        const k = kind(locate(v), tick);
        // Bridges carry walkers over the channel at the deck.
        if (k !== "bridge") {
          if (surfaceWater) {
            const wv = waterOf(s);
            if (wv.depth > cap.wade) return { reason: "depth", at: v };
            // Dangerous currents (rapids, the lip of a waterfall).
            if (wv.wet && wv.current > cap.current) return { reason: "current", at: v };
          } else if (-h > cap.wade) return { reason: "depth", at: v };
          const rise = Math.abs(Math.max(0, h) - Math.max(0, prev));
          const run = metres / steps;
          if (rise > cap.step) return { reason: "step", at: v };
          if (rise / run > Math.tan((cap.slope * Math.PI) / 180))
            return { reason: "slope", at: v };
        }
        prev = k === "bridge" ? 0.12 : h;
      }
      if (flora) {
        for (const o of flora.solids(v, radius + reach)) {
          if (w.distance(o.up, v) < o.radius + radius)
            return {
              reason:
                o.asset === "log-01"
                  ? "log"
                  : o.asset.startsWith("pine") || o.asset.startsWith("oak")
                    ? "tree"
                    : "rock",
              at: v,
              obstacle: o.id,
            };
        }
      }
    }
  }
  /** Is a body able to stand here under every active rule? */
  function standable(v: V, radius: number, cap = walker, tick = 0) {
    const k = kind(locate(v), tick);
    // The cell rule first (same evaluation the legacy navigation uses).
    if (!evaluate(surface(k), cap).traversable) return false;
    if (model.terrain !== "cells-1" && k !== "bridge" && depth(v) > cap.wade)
      return false;
    if (surfaceWater) {
      const wv = water(v);
      if (wv.wet && wv.current > cap.current) return false;
    }
    if (flora)
      for (const o of flora.solids(v, radius + reach))
        if (w.distance(o.up, v) < o.radius + radius) return false;
    return true;
  }
  return { model, kind, relief: ground, flora, depth, water, blocked, standable };
}
