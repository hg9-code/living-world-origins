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
import { sharedFlora } from "./flora";
import { geography, geographies, type GeographyId } from "./geography";
import { relief } from "./relief";
import {
  ecosystemRules,
  speciesRules,
  type EcosystemRule,
  type SpeciesRule,
} from "./ecosystems";
import { evaluate, locate, surface, walker, type Kind } from "./terrain";

export const terrainRules = ["cells-1", "relief-1", "relief-2"] as const;
export const collisionRules = ["cells-1", "trunks-1", "trunks-2"] as const;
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
export const models = {
  legacy: legacyModel,
  compatible: compatibleModel,
  natural: naturalModel,
  natural2: natural2Model,
  natural3: natural3Model,
};

export function validModel(m: unknown): m is WorldModel {
  if (!m || typeof m !== "object") return false;
  const o = m as Record<string, unknown>;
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
  a.species === b.species;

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
    m.collision === "trunks-2" ? "trunks-2" : "trunks-1",
  );
}

export type Blocker = {
  reason: "slope" | "step" | "depth" | "tree" | "rock" | "log";
  at: V;
  obstacle?: string;
};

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
  /** Water depth (m) at a point under the relief rule; 0 on land. */
  const depth = (v: V) => Math.max(0, -ground.sample(v).height);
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
        const h = ground.sample(v).height;
        const k = kind(locate(v), tick);
        // Bridges carry walkers over the channel at the deck.
        if (k !== "bridge") {
          if (-h > cap.wade) return { reason: "depth", at: v };
          const rise = Math.abs(Math.max(0, h) - Math.max(0, prev));
          const run = metres / steps;
          if (rise > cap.step) return { reason: "step", at: v };
          if (rise / run > Math.tan((cap.slope * Math.PI) / 180))
            return { reason: "slope", at: v };
        }
        prev = k === "bridge" ? 0.12 : h;
      }
      if (flora) {
        for (const o of flora.obstacles(v, radius + 1.5)) {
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
    if (flora)
      for (const o of flora.obstacles(v, radius + 1.5))
        if (w.distance(o.up, v) < o.radius + radius) return false;
    return true;
  }
  return { model, kind, relief: ground, flora, depth, blocked, standable };
}
