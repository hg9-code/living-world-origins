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
import { dot, faces, normal, type V } from '../planet/geometry';
import { cell, decode, half, locate, point, size, terrain, type Kind } from './terrain';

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
const mountainous = new Set<Kind>(['cliff', 'ridge', 'pass', 'scree']);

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
};

// ---------------------------------------------------------------- noise ----
function permutation(seed: number) {
  const p = new Uint8Array(512);
  const base = Array.from({ length: 256 }, (_, i) => i);
  let s = (seed >>> 0) ^ 0x9e3779b9;
  const random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  for (let i = 0; i < 512; i++) p[i] = base[i & 255];
  return p;
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function grad(h: number, x: number, y: number, z: number) {
  const u = h < 8 ? x : y,
    v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}
export function gradientNoise(seed: number) {
  const p = permutation(seed);
  return function noise(x: number, y: number, z: number) {
    const X = Math.floor(x),
      Y = Math.floor(y),
      Z = Math.floor(z);
    x -= X;
    y -= Y;
    z -= Z;
    const xi = X & 255,
      yi = Y & 255,
      zi = Z & 255;
    const u = fade(x),
      v = fade(y),
      w = fade(z);
    const A = p[xi] + yi,
      AA = p[A] + zi,
      AB = p[A + 1] + zi,
      B = p[xi + 1] + yi,
      BA = p[B] + zi,
      BB = p[B + 1] + zi;
    const lerp = (t: number, a: number, b: number) => a + t * (b - a);
    return lerp(
      w,
      lerp(
        v,
        lerp(u, grad(p[AA] & 15, x, y, z), grad(p[BA] & 15, x - 1, y, z)),
        lerp(
          u,
          grad(p[AB] & 15, x, y - 1, z),
          grad(p[BB] & 15, x - 1, y - 1, z),
        ),
      ),
      lerp(
        v,
        lerp(
          u,
          grad(p[AA + 1] & 15, x, y, z - 1),
          grad(p[BA + 1] & 15, x - 1, y, z - 1),
        ),
        lerp(
          u,
          grad(p[AB + 1] & 15, x, y - 1, z - 1),
          grad(p[BB + 1] & 15, x - 1, y - 1, z - 1),
        ),
      ),
    );
  };
}

// --------------------------------------------------------------- relief ----
export type Relief = ReturnType<typeof buildRelief>;
const cache = new Map<number, Relief>();
/** Shared deterministic relief for a world seed. */
export function relief(seed: number): Relief {
  let r = cache.get(seed);
  if (!r) {
    r = buildRelief(seed);
    cache.set(seed, r);
  }
  return r;
}

function buildRelief(seed: number) {
  const centres = new Float64Array(count * 3);
  const kinds: Kind[] = [];
  for (let n = 0; n < count; n++) {
    const c = point(n);
    centres.set(c, n * 3);
    kinds.push(terrain(n, 0));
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
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]])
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
  for (let n = 0; n < count; n++) {
    const k = kinds[n];
    const water = waterBed[k];
    sign[n] = water === undefined ? 1 : -1;
    land[n] = landHeight[k] ?? 0.3;
    bed[n] = water ?? 0;
    mountainRaw[n] = mountainous.has(k) ? 1 : 0;
    forestRaw[n] = k === 'forest' ? 1 : 0;
    waterRaw[n] = water === undefined ? 0 : 1;
    coldRaw[n] = k === 'ice' ? 1 : k === 'cold' ? 0.8 : 0;
    heatRaw[n] = k === 'heat' ? 1 : 0;
    oceanRaw[n] = k === 'ocean' ? 1 : 0;
  }
  // Continental shelf: the ocean fixture stores -10 m for every ocean cell.
  // Depth grows with distance from the coast instead of dropping 10 m at the
  // shoreline. Ocean traversal is decided by the cell class, not by depth.
  const open = blur(oceanRaw, 3);
  for (let n = 0; n < count; n++)
    if (kinds[n] === 'ocean')
      bed[n] = -(1.4 + 8.6 * Math.min(1, Math.max(0, (open[n] - 0.45) / 0.55)) ** 2);
  const mountain = blur(mountainRaw, 2),
    crag = blur(mountainRaw, 1),
    forest = blur(forestRaw, 1),
    moisture = blur(waterRaw, 3),
    cold = blur(coldRaw, 1),
    heat = blur(heatRaw, 1);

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
    for (let i = 0; i < 4; i++) {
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
      sH = 0;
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
      }
    }
    const fallback = sign[centre] > 0;
    const inv = ws ? 1 / ws : 0;
    const mountainField = ws ? sM * inv : mountain[centre];
    // Fine coastline roughness; never enough to flip a cell centre.
    let L = (ws ? sL * inv : fallback ? 1 : -1) + 0.16 * fbm(n2, x / 1.4, y / 1.4, z / 1.4, 2);
    L = Math.max(-1, Math.min(1, L));
    const hills =
      0.34 * (fbm(n1, x / 6.5, y / 6.5, z / 6.5, 4) + 0.45) +
      0.1 * fbm(n3, x / 1.6, y / 1.6, z / 1.6, 2);
    const rock = ridged(x / 2.6, y / 2.6, z / 2.6);
    const landBase = wLand ? sLand / wLand : land[centre];
    const landH = Math.max(
      0.14,
      landBase +
        hills * (1 - 0.6 * mountainField) +
        0.55 * mountainField +
        (ws ? sR * inv : crag[centre]) * 1.2 * rock,
    );
    const bedH = wBed ? sBed / wBed : bed[centre];
    let height: number;
    if (L >= 0) {
      const s = smooth(0, 0.55 + 0.3 * mountainField, L);
      height = landH * s + (1 - s) * L * (0.75 + 2.5 * mountainField);
    } else {
      // Bank profile: shallow shelf near the shoreline, authoritative bed inside.
      const s = smooth(0, 0.45, -L);
      height = bedH * s + (1 - s) * L * 0.6;
    }
    return {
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
  return { seed, sample, surfaceNormal, kinds, centres, cells: count };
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
