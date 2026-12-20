// Authoritative water queries for vessels (M2). Headless.
//
// Everything comes from the world's relief, hydrology and geography rules
// (relief-3 water surfaces, continents-4/5 hydrology flags and downstream
// links): the same data walkers and wildlife are validated against. The
// renderer never decides where a hull may float.
import { authority, type ModelWorld } from "../biosphere/authority";
import { HYDRO, OCEAN } from "../biosphere/continents3";
import { geography } from "../biosphere/geography";
import { locate, point } from "../biosphere/terrain";
import { cross, dot, mix, normal, tangent, type V } from "../planet/geometry";
import { vesselCatalog, type WaterEnv } from "./catalog";

export type WaterPoint = {
  /** null on land (or a dry bank). */
  env: WaterEnv | null;
  depth: number;
  /** Elevation of the water surface (m above sea level). */
  surface: number;
  /** Current speed (m/s) and its tangent direction (downstream; zero in still water). */
  current: number;
  flow: V;
  /** White water: 1 waterfall, 0.5 rapids, 0 calm. */
  fall: number;
};

const cache = new Map<string, ReturnType<typeof build>>();
function build(w: ModelWorld) {
  const A = authority(w);
  const g = geography(w.seed, w.model.geography);
  const a = g.atlas;
  const zero: V = [0, 0, 0];
  function at(v: V): WaterPoint {
    const s = A.relief.sample(v);
    const wv = A.water(v);
    if (!wv.wet || wv.depth <= 0) return { env: null, depth: 0, surface: s.height, current: 0, flow: zero, fall: 0 };
    const n = locate(v);
    const h = a ? a.hydro[n] : 0;
    let env: WaterEnv;
    if (h & (HYDRO.lake | HYDRO.tarn)) env = "lake";
    else if ((a && a.terrain[n] !== OCEAN && h & (HYDRO.river | HYDRO.stream)) || wv.surface > 0.05) env = "river";
    else env = wv.depth < vesselCatalog.shelfDepth ? "coast" : "ocean";
    let flow = zero;
    if (wv.current > 0 && a && a.down[n] >= 0) {
      const d = point(a.down[n]);
      if (dot(d, v) < 1 - 1e-12) flow = tangent(v, d);
    }
    return { env, depth: wv.depth, surface: wv.surface, current: wv.current, flow, fall: wv.fall };
  }
  return { A, g, at };
}
/** Water queries of one world (cached per seed, radius and rules). */
export function waters(w: ModelWorld) {
  const key = w.seed + "/" + w.radius + "/" + JSON.stringify(w.model);
  let hit = cache.get(key);
  if (!hit) {
    hit = build(w);
    if (cache.size > 8) cache.clear();
    cache.set(key, hit);
  }
  return hit;
}

/**
 * Steady wind (m/s, tangent vector) at a direction and tick: trade-wind
 * bands in latitude (y axis), slowly veering with time. Deterministic.
 */
export function windAt(v: V, tick: number): V {
  const east = cross([0, 1, 0], v);
  const len = Math.hypot(east[0], east[1], east[2]);
  if (len < 1e-6) return [0, 0, 0];
  const e = normal(east);
  const north = cross(v, e);
  const lat = Math.asin(Math.max(-1, Math.min(1, v[1])));
  const band = Math.cos(3 * lat);
  // Easterlies where band > 0 (blowing toward the west), westerlies elsewhere.
  const sign = band >= 0 ? -1 : 1;
  const veer = 0.35 * Math.sin(tick / 300 + v[0] * 2 + v[2]);
  const speed = vesselCatalog.wind * (0.6 + 0.4 * Math.abs(band));
  const d = mix(e, sign * Math.cos(veer), north, Math.sin(veer));
  return [d[0] * speed, d[1] * speed, d[2] * speed];
}
