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
//   - patches, which have canonical positions defined in metres from the
//     face centre, are re-anchored only when the radius changes (reported).
// Positions are unit directions, so a radius change keeps every actor's
// angular coordinates; metric distances scale by newRadius/oldRadius.
import { SphericalWorld, mix, normal, cross, type V } from "./geometry";
import {
  authority,
  worldOf,
  scales,
  type WorldModel,
} from "../biosphere/authority";
import { characterShape } from "../biosphere/body";
import { capabilities } from "../biosphere/navigation";
import { locate as locateOf, walker } from "../biosphere/terrain";
import { initial } from "./simulation";
import { planetModel, validateWorld, type Planet } from "./state";

export type MigrationPolicy = {
  stranded?: "hold" | "nearest";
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
  if (P.radius !== oldRadius) {
    report.notes.push(
      `Radius ${oldRadius} m → ${P.radius} m: unit directions kept; metric distances ×${(P.radius / oldRadius).toFixed(3)}. Odometers, trails and cognitive maps keep their recorded metres.`,
    );
    const plain = new SphericalWorld(P.radius, seed);
    for (const r of p.regions) {
      r.radius = P.radius;
      const canonical = initial(plain, r.id, r.owner);
      r.patches.forEach((patch, i) => {
        report.patches.push({
          region: r.id,
          index: i,
          from: patch.up,
          to: canonical.patches[i].up,
        });
        patch.up = canonical.patches[i].up;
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
      if (P.stranded === "nearest") {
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
  validateWorld(p);
  return { planet: p, report };
}
