// Harbour search (M2): host-side scenario and evidence tooling, never an
// NPC observation. A harbour is a berth pose (position and heading) where
// a hull of a type floats in allowed water at a payload, and a body can step
// ashore from a boarding point onto standable, dry, gently sloping ground.
import { cross, mix, normal, tangent, type V } from "../planet/geometry";
import type { ModelWorld } from "../biosphere/authority";
import { vesselProfile, type VesselType } from "./catalog";
import { berthLeg, landingFrom } from "./vessels";
import { waters } from "./water";

export type Harbour = { up: V; forward: V; landing: V; metres: number; env: string };

/**
 * Nearest berths to `near` (ring search every 1 m out to `maxMetres`, 48
 * bearings): water of an allowed environment with land within the boarding
 * reach of the beam, a heading along the shore that passes the hull-outline
 * hull check, and a safe landing from it. Deterministic.
 */
export function harbours(w: ModelWorld, type: VesselType, near: V, maxMetres: number, payloadKg?: number, count = 1): Harbour[] {
  const p = vesselProfile(type);
  // Worst case by default: the fully loaded draft.
  const kg = payloadKg ?? p.payloadKg;
  const W = waters(w);
  const out: Harbour[] = [];
  const base = tangent(near, Math.abs(near[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  const side = cross(near, base);
  for (let d = 1; d <= maxMetres && out.length < count; d += 1)
    for (let k = 0; k < 48 && out.length < count; k++) {
      const a = (k * Math.PI) / 24;
      const c = w.travel({ up: near, forward: normal(mix(base, Math.cos(a), side, Math.sin(a))) }, d).up;
      const s = W.at(c);
      if (!s.env || !p.waters.includes(s.env)) continue;
      if (out.some((h) => w.distance(h.up, c) < 2 * p.length)) continue;
      // Direction of the nearest land within the reach of the beam.
      let shore: V | null = null;
      const f0 = tangent(c, base),
        s0 = cross(c, f0);
      for (let j = 0; j < 16 && !shore; j++) {
        const b = (j * Math.PI) / 8;
        const dir = normal(mix(f0, Math.cos(b), s0, Math.sin(b)));
        if (!W.at(w.travel({ up: c, forward: dir }, p.beam / 2 + p.reach * 0.7).up).env) shore = dir;
      }
      if (!shore) continue;
      // Berth headings: bow-in toward the shore first, then oblique, then
      // along the shore. The berth is approached straight from an approach
      // point with room to turn, and left by backing off along the same leg.
      for (const turn of [0, 0.5, -0.5, 1, -1, Math.PI / 2, -Math.PI / 2]) {
        const fwd = tangent(c, mix(shore, Math.cos(turn), cross(c, shore), Math.sin(turn)));
        if (typeof berthLeg(w, type, kg, c, fwd) === "string") continue;
        const l = landingFrom(w, type, c, fwd);
        if (typeof l === "string") continue;
        out.push({ up: c, forward: fwd, landing: l.at, metres: d, env: s.env });
        break;
      }
    }
  return out;
}
