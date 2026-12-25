// Explicit, deterministic, reported world-model migration (Phase 12A.1R.2).
//
// Input: a validated Planet. Output: a new Planet (version 2) plus a report.
// The source is never modified. NPC identity, memory, brain, vitals, genes,
// trips, resources, seeds, owners, epochs, tick and event history are copied
// unchanged. The only state a migration may change is listed in the report:
//   - actors that cannot stand under the new rules, by `policy`:
//       'hold'    keep them exactly where they are (reported as stranded);
//       'nearest' move them to the nearest standable point within
//                 `maxMetres` along a deterministic search, reported with
//                 from/to/metres; if none exists they are held.
//       'anchor'  (OPT.4) move them to the nearest standable point around
//                 their region's resource site (rings out to 40 m), for
//                 geography changes where the old position is now sea;
//                 reported like 'nearest'; held if none exists.
//   - wildlife (OPT.4R highlands, fauna rule): founders are spawned when
//     the target adds a fauna rule, every entity is listed when the target
//     drops it, and kept entities are re-seated on the target relief
//     (walkers on the ground, birds at least on the ground or perch) and
//     listed with their old and new elevation. Never silent.
//   - founders (M1, population rule founders-1): when the target adds the
//     rule, each continent's founder group is added at its founder site
//     (new ids Kin-<continent><n>, fresh minds and, with ecology, founder
//     genomes), listed with their sites; when the target drops the rule,
//     every founder is listed as removed (the verified backup keeps them;
//     rollback restores it). Existing actors are never renamed or edited.
//   - patches, which have canonical positions defined in metres from the
//     region's resource site, are re-anchored when the radius or the site
//     rule (geography) changes (reported). Patch ids, kinds, amounts and
//     regrowth state are kept: only `up` moves.
// Positions are unit directions, so a radius change keeps every actor's
// angular coordinates; metric distances scale by newRadius/oldRadius.
import { SphericalWorld, dot, mix, normal, cross, type V } from "./geometry";
import {
  authority,
  worldOf,
  scales,
  type WorldModel,
} from "../biosphere/authority";
import { characterShape } from "../biosphere/body";
import { capabilities } from "../biosphere/navigation";
import { locate as locateOf, walker } from "../biosphere/terrain";
import { actor, initial, siteFrame } from "./simulation";
import { founderSites, founderPattern } from "../biosphere/founders";
import { founder as founderGenome } from "../biosphere/population";
import { createMind } from "../cognition/memory";
import { pinned } from "../workers/protocol";
import { airborne } from "../biosphere/wildlife";
import { emptyMap } from "../survival/navigate";
import { grantReserve, profileKind } from "../survival/reserve";
import {
  addSurvival,
  addReserves,
  addTransport,
  addWildlife,
  expectedContinents,
  expectedPopulations,
  planetModel,
  validateWorld,
  type Planet,
} from "./state";

export type MigrationPolicy = {
  stranded?: "hold" | "nearest" | "anchor";
  maxMetres?: number;
  radius?: number;
};
export type MigrationReport = {
  format: "world-migration-1";
  source: { hash: string; version: 1 | 2; model: WorldModel; radius: number };
  target: { version: 2; model: WorldModel; radius: number };
  tick: number;
  policy: Required<MigrationPolicy>;
  actors: number;
  unchanged: string[];
  relocated: { id: string; from: V; to: V; metres: number; reason: string }[];
  stranded: { id: string; at: V; reason: string }[];
  patches: { region: string; index: number; from: V; to: V }[];
  invalidPatches: { region: string; index: number; reason: string }[];
  notes: string[];
  /** Present when the source or the target has a population rule (M1). */
  founders?: {
    added: string[];
    removed: string[];
    sites: { continent: string; face: string; plateau: boolean; landform: string; biome: string }[];
  };
  /** Present when the source or the target has the vessels-1 / cargo-1 rules (M2). */
  transport?: {
    added: boolean;
    removedVessels: string[];
    removedStores: string[];
    removedUnits: number;
  };
  /** Present when the source or the target has reserve-1 (natural11, S2R.1). */
  reserve?: { granted: string[]; removed: string[] };
  /** Present when the source or the target has habitat-1 (natural10/11, S2R.1). */
  habitat?: { rule: string | null; relocated: string[] };
  /** Present when the source or the target has survival-1 (natural8, S2). */
  survival?: {
    added: boolean;
    removed: boolean;
    /** Actors and wildlife given empty carries / needs (added) or whose survival fields were dropped (removed). */
    actors: string[];
    wildlife: string[];
  };
  /** Present when the source or the target has a fauna rule. */
  wildlife?: {
    added: string[];
    removed: string[];
    reseated: { id: string; from: number; to: number }[];
  };
};

function why(
  A: ReturnType<typeof authority>,
  v: V,
  radius: number,
  cap = walker,
) {
  if (A.standable(v, radius, cap)) return "";
  const k = A.kind(locateOf(v), 0);
  if (A.depth(v) > cap.wade) return "water " + A.depth(v).toFixed(2) + " m";
  if (A.flora?.obstacles(v, radius + 1.5).length) return "obstacle";
  return "terrain " + k;
}

export function migrateWorld(
  source: Planet,
  model: WorldModel,
  policy: MigrationPolicy = {},
  hash = "",
) {
  validateWorld(source);
  const from = planetModel(source);
  const oldRadius = source.regions[0].radius;
  const P: Required<MigrationPolicy> = {
    stranded: policy.stranded ?? "hold",
    maxMetres: policy.maxMetres ?? 6,
    radius: policy.radius ?? oldRadius,
  };
  if (!Object.values(scales).includes(P.radius as 32))
    throw Error("Unsupported planetary radius " + P.radius);
  if (!(P.maxMetres > 0 && P.maxMetres <= 50)) throw Error("Invalid maxMetres");
  const p: Planet = structuredClone(source);
  p.version = 2;
  p.world = { ...model };
  // continents-3 worlds record their continents (verified on restore);
  // migrating to any other geography drops the record.
  delete p.continents;
  const continents = expectedContinents(p);
  if (continents) p.continents = continents;
  const seed = p.regions[0].seed;
  const w = worldOf(P.radius, seed, model);
  const A = authority(w);
  const report: MigrationReport = {
    format: "world-migration-1",
    source: { hash, version: source.version, model: from, radius: oldRadius },
    target: { version: 2, model: { ...model }, radius: P.radius },
    tick: p.regions[0].tick,
    policy: P,
    actors: 0,
    unchanged: [],
    relocated: [],
    stranded: [],
    patches: [],
    invalidPatches: [],
    notes: [],
  };
  if (P.radius !== oldRadius)
    report.notes.push(
      `Radius ${oldRadius} m → ${P.radius} m: unit directions kept; metric distances ×${(P.radius / oldRadius).toFixed(3)}. Odometers, trails and cognitive maps keep their recorded metres.`,
    );
  {
    const plain = new SphericalWorld(P.radius, seed);
    for (const r of p.regions) {
      r.radius = P.radius;
      const canonical = initial(plain, r.id, r.owner, model);
      r.patches.forEach((patch, i) => {
        const to = canonical.patches[i].up;
        if (to.every((x, k) => x === patch.up[k])) return;
        report.patches.push({ region: r.id, index: i, from: patch.up, to });
        patch.up = to;
      });
    }
  }
  for (const r of p.regions)
    r.patches.forEach((patch, i) => {
      const reason = why(A, patch.up, 0.3);
      if (reason)
        report.invalidPatches.push({ region: r.id, index: i, reason });
    });
  for (const r of p.regions)
    for (const a of r.actors) {
      report.actors++;
      const cap = p.life?.genes[a.id] ? capabilities(p.life, a) : walker;
      const radius = characterShape(a.id).radius;
      const reason = why(A, a.up, radius, cap);
      if (!reason) {
        report.unchanged.push(a.id);
        continue;
      }
      let to: V | undefined,
        metres = 0;
      if (P.stranded === "anchor") {
        // Rings every 0.5 m around the region's site, 32 bearings each.
        const site = siteFrame(seed, model, r.id, P.radius);
        const side = cross(site.up, site.forward);
        search: for (let d = 0; d <= 40 + 1e-9; d += 0.5)
          for (let k = 0; k < (d ? 32 : 1); k++) {
            const t = (k * Math.PI) / 16;
            const heading = normal(
              mix(site.forward, Math.cos(t), side, Math.sin(t)),
            );
            const v = d ? w.travel({ up: site.up, forward: heading }, d).up : site.up;
            if (A.standable(v, radius, cap)) {
              to = v;
              metres = Math.acos(Math.min(1, dot(a.up, v))) * P.radius;
              break search;
            }
          }
      } else if (P.stranded === "nearest") {
        // Rings every 0.5 m, 16 bearings each, starting from a.forward.
        const side = cross(a.up, a.forward);
        search: for (let d = 0.5; d <= P.maxMetres + 1e-9; d += 0.5)
          for (let k = 0; k < 16; k++) {
            const t = (k * Math.PI) / 8;
            const heading = normal(
              mix(a.forward, Math.cos(t), side, Math.sin(t)),
            );
            const v = w.travel({ up: a.up, forward: heading }, d).up;
            if (A.standable(v, radius, cap)) {
              to = v;
              metres = d;
              break search;
            }
          }
      }
      if (to) {
        report.relocated.push({ id: a.id, from: a.up, to, metres, reason });
        // Position and heading only; identity, memory and vitals untouched.
        const f = a.forward,
          along = f[0] * to[0] + f[1] * to[1] + f[2] * to[2];
        a.up = to;
        a.forward = normal(mix(f, 1, to, -along));
      } else report.stranded.push({ id: a.id, at: a.up, reason });
    }
  if (model.geography !== from.geography)
    report.notes.push(
      "Geography changed: journeys keep their remembered cells; NPCs re-plan when the new terrain blocks a remembered route.",
    );
  if (model.terrain !== from.terrain)
    report.notes.push(
      `Terrain rule ${from.terrain} → ${model.terrain}: heights and depths change; actors are re-validated above.`,
    );
  if (p.continents)
    report.notes.push(
      `Continents recorded (${p.continents.map((c) => `${c.id} ${c.land}‰`).join(", ")}); ecosystem ${model.ecosystem}, species ${model.species}. Actors keep their positions unless the policy above moved them; no actor is assigned to a continent.`,
    );
  else if (source.continents)
    report.notes.push("Continent record removed: the target geography has no continents-3 atlas.");
  if (!["hold", "nearest", "anchor"].includes(P.stranded))
    throw Error("Invalid stranded policy " + P.stranded);
  if (model.population || from.population) {
    const fr = { added: [] as string[], removed: [] as string[], sites: [] as NonNullable<MigrationReport["founders"]>["sites"] };
    if (!from.population) {
      const sites = founderSites(seed, P.radius, model);
      const existing = new Set(p.regions.flatMap((r) => r.actors.map((a) => a.id)));
      for (const site of sites) {
        const r = p.regions.find((x) => x.id === site.face)!;
        fr.sites.push({ continent: site.continent, face: site.face, plateau: site.plateau, landform: site.landform, biome: site.biome });
        for (const f of site.founders) {
          if (existing.has(f.id)) throw Error("Founder id already in use: " + f.id);
          const a = actor(f.id, pinned, f.up, f.forward);
          a.brain = createMind(a.id, "full", 6, 4);
          a.vitals = { ...a.vitals, hunger: 0.85 };
          r.actors.push(a);
          if (p.life) p.life.genes[f.id] = founderGenome(seed, f.id);
          fr.added.push(f.id);
        }
      }
      report.notes.push(
        `Population ${model.population}: ${fr.added.length} founders added on ${fr.sites.map((x) => `${x.continent}@${x.face}${x.plateau ? " (plateau)" : ""}`).join(", ")}; existing actors untouched.`,
      );
    } else if (!model.population) {
      for (const r of p.regions)
        r.actors = r.actors.filter((a) => {
          if (!founderPattern.test(a.id)) return true;
          fr.removed.push(a.id);
          if (p.life) {
            delete p.life.genes[a.id];
            delete p.life.trips[a.id];
          }
          return false;
        });
      if (p.life && fr.removed.length)
        throw Error("Cannot drop founders-1 from an ecology world (life counts would change); restore the pre-migration backup instead");
      report.notes.push(`Population rule removed: ${fr.removed.length} founders listed as removed (kept in the verified backup).`);
    }
    report.founders = fr;
  }
  if (model.fauna || from.fauna) {
    const wild = { added: [] as string[], removed: [] as string[], reseated: [] as { id: string; from: number; to: number }[] };
    if (!from.fauna) {
      addWildlife(p);
      wild.added = p.regions.flatMap((r) => r.wildlife!.map((x) => x.id));
      report.notes.push(`Wildlife ${model.fauna}: ${wild.added.length} founders spawned; actors untouched.`);
    } else if (!model.fauna) {
      wild.removed = p.regions.flatMap((r) => r.wildlife!.map((x) => x.id));
      for (const r of p.regions) delete r.wildlife;
      delete p.fauna;
      delete p.populations;
      report.notes.push(`Wildlife rule removed: ${wild.removed.length} wildlife entities listed as removed.`);
    } else {
      p.populations = expectedPopulations(p);
      for (const r of p.regions)
        for (const x of r.wildlife!) {
          const ground = A.relief.sample(x.up);
          const floor = ground.land < 0 ? Math.max(ground.height, ground.water ?? 0) : ground.height;
          const to = x.state === "perch" || airborne(x.state) ? Math.max(x.alt, floor) : floor;
          if (Math.abs(to - x.alt) > 1e-7) {
            wild.reseated.push({ id: x.id, from: x.alt, to });
            x.alt = Math.round(to * 1e7) / 1e7;
          }
        }
    }
    report.wildlife = wild;
  }
  if (model.transport || from.transport) {
    const tr = { added: false, removedVessels: [] as string[], removedStores: [] as string[], removedUnits: 0 };
    if (!from.transport) {
      addTransport(p);
      tr.added = true;
      report.notes.push(`Transport ${model.transport} / ${model.cargo}: empty fleet and stores added; no vessel, store or item exists until a command creates one.`);
    } else if (!model.transport) {
      // Nobody may be left floating: everyone must have disembarked first.
      const aboard = p.regions.flatMap((r) => (r.vessels ?? []).flatMap((v) => [...v.passengers, ...v.animals].map((x) => x.id)));
      if (aboard.length || p.transport!.walks.length)
        throw Error("Cannot drop vessels-1 while entities are aboard or walking (" + [...aboard, ...p.transport!.walks.map((k) => k.entity)].join(", ") + "); disembark them first or restore the backup");
      for (const r of p.regions) {
        tr.removedVessels.push(...r.vessels!.map((v) => v.id));
        tr.removedStores.push(...r.stores!.map((x) => x.id));
        delete r.vessels;
        delete r.stores;
      }
      tr.removedUnits = Object.values(p.transport!.totals).reduce((a, b) => a + b, 0);
      delete p.transport;
      report.notes.push(`Transport rules removed: ${tr.removedVessels.length} vessels, ${tr.removedStores.length} stores and ${tr.removedUnits} item units listed as removed (kept in the verified backup).`);
    } else if (P.radius !== oldRadius && p.regions.some((r) => r.vessels!.length))
      throw Error("Cannot change the radius of a world with vessels afloat (their water would change); restore the backup instead");
    else if (from.transport !== model.transport) {
      const t = p.transport!;
      if (model.transport === "vessels-2") {
        // vessels-1 → vessels-2 (M2R): same vessels, manifests and stores;
        // no request is pending, nothing is reserved, and an order under
        // way keeps its route (its berth is unknown: none is reserved).
        t.version = "vessels-2";
        t.plans = [];
        t.reservations = [];
        for (const r of p.regions)
          for (const v of r.vessels!)
            if (v.order)
              Object.assign(v.order, { origin: v.up, to: v.order.waypoints[v.order.waypoints.length - 1], berth: null, replans: 0, waiting: "" });
        report.notes.push("Transport vessels-1 → vessels-2: asynchronous hull-aware planning and reservations; vessels, manifests, stores and orders kept.");
      } else {
        // vessels-2 → vessels-1: only without pending planning requests.
        if (t.plans!.length)
          throw Error("Cannot drop vessels-2 while routes are being planned (" + t.plans!.map((q) => q.id).join(", ") + "); wait or stop the vessels first, or restore the backup");
        const dropped = t.reservations!.map((x) => x.id);
        delete t.plans;
        delete t.reservations;
        t.version = "vessels-1";
        for (const r of p.regions)
          for (const v of r.vessels!)
            if (v.order) {
              const o = v.order as unknown as Record<string, unknown>;
              for (const k of ["origin", "to", "berth", "replans", "waiting"]) delete o[k];
            }
        report.notes.push(`Transport vessels-2 → vessels-1: ${dropped.length} reservations released (${dropped.join(", ") || "none"}).`);
      }
    }
    report.transport = tr;
  }
  if (model.survival || from.survival) {
    const sv = { added: false, removed: false, actors: [] as string[], wildlife: [] as string[] };
    if (!from.survival) {
      // natural7 → natural8: every plant is full (no delta), carries and
      // foraging memories start empty, wildlife gets hunger and thirst.
      // Vitals, identities, minds, memories, vessels and cargo are kept.
      addSurvival(p, model.forage);
      sv.added = true;
      sv.actors = p.regions.flatMap((r) => r.actors.map((a) => a.id));
      sv.wildlife = p.regions.flatMap((r) => (r.wildlife ?? []).map((x) => x.id));
      report.notes.push(
        `Survival ${model.survival} / ${model.forage} / ${model.diet}: food from edible flora (no harvest yet), drinking from fresh terrain water, empty carries for ${sv.actors.length} actors, hunger and thirst 0.2 for ${sv.wildlife.length} animals; vitals, minds and memories unchanged.`,
      );
    } else if (!model.survival) {
      // natural8 → older rules: refused while anything would be lost
      // (harvested or grazed plants, carried food, learned foraging).
      const lost: string[] = [];
      for (const r of p.regions) {
        if (r.food!.length) lost.push(`${r.food!.length} harvested sources in ${r.id}`);
        if (r.biomass!.length) lost.push(`${r.biomass!.length} grazed pools in ${r.id}`);
        for (const a of r.actors) {
          if (a.carry!.length) lost.push(`carried food of ${a.id}`);
          const m = a.forage!;
          if (m.cues.length || m.water || m.food) lost.push(`foraging memory of ${a.id}`);
          if (m.map && (m.map.places.length || m.map.tiles.length || m.map.trail.length)) lost.push(`spatial memory of ${a.id}`);
        }
      }
      if (lost.length)
        throw Error("Cannot drop survival-1: " + lost.slice(0, 6).join(", ") + (lost.length > 6 ? ", …" : "") + " would be lost; restore the backup instead");
      for (const r of p.regions) {
        delete r.food;
        delete r.biomass;
        for (const a of r.actors) {
          delete a.carry;
          delete a.forage;
          sv.actors.push(a.id);
        }
        for (const x of r.wildlife ?? []) {
          delete x.hunger;
          delete x.thirst;
          sv.wildlife.push(x.id);
        }
      }
      for (const v of p.regions.flatMap((r) => r.vessels ?? []))
        for (const x of v.animals)
          if (x.wild) {
            delete x.wild.hunger;
            delete x.wild.thirst;
          }
      delete p.survival;
      sv.removed = true;
      report.notes.push(`Survival rules removed: no harvest, carry or foraging memory existed; animal hunger and thirst dropped for ${sv.wildlife.length} animals.`);
    } else if (model.forage !== from.forage) {
      if (model.forage === "forage-2") {
        // natural8 → natural9: every actor keeps its foraging memory and
        // starts an empty private spatial memory (nothing is learned for it).
        for (const r of p.regions)
          for (const a of r.actors) {
            a.forage!.map = emptyMap();
            sv.actors.push(a.id);
          }
        report.notes.push(`Foraging ${from.forage} → ${model.forage}: empty spatial memory for ${sv.actors.length} actors; carries, cues, vitals, minds and memories unchanged.`);
      } else {
        // natural9 → natural8: refused while learned spatial memory would be lost.
        const lost = p.regions.flatMap((r) =>
          r.actors.filter((a) => a.forage!.map && (a.forage!.map.places.length || a.forage!.map.tiles.length || a.forage!.map.trail.length)).map((a) => a.id),
        );
        if (lost.length)
          throw Error("Cannot drop forage-2: spatial memory of " + lost.slice(0, 6).join(", ") + (lost.length > 6 ? ", …" : "") + " would be lost; restore the backup instead");
        for (const r of p.regions)
          for (const a of r.actors) {
            delete a.forage!.map;
            sv.actors.push(a.id);
          }
        report.notes.push(`Foraging ${from.forage} → ${model.forage}: empty spatial memories removed for ${sv.actors.length} actors.`);
      }
      p.survival!.forage = model.forage!;
    }
    report.survival = sv;
  }
  // habitat-1 (S2R.1) only chooses spawn sites when a world is created:
  // migrating to or from it moves nobody (the region resource patches
  // follow their canonical sites, reported above).
  if (model.habitat || from.habitat) {
    report.habitat = { rule: model.habitat ?? null, relocated: [] };
    report.notes.push(
      model.habitat
        ? `Safe habitats ${model.habitat}: applies to entities created from now on; existing NPCs and animals are not moved.`
        : `Safe habitats ${from.habitat} dropped: initialisation only; nothing moves.`,
    );
  }
  // reserve-1 (S2R.1): granted once to every entity that has none (a
  // humanoid's only as far as its carry allows); leaving the rule is
  // refused once any reserve is below its full profile (used, or trimmed
  // when granted: the two cannot be told apart, so the safe answer is no).
  if (model.reserve || from.reserve) {
    const rv = { granted: [] as string[], removed: [] as string[] };
    const all = () => [
      ...p.regions.flatMap((r) => [...r.actors, ...(r.wildlife ?? [])]),
      ...p.regions.flatMap((r) => (r.vessels ?? []).flatMap((v) => v.animals.map((x) => x.wild).filter((x) => !!x))),
    ] as { id: string; reserve?: import("../survival/reserve").Reserve }[];
    if (model.reserve && !from.reserve) {
      const before = new Set(all().filter((x) => x.reserve).map((x) => x.id));
      addReserves(p);
      rv.granted = all().filter((x) => x.reserve && !before.has(x.id)).map((x) => x.id);
      report.notes.push(`Reserves ${model.reserve}: granted once to ${rv.granted.length} entities (never refilled); positions, vitals, minds and memories unchanged.`);
    } else if (!model.reserve && from.reserve) {
      const used = all().filter((x) => {
        if (!x.reserve) return false;
        const full = grantReserve(profileKind(x as { id: string; species?: string; policy?: string }));
        return x.reserve.food < full.food || x.reserve.water < full.water || x.reserve.energy < full.energy;
      });
      if (used.length)
        throw Error("Cannot drop reserve-1: reserves used (or trimmed to the carry limit when granted) by " + used.slice(0, 6).map((x) => x.id).join(", ") + (used.length > 6 ? ", …" : "") + " (the remaining amounts would be lost); restore the backup instead");
      for (const x of all()) if (x.reserve) {
        delete x.reserve;
        rv.removed.push(x.id);
      }
      report.notes.push(`Reserves ${from.reserve} dropped: ${rv.removed.length} unused reserves removed.`);
    }
    report.reserve = rv;
  }
  validateWorld(p);
  return { planet: p, report };
}
