// Continuous planetary relief for the ecology planet (Phase 12A.1R.2).
//
// Headless and deterministic: no DOM, WebGL or Three.js. The authoritative
// ecological cells (`terrain.ts`) stay the simulation source of truth. This
// module turns them into a continuous elevation field so the terrain mesh,
// ground camera and body placement no longer display cell polygons:
//
// * per-cell anchors (land/water sign, land height, water bed, blurred
//   mountain, forest and moisture influence) are interpolated with a compact
//   angular kernel on the sphere, so values agree across cube-face seams;
// * the sample position is domain-warped and fBm/ridged noise adds hills and
//   rock detail;
// * shorelines and riverbanks are the zero isoline of the interpolated
//   land/water field. Every cell centre keeps the authoritative land/water
//   class and, for water cells, the authoritative bed depth (tested).
//
// Elevations are metres relative to the water surface (sea level 0).
import { dot, faces, normal, type V } from "../planet/geometry";
import { cell, decode, half, locate, point, size, type Kind } from "./terrain";

const count = faces.length * size * size;

const landHeight: Partial<Record<Kind, number>> = {
  grass: 0.32,
  forest: 0.45,
  cliff: 3.6,
  ridge: 2.5,
  pass: 1.05,
  heat: 0.3,
  rock: 0.45,
  ice: 0.28,
  cold: 0.36,
  scree: 1.35,
};
/** Authoritative bed elevation of water cells (terrain.ts `surface`). */
const waterBed: Partial<Record<Kind, number>> = {
  ford: -0.32,
  deep: -2,
  bridge: -2,
  ocean: -10,
};
const mountainous = new Set<Kind>(["cliff", "ridge", "pass", "scree"]);

export type ReliefSample = {
  /** Elevation in metres relative to the water surface. */
  height: number;
  /** Signed land/water field: > 0 land, < 0 water, 0 at the shoreline. */
  land: number;
  /** Authoritative ecological class of the enclosing cell (tick 0). */
  kind: Kind;
  cell: number;
  forest: number;
  mountain: number;
  moisture: number;
  cold: number;
  heat: number;
  /**
   * relief-3: elevation (m) of the nearest water surface — the river or
   * lake level near inland water, 0 for the sea. The ground is wet where
   * `land` < 0, and the water depth is `water − height` there.
   */
  water?: number;
  /** relief-3: current (m/s) of the water at this point (0 on land and in still water). */
  current?: number;
  /** relief-3: white water — 1 waterfall, 0.5 rapids, 0 calm. */
  fall?: number;
  /** relief-3: open highland ground (0–1), grassy at height. */
  open?: number;
};

import { gradientNoise } from "./relief-noise";
import { geography, type GeographyId } from "./geography";
export { gradientNoise };

// --------------------------------------------------------------- relief ----
export type Relief = ReturnType<typeof buildRelief>;
/**
 * Relief rule versions. `relief-1` (and the presentation of `cells-1`
 * worlds) is the original radius-independent relief: heights in metres
 * tuned for R = 32 m, so larger planets are much flatter per cell.
 * `relief-2` (OPT.4) is scale-aware: the same fields with heights scaled by
 * `reliefScale(R)`, metric-scale hills and rock detail on land, and river
 * channels narrowed in cell units on large planets. At R = 32 it equals
 * relief-1 except for the narrower-channel rule (which is a no-op at 32).
 */
export type ReliefRule = "relief-1" | "relief-2" | "relief-3";
/**
 * `relief-3` (OPT.4R highlands) is relief-2 plus water surfaces above sea
 * level: river channels follow the continents-4 water levels (banks, bed
 * depth, currents, rapids and waterfalls), mountain lakes hold flat
 * surfaces at their spill level, and the rock detail is softened (no
 * isolated spikes). relief-1 and relief-2 are unchanged.
 */
export const reliefRule = (terrain: string): ReliefRule =>
  terrain === "relief-3" ? "relief-3" : terrain === "relief-2" ? "relief-2" : "relief-1";
/** Vertical scale of relief-2 at radius R (1 at R = 32). */
export const reliefScale = (radius: number) => Math.pow(Math.max(32, radius) / 32, 0.6);
/** Weight of the metric detail layer of relief-2 (0 at R = 32, 1 from 128). */
export const detailWeight = (radius: number) =>
  Math.min(1, Math.max(0, (radius - 32) / 96));
const cache = new Map<string, Relief>();
/**
 * Shared deterministic relief for a world seed, geography version and
 * terrain rule (relief-2 also depends on the planet radius).
 */
export function relief(
  seed: number,
  geo: GeographyId = "fixture-1",
  terrain: string = "relief-1",
  radius = 32,
): Relief {
  const rule = reliefRule(terrain);
  const key = rule === "relief-1" ? geo + ":" + seed : geo + ":" + seed + ":" + rule + ":" + radius;
  let r = cache.get(key);
  if (!r) {
    r = buildRelief(seed, geo, rule, radius);
    cache.set(key, r);
  }
  return r;
}

function buildRelief(seed: number, geo: GeographyId, rule: ReliefRule = "relief-1", worldRadius = 32) {
  const v3 = rule === "relief-3";
  const v2 = rule === "relief-2" || v3;
  const lift = v2 ? reliefScale(worldRadius) : 1;
  const detail = v2 ? detailWeight(worldRadius) : 0;
  // Channel width in cells shrinks on large planets (cells grow with R).
  const channelScale = v2 ? Math.pow(32 / Math.max(32, worldRadius), 0.25) : 1;
  const g = geography(seed, geo);
  const centres = new Float64Array(count * 3);
  const kinds: Kind[] = [];
  for (let n = 0; n < count; n++) {
    const c = point(n);
    centres.set(c, n * 3);
    kinds.push(g.kind(n, 0));
  }
  // 3×3 (blur) and 5×5 (sampling) neighbourhoods, continued across edges.
  const window: number[][] = [],
    wide: number[][] = [];
  const footprint = new Float64Array(count);
  for (let n = 0; n < count; n++) {
    const near = new Set<number>(),
      far = new Set<number>();
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const m = locate(point(n, dx, dy));
        far.add(m);
        if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) near.add(m);
      }
    window.push([...near]);
    wide.push([...far]);
    // Each cell owns a radial basis whose radius is its distance to the
    // nearest adjacent centre, so the sum is continuous on every face seam.
    const c = point(n);
    let sum = 0;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ])
      sum += Math.acos(Math.min(1, dot(c, point(n, dx, dy))));
    footprint[n] = (sum / 4) * 1.04;
  }
  function blur(field: Float64Array, passes: number) {
    let a = field;
    for (let k = 0; k < passes; k++) {
      const b = new Float64Array(count);
      for (let n = 0; n < count; n++) {
        let s = 0;
        for (const m of window[n]) s += a[m];
        b[n] = s / window[n].length;
      }
      a = b;
    }
    return a;
  }
  const sign = new Float64Array(count),
    land = new Float64Array(count),
    bed = new Float64Array(count),
    mountainRaw = new Float64Array(count),
    forestRaw = new Float64Array(count),
    waterRaw = new Float64Array(count),
    coldRaw = new Float64Array(count),
    heatRaw = new Float64Array(count),
    oceanRaw = new Float64Array(count);
  // With a continuous coastline field the sea is not taken from the cells:
  // cells only carry rivers and lakes, the field draws the coast.
  const coastField = g.coast;
  // relief-3: lake surfaces (m) of mountain-lake cells.
  const atlas = v3 ? g.atlas : undefined;
  const lakeLevel = new Float64Array(count);
  const openRaw = new Float64Array(count);
  const isTarn = (n: number) => !!atlas && !!(atlas.hydro[n] & 1024);
  for (let n = 0; n < count; n++) {
    const k = kinds[n];
    // Routed rivers are drawn by their channels, not by their cells.
    const routed =
      g.channels?.has(n) && (k === "deep" || k === "ford" || k === "bridge") && !isTarn(n);
    const water =
      (coastField && k === "ocean") || routed ? undefined : waterBed[k];
    sign[n] = water === undefined ? 1 : -1;
    land[n] = (landHeight[k] ?? 0.3) + g.lift(n);
    bed[n] = water ?? 0;
    mountainRaw[n] = mountainous.has(k) ? 1 : 0;
    forestRaw[n] = k === "forest" ? 1 : 0;
    waterRaw[n] = water === undefined ? 0 : 1;
    coldRaw[n] = k === "ice" ? 1 : k === "cold" ? 0.8 : 0;
    heatRaw[n] = k === "heat" ? 1 : 0;
    oceanRaw[n] = k === "ocean" ? 1 : 0;
    // relief-3: open highland ground (plateau, valley, meadow and mesa
    // surfaces with grass or forest) keeps its vegetation colour at height.
    if (atlas?.landform) {
      const f = atlas.landform[n];
      openRaw[n] = (f >= 4 && f <= 7) && (k === "grass" || k === "forest" || k === "pass") ? 1 : 0;
    }
    if (isTarn(n)) {
      lakeLevel[n] = atlas!.level![n] * lift;
      bed[n] = -1.4 * Math.min(lift, 2.5);
    }
  }
  // Continental shelf: the ocean fixture stores -10 m for every ocean cell.
  // Depth grows with distance from the coast instead of dropping 10 m at the
  // shoreline. Ocean traversal is decided by the cell class, not by depth.
  const open = blur(oceanRaw, 3);
  for (let n = 0; n < count; n++)
    if (kinds[n] === "ocean")
      bed[n] = -(
        1.4 +
        8.6 * Math.min(1, Math.max(0, (open[n] - 0.45) / 0.55)) ** 2
      );
  const mountain = blur(mountainRaw, 2),
    crag = blur(mountainRaw, 1),
    forest = blur(forestRaw, 1),
    moisture = blur(waterRaw, 3),
    cold = blur(coldRaw, 1),
    heat = blur(heatRaw, 1),
    openField = v3 ? blur(openRaw, 1) : openRaw;

  const n1 = gradientNoise(seed),
    n2 = gradientNoise(seed + 101),
    n3 = gradientNoise(seed + 202),
    n4 = gradientNoise(seed + 303);
  const fbm = (
    f: ReturnType<typeof gradientNoise>,
    x: number,
    y: number,
    z: number,
    octaves: number,
  ) => {
    let sum = 0,
      amp = 0.5,
      freq = 1;
    for (let i = 0; i < octaves; i++) {
      sum += amp * f(x * freq, y * freq, z * freq);
      freq *= 2.03;
      amp *= 0.5;
    }
    return sum;
  };
  const ridged = (x: number, y: number, z: number) => {
    let sum = 0,
      amp = 0.55,
      freq = 1,
      weight = 1;
    for (let i = 0; i < 3; i++) {
      let r = 1 - Math.abs(n4(x * freq, y * freq, z * freq));
      r *= r * weight;
      weight = Math.min(1, r * 1.6);
      sum += r * amp;
      freq *= 2.1;
      amp *= 0.48;
    }
    return sum;
  };
  // Noise coordinates in approximate cell units.
  const scale = size / 2;
  // Compact support of one cell: a cell centre only sees its own anchor.
  const radius = 1.0;
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  function sample(v: V): ReliefSample {
    const u = normal(v);
    // Continuous elevation, mountain weight and coastline in one evaluation.
    const shape = g.elevation?.(u);
    const x = u[0] * scale,
      y = u[1] * scale,
      z = u[2] * scale;
    // Domain warp of roughly a third of a cell bends rows into curves.
    const wa = 0.021;
    const w = normal([
      u[0] + wa * fbm(n1, x / 3.1, y / 3.1, z / 3.1, 3),
      u[1] + wa * fbm(n2, x / 3.1, y / 3.1, z / 3.1, 3),
      u[2] + wa * fbm(n3, x / 3.1, y / 3.1, z / 3.1, 3),
    ]);
    const centre = locate(w);
    let ws = 0,
      sL = 0,
      sLand = 0,
      wLand = 0,
      sBed = 0,
      wBed = 0,
      sM = 0,
      sR = 0,
      sF = 0,
      sW = 0,
      sC = 0,
      sH = 0,
      sLake = 0,
      sO = 0;
    for (const k of wide[centre]) {
      const c: V = [centres[k * 3], centres[k * 3 + 1], centres[k * 3 + 2]];
      const d = Math.acos(Math.min(1, dot(w, c))) / footprint[k] / radius;
      if (d >= 1) continue;
      const q = 1 - d * d,
        wt = q * q * q;
      ws += wt;
      sL += wt * sign[k];
      sM += wt * mountain[k];
      sR += wt * crag[k];
      sF += wt * forest[k];
      sW += wt * moisture[k];
      sC += wt * cold[k];
      sH += wt * heat[k];
      if (sign[k] > 0) {
        sLand += wt * land[k];
        wLand += wt;
      } else {
        sBed += wt * bed[k];
        wBed += wt;
        if (v3) sLake += wt * lakeLevel[k];
      }
      if (v3) sO += wt * openField[k];
    }
    const fallback = sign[centre] > 0;
    const inv = ws ? 1 / ws : 0;
    const mountainField = shape
      ? shape.mountain
      : ws
        ? sM * inv
        : mountain[centre];
    // Fine coastline roughness; never enough to flip a cell centre.
    let L =
      (ws ? sL * inv : fallback ? 1 : -1) +
      0.16 * fbm(n2, x / 1.4, y / 1.4, z / 1.4, 2);
    L = Math.max(-1, Math.min(1, L));
    // Continuous coastline (procedural geographies): the sea wins where the
    // field is below sea level; the shelf deepens with distance offshore.
    // River channels: distance to the nearest reach curve, with a meander
    // offset of about a quarter cell so banks are never straight.
    let river = Infinity,
      riverBed = 0,
      riverLevel = 0,
      riverCurrent = 0,
      riverFall = 0;
    if (g.channels) {
      const list = g.channels.get(centre);
      if (list) {
        const cellAngle = footprint[centre] / 1.04;
        const meander = 0.12 * fbm(n3, x * 1.3, y * 1.3, z * 1.3, 2);
        for (const ch of list) {
          let best = Infinity;
          // relief-3: curve parameter of the nearest point (segment, offset).
          let bestT = 0;
          let prev = ch.a;
          for (let i = 1; i <= 8; i++) {
            const t = i / 8,
              p = 1 - t;
            const q: V = [
              p * p * ch.a[0] + 2 * p * t * ch.via[0] + t * t * ch.b[0],
              p * p * ch.a[1] + 2 * p * t * ch.via[1] + t * t * ch.b[1],
              p * p * ch.a[2] + 2 * p * t * ch.via[2] + t * t * ch.b[2],
            ];
            const ab: V = [q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]];
            const len = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
            const s0 = Math.max(
              0,
              Math.min(
                1,
                ((w[0] - prev[0]) * ab[0] +
                  (w[1] - prev[1]) * ab[1] +
                  (w[2] - prev[2]) * ab[2]) /
                  len,
              ),
            );
            const dist = Math.hypot(
              w[0] - prev[0] - ab[0] * s0,
              w[1] - prev[1] - ab[1] * s0,
              w[2] - prev[2] - ab[2] * s0,
            );
            if (v3 && dist < best) bestT = (i - 1 + s0) / 8;
            best = Math.min(best, dist);
            prev = q;
          }
          const d = best / cellAngle + meander;
          const L = Math.max(-1, Math.min(1, (d - ch.half * channelScale) / 0.32));
          if (L < river) {
            river = L;
            riverBed = waterBed[ch.bed] ?? -2;
            if (v3) {
              const lv = ch.levels;
              const f = bestT * 8,
                i = Math.min(7, Math.floor(f));
              riverLevel = lv ? (lv[i] + (lv[i + 1] - lv[i]) * (f - i)) * lift : 0;
              const fall = ch.fall ?? 0;
              // White water only on the steep end of a rapid or waterfall.
              riverFall = fall && bestT > (fall === 1 ? 0.84 : 0.5) ? fall : 0;
              riverCurrent =
                fall === 1 && bestT > 0.84
                  ? 3
                  : fall
                    ? 1.3
                    : ch.bed === "ford"
                      ? 0.4
                      : 0.3 + 0.35 * Math.min(1, Math.sqrt((ch.flow ?? 9) / 40));
            }
          }
        }
      }
    }
    let sea = Infinity,
      c = 0;
    if (coastField) {
      c = shape ? shape.coast : coastField(u);
      // Exactly sea level counts as sea, as in the cell classification.
      sea = Math.max(-1, Math.min(1, (c > 0 ? c : Math.min(c, -1e-6)) / 0.05));
      if (sea < L) L = sea;
    }
    if (river < L) L = river;
    const hills =
      0.34 * (fbm(n1, x / 6.5, y / 6.5, z / 6.5, 4) + 0.45) +
      0.1 * fbm(n3, x / 1.6, y / 1.6, z / 1.6, 2);
    // relief-3 softens the rock detail (coherent ranges, no isolated spikes).
    const rock = ridged(x / 2.6, y / 2.6, z / 2.6) * (v3 ? 0.7 : 1);
    const landBase = shape
      ? shape.height
      : wLand
        ? sLand / wLand
        : land[centre];
    let landRaw =
      landBase +
      hills * (1 - 0.6 * mountainField) +
      0.55 * mountainField +
      (shape ? shape.mountain * 0.75 : ws ? sR * inv : crag[centre]) *
        1.2 *
        rock;
    if (v2) {
      // Scale-aware relief: heights grow with the planet (cells grow with
      // R, slopes stay steep enough to read), plus metric hills and rock
      // detail so ground-level terrain is not flat inside a large cell.
      landRaw *= lift;
      if (detail > 0) {
        const mx = u[0] * worldRadius,
          my = u[1] * worldRadius,
          mz = u[2] * worldRadius;
        const rough = 0.35 + 0.65 * mountainField;
        landRaw +=
          detail *
          (0.9 * fbm(n2, mx / 48, my / 48, mz / 48, 3) +
            rough * 0.35 * fbm(n3, mx / 16, my / 16, mz / 16, 2) +
            rough * 0.12 * fbm(n1, mx / 5, my / 5, mz / 5, 2));
      }
    }
    const landH = Math.max(0.14, landRaw);
    let bedH =
      river === L
        ? riverBed
        : sea === L && coastField
          ? -(1.4 + 8.6 * Math.min(1, Math.max(0, (-c - 0.02) / 0.25)) ** 2)
          : wBed
            ? sBed / wBed
            : bed[centre];
    // relief-2: deeper oceans and rivers on large planets; fords keep their
    // wadeable authoritative depth.
    if (v2 && !v3 && bedH < waterBed.ford!) bedH *= Math.min(lift, 3);
    let height: number;
    // relief-3: the water body that defines the shoreline sets the surface
    // W (river level, lake level or the sea at 0); depths are below W.
    let W = 0,
      current = 0,
      fall = 0;
    if (v3) {
      if (river === L) {
        W = riverLevel;
        current = riverCurrent;
        fall = riverFall;
        // Rivers: wadeable fords, otherwise a channel about a metre deep
        // growing slowly with the planet.
        bedH = riverBed === waterBed.ford ? waterBed.ford! : -1.1 * Math.min(lift, 2);
      } else if (!(sea === L && coastField)) {
        // Lake cells carry their scaled bed already.
        W = wBed ? sLake / wBed : 0;
      } else if (bedH < waterBed.ford!) bedH *= Math.min(lift, 3);
    }
    if (L >= 0) {
      const s = smooth(0, 0.55 + 0.3 * mountainField, L);
      if (v3 && W > 0) {
        // Banks above an elevated water surface: the ground near the water
        // rises at least 0.2 m per lift unit above it (fading out by L = 1),
        // so a river or lake is always contained by real terrain.
        const bank = W + 0.2 * lift;
        const land = landH + Math.max(0, bank - landH) * (1 - smooth(0.6, 1, L));
        height = W + (land - W) * s + (1 - s) * L * (0.75 + 2.5 * mountainField);
      } else height = landH * s + (1 - s) * L * (0.75 + 2.5 * mountainField);
    } else {
      // Bank profile: shallow shelf near the shoreline, authoritative bed inside.
      const s = smooth(0, 0.45, -L);
      height = v3 ? W + bedH * s + (1 - s) * L * 0.6 : bedH * s + (1 - s) * L * 0.6;
    }
    return {
      ...(v3 ? { water: W, current: L < 0 ? current : 0, fall: L < 0 ? fall : 0, open: ws ? sO * inv : openField[centre] } : {}),
      height,
      land: L,
      kind: kinds[locate(u)],
      cell: locate(u),
      forest: ws ? sF * inv : forest[centre],
      mountain: mountainField,
      moisture: ws ? sW * inv : moisture[centre],
      cold: ws ? sC * inv : cold[centre],
      heat: ws ? sH * inv : heat[centre],
    };
  }
  /** Surface normal from a central difference, in world (unit sphere) axes. */
  function surfaceNormal(v: V, worldRadius: number, step = 0.06): V {
    const u = normal(v);
    const ref: V = Math.abs(u[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e = normal(crossV(ref, u)),
      nth = crossV(u, e);
    const a = step / worldRadius;
    const at = (du: number, dv: number) => {
      const p = normal([
        u[0] + e[0] * du + nth[0] * dv,
        u[1] + e[1] * du + nth[1] * dv,
        u[2] + e[2] * du + nth[2] * dv,
      ]);
      const r = worldRadius + sample(p).height;
      return [p[0] * r, p[1] * r, p[2] * r] as V;
    };
    const px = at(a, 0),
      mx = at(-a, 0),
      py = at(0, a),
      my = at(0, -a);
    const dx: V = [px[0] - mx[0], px[1] - mx[1], px[2] - mx[2]];
    const dy: V = [py[0] - my[0], py[1] - my[1], py[2] - my[2]];
    const nrm = normal(crossV(dx, dy));
    return dot(nrm, u) < 0 ? [-nrm[0], -nrm[1], -nrm[2]] : nrm;
  }
  return {
    seed,
    geography: geo,
    rule,
    radius: v2 ? worldRadius : undefined,
    sample,
    surfaceNormal,
    kinds,
    centres,
    cells: count,
  };
}
const crossV = (a: V, b: V): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Slope in degrees between the surface normal and the local vertical. */
export function slopeDegrees(r: Relief, v: V, worldRadius: number) {
  const n = r.surfaceNormal(v, worldRadius);
  return (Math.acos(Math.min(1, dot(n, normal(v)))) * 180) / Math.PI;
}

export { cell, decode, half };
