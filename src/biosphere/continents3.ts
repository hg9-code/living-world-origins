// Three-continent planetary geography `continents-3` (Phase 12A.1R.2-OPT.4R).
//
// Headless and deterministic (seed → identical world in every process):
// no DOM, WebGL or Three.js. The same 33×33 cells per cube face as the
// other procedural geographies, but the land is built from exactly three
// continental plates instead of free fBm:
//
// * three plate centres on a randomly rotated tetrahedron (109.5° apart),
//   each with its own elongation axis, so continents span several cube
//   faces and their outlines owe nothing to face edges;
// * a continuous land field f(v) = min(s₁ + coast noise, s₁ − s₂ − strait),
//   where s₁ ≥ s₂ are the two highest plate scores at the domain-warped
//   point. The second term is negative on the whole bisector between two
//   plates, so continents are always separated by an ocean strait (no land
//   bridge can exist in the continuous field, at any sampling resolution);
// * plate offsets calibrated so the land of each plate matches its target
//   share (A 40 %, B 35 %, C 25 % of land) and the ocean covers 60 % of the
//   sphere, measured with true cell areas (cube cells are not equal-area);
// * a ruggedness field from per-continent profiles (ranges, hills,
//   highlands); its area-weighted median over land splits the land into
//   mountains/hills and plains, so each takes 20 % of the planet while the
//   share differs per continent;
// * rivers by priority-flood drainage per continent, with headwaters,
//   tributary junctions, main rivers, floodplains, mouths, estuaries,
//   rapids and waterfalls classified from the drop along each reach, and
//   lakes as enclosed water bodies; forests from a per-continent rainfall.
//
// Every parameter lives in `continents3Config`. The geography id fixes the
// configuration: changing it needs a new id (continents-4, …).
import { dot, faces, normal, region, type Face, type V } from "../planet/geometry";
import {
  chooseSite,
  drainage,
  flooded,
  hash,
  riverChannels,
  type Geography,
} from "./geography";
import { gradientNoise } from "./relief-noise";
import { adjacent, decode, locate, point, size, type Kind } from "./terrain";

export const continentIds = ["CONTINENT_A", "CONTINENT_B", "CONTINENT_C"] as const;
export type ContinentId = (typeof continentIds)[number];

/** Per-continent design profile (configurable; see `continents3Config`). */
export type ContinentProfile = {
  id: ContinentId;
  /** Target share of all land (the three shares sum to 1). */
  landShare: number;
  /** Plate elongation (aspect of the continental outline). */
  elongation: number;
  /** Ridged mountain belts: frequency (lower = broader ranges), amplitude. */
  ridgeFrequency: number;
  ridgeAmplitude: number;
  /** Rolling hills amplitude. */
  hillAmplitude: number;
  /** Interior plateau (rugged highlands). */
  highland: number;
  /** Mean rainfall index 0–1 (forests above `forestRain`). */
  rainfall: number;
  /** Flow (upstream cells) at which a channel becomes a river. */
  riverFlow: number;
};

export const continents3Config = Object.freeze({
  /** Area share of the sphere covered by water at sea level. */
  ocean: 0.6,
  /** Share of land classed as mountains/hills (the rest is plains). */
  mountainShareOfLand: 0.5,
  /** Minimum plate-score margin (radians) kept as ocean between plates. */
  strait: 0.2,
  /** Coastline noise amplitude (radians of plate score). */
  coastNoise: 0.8,
  /** Rainfall index above which open land becomes forest. */
  forestRain: 0.62,
  /** Drop (base metres, R-independent) per reach for rapids / waterfalls. */
  rapidsDrop: 0.35,
  waterfallDrop: 0.9,
  /** Main rivers carry this multiple of their continent's river flow. */
  mainRiver: 3,
  /** Estuaries: river mouths with this multiple of the river flow. */
  estuary: 4,
  profiles: Object.freeze([
    // Broad ranges, large river systems, waterfalls, extensive forests,
    // wide valleys.
    Object.freeze({
      id: "CONTINENT_A",
      landShare: 0.4,
      elongation: 1.5,
      ridgeFrequency: 1.9,
      ridgeAmplitude: 1.0,
      hillAmplitude: 0.3,
      highland: 0.05,
      rainfall: 0.6,
      riverFlow: 9,
    }),
    // Rolling hills, grasslands, coastal plains, several river basins.
    Object.freeze({
      id: "CONTINENT_B",
      landShare: 0.35,
      elongation: 1.3,
      ridgeFrequency: 2.6,
      ridgeAmplitude: 0.35,
      hillAmplitude: 0.75,
      highland: 0,
      rainfall: 0.46,
      riverFlow: 10,
    }),
    // Rugged highlands, waterfalls and rapids, dense forests, smaller
    // rivers, isolated valleys.
    Object.freeze({
      id: "CONTINENT_C",
      landShare: 0.25,
      elongation: 1.2,
      ridgeFrequency: 3.4,
      ridgeAmplitude: 1.1,
      hillAmplitude: 0.4,
      highland: 0.4,
      rainfall: 0.74,
      riverFlow: 14,
    }),
  ] as ContinentProfile[]),
});
export type Continents3Config = typeof continents3Config;

/**
 * Highland landforms of `continents-4` (OPT.4R highlands), per continent.
 * Base metres are R-independent (relief rules scale them). Every landform
 * lives inside the mountains/hills class: plateaus, mesas, highland valleys,
 * alpine meadows and mountain lakes never change a cell's terrain class, so
 * the 60 / 20 / 20 split and the continent layout equal continents-3.
 */
export type HighlandProfile = {
  id: ContinentId;
  /** Plateau field threshold (higher = fewer plateaus) and rise (base m). */
  plateauThreshold: number;
  plateauLift: number;
  /** Plateau surface: forested, grassland or rocky (alpine above the treeline). */
  plateauStyle: "forest" | "grassland" | "rocky";
  /** Mesas / table mountains: count, radius (cells) and rise (base m). */
  mesas: number;
  mesaRadius: [number, number];
  mesaLift: [number, number];
  /** Highland valley network: depth (base m) and line width (field units). */
  valleyDepth: number;
  valleyWidth: number;
  /** Mountain lakes carved in highland valleys. */
  lakes: number;
  /** Alpine meadows above this base height (Infinity: none). */
  meadowHeight: number;
  /** No forest above this base height. */
  treeline: number;
  /**
   * continents-5 (M1): plateau field offset widening the plateau mask
   * (broader tables) and ramp field offset opening more gentle access
   * routes. Absent: 0 (continents-4 values).
   */
  plateauSpread?: number;
  rampBias?: number;
};
export const continents4Config = Object.freeze({
  /** Water surface of a river this far below its cell (base m). */
  bank: 0.22,
  /**
   * Depression depth (base m) that holds a lake: highland basins from this
   * depth, lowland basins (plains) from `basinDepth`.
   */
  lakeDepth: 0.3,
  basinDepth: 0.6,
  profiles: Object.freeze([
    // Broad ranges with forested plateaus, wide highland valleys.
    Object.freeze({
      id: "CONTINENT_A",
      plateauThreshold: 0.1,
      plateauLift: 1.45,
      plateauStyle: "forest",
      mesas: 0,
      mesaRadius: [0.6, 1.2],
      mesaLift: [1.0, 1.6],
      valleyDepth: 0.9,
      valleyWidth: 0.075,
      lakes: 2,
      meadowHeight: 2.7,
      treeline: 2.95,
    }),
    // Rolling hills with grassland plateaus, isolated mesas and table
    // mountains.
    Object.freeze({
      id: "CONTINENT_B",
      plateauThreshold: 0.02,
      plateauLift: 1.15,
      plateauStyle: "grassland",
      mesas: 9,
      mesaRadius: [0.45, 1.3],
      mesaLift: [1.1, 2.1],
      valleyDepth: 0.45,
      valleyWidth: 0.06,
      lakes: 1,
      meadowHeight: Infinity,
      treeline: 3.6,
    }),
    // Rugged highlands: rocky plateaus, alpine meadows, steep valleys,
    // mountain lakes, short steep rivers.
    Object.freeze({
      id: "CONTINENT_C",
      plateauThreshold: 0.06,
      plateauLift: 1.35,
      plateauStyle: "rocky",
      mesas: 3,
      mesaRadius: [0.8, 1.6],
      mesaLift: [1.0, 1.5],
      valleyDepth: 1.25,
      valleyWidth: 0.07,
      lakes: 4,
      meadowHeight: 2.9,
      treeline: 3.1,
    }),
  ] as HighlandProfile[]),
});
/**
 * continents-5 (Phase 12A.1R.2-OPT.4R.4-M1): continents-4 with broader
 * CONTINENT_B grassland plateaus, more and wider mesas / table mountains
 * and more gentle ramps onto them. Terrain classes, the continent layout
 * and the 60 / 20 / 20 split are unchanged (landforms never change a
 * cell's class); plateaus remain inside the hills, outside the ranges.
 * CONTINENT_A and CONTINENT_C profiles are those of continents-4.
 */
export const continents5Config = Object.freeze({
  ...continents4Config,
  id: "continents-5" as const,
  profiles: Object.freeze([
    continents4Config.profiles[0],
    Object.freeze({
      ...continents4Config.profiles[1],
      plateauThreshold: -0.14,
      plateauSpread: 0.05,
      rampBias: 0.1,
      plateauLift: 1.2,
      mesas: 12,
      mesaRadius: [0.6, 1.5],
    }),
    continents4Config.profiles[2],
  ] as HighlandProfile[]),
});
export type Continents4Config = typeof continents4Config & { id?: "continents-5" };

/** Landform per cell (continents-4). Plains and hills are the base classes. */
export const LANDFORM = Object.freeze({
  water: 0,
  plain: 1,
  hills: 2,
  range: 3,
  plateau: 4,
  mesa: 5,
  valley: 6,
  meadow: 7,
  lake: 8,
});
export const landformNames = ["water", "plain", "hills", "range", "plateau", "mesa", "valley", "meadow", "lake"] as const;
export type LandformName = (typeof landformNames)[number];

/** Hydrology flags per cell (bit set). */
export const HYDRO = Object.freeze({
  river: 1,
  main: 2,
  headwater: 4,
  junction: 8,
  mouth: 16,
  estuary: 32,
  rapids: 64,
  waterfall: 128,
  floodplain: 256,
  lake: 512,
  /** continents-4: a lake above sea level in a highland basin. */
  tarn: 1024,
  /** continents-4: a headwater on a plateau, mesa or alpine meadow. */
  spring: 2048,
  /** continents-4: a river reach inside the mountains/hills class. */
  stream: 4096,
});
/** Terrain class per cell: 0 ocean or lake, 1 plains, 2 mountains/hills. */
export const OCEAN = 0,
  PLAINS = 1,
  MOUNTAINS = 2;

export type ContinentStats = {
  id: ContinentId;
  centre: V;
  /** Sphere area share of all its land, of its largest landmass. */
  area: number;
  major: number;
  /** Share of planet land (target `landShare`). */
  landShare: number;
  faces: Face[];
  mountains: number;
  plains: number;
  forest: number;
  grassland: number;
  islands: number;
  rivers: {
    basins: number;
    cells: number;
    main: number;
    headwaters: number;
    junctions: number;
    mouths: number;
    estuaries: number;
    rapids: number;
    waterfalls: number;
    floodplain: number;
    lakes: number;
  };
  /** continents-4 only: highland landforms and highland hydrology. */
  highlands?: HighlandStats;
};
export type HighlandStats = {
  /** Area shares of the continent's land. */
  plateau: number;
  mesa: number;
  valley: number;
  meadow: number;
  /** Connected plateaus, mesas, valley systems; mountain lakes; springs; stream reaches. */
  plateaus: number;
  mesas: number;
  valleys: number;
  tarns: number;
  springs: number;
  streams: number;
  /** Plateau surfaces by style (cells). */
  plateauStyles: Record<"forest" | "grassland" | "rocky" | "alpine", number>;
};

export type Atlas = {
  /** atlas-1: continents-3; atlas-2: continents-4 (adds landforms and water levels). */
  version: "atlas-1" | "atlas-2";
  config: Continents3Config;
  /** Generation attempt that produced a valid layout (0 normally). */
  attempt: number;
  valid: boolean;
  /** Per-cell data (index = cell). */
  area: Float64Array;
  continent: Int8Array;
  landmass: Int32Array;
  major: Uint8Array;
  terrain: Uint8Array;
  rain: Float32Array;
  hydro: Uint16Array;
  down: Int32Array;
  flow: Float64Array;
  /** Base (R-independent) elevation at cell centres, metres. */
  height: Float64Array;
  /** continents-4: landform per cell (`LANDFORM`). */
  landform?: Uint8Array;
  /**
   * continents-4: water surface (base m) of river and lake cells, NaN
   * elsewhere; never rises downstream.
   */
  level?: Float64Array;
  /** Planet shares by area. */
  ocean: number;
  lakes: number;
  mountains: number;
  plains: number;
  continents: ContinentStats[];
  /** Continuous queries at any unit direction. */
  continentAt(v: V): ContinentId | null;
  /** Plate weights (sum 1) at a direction: smooth continental membership. */
  plates(v: V): number[];
};

const count = faces.length * size * size;

/** True solid-angle share of each cell (gnomonic cube cells), sum 1. */
export const cellAreas = (() => {
  const a = new Float64Array(count);
  let sum = 0;
  for (let n = 0; n < count; n++) {
    const { x, y } = decode(n);
    const u = x / (size / 2),
      w = y / (size / 2);
    a[n] = 1 / (1 + u * u + w * w) ** 1.5;
    sum += a[n];
  }
  for (let n = 0; n < count; n++) a[n] /= sum;
  return a;
})();

/** Weighted quantile: value at cumulative weight share `q` (ascending). */
function quantile(values: number[], weights: number[], q: number) {
  const idx = values.map((_, i) => i).sort((i, j) => values[i] - values[j] || i - j);
  const total = weights.reduce((s, w) => s + w, 0);
  let acc = 0;
  for (const i of idx) {
    acc += weights[i];
    if (acc >= q * total) return values[i];
  }
  return values[idx[idx.length - 1]];
}

const cross = (a: V, b: V): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const smooth01 = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Uniform random rotation (unit quaternion) from three hash values. */
function rotation(a: number, b: number, c: number) {
  const s1 = Math.sqrt(1 - a),
    s2 = Math.sqrt(a);
  const q = [
    s1 * Math.sin(2 * Math.PI * b),
    s1 * Math.cos(2 * Math.PI * b),
    s2 * Math.sin(2 * Math.PI * c),
    s2 * Math.cos(2 * Math.PI * c),
  ];
  const [x, y, z, w] = q;
  return (v: V): V => {
    // v' = q v q*
    const ix = w * v[0] + y * v[2] - z * v[1],
      iy = w * v[1] + z * v[0] - x * v[2],
      iz = w * v[2] + x * v[1] - y * v[0],
      iw = -x * v[0] - y * v[1] - z * v[2];
    return normal([
      ix * w + iw * -x + iy * -z - iz * -y,
      iy * w + iw * -y + iz * -x - ix * -z,
      iz * w + iw * -z + ix * -y - iy * -x,
    ]);
  };
}

type Plate = { centre: V; e: V; g: V; aspect: number };

export function continents3(
  seed: number,
  config: Continents3Config = continents3Config,
  /** continents-4: highland landforms and water levels (absent: continents-3). */
  highlands?: Continents4Config,
): Geography & { atlas: Atlas } {
  const P = config.profiles;
  const n1 = gradientNoise(seed * 11 + 1),
    n2 = gradientNoise(seed * 11 + 2),
    n3 = gradientNoise(seed * 11 + 3),
    n4 = gradientNoise(seed * 11 + 4),
    n5 = gradientNoise(seed * 11 + 5),
    n6 = gradientNoise(seed * 11 + 6),
    n7 = gradientNoise(seed * 11 + 7);
  const fbm = (f: ReturnType<typeof gradientNoise>, v: V, scale: number, octaves: number) => {
    let s = 0,
      a = 0.5,
      q = scale;
    for (let i = 0; i < octaves; i++) {
      s += a * f(v[0] * q + 11.3, v[1] * q - 7.1, v[2] * q + 3.7);
      q *= 2.05;
      a *= 0.5;
    }
    return s;
  };
  const warp = (v: V) =>
    normal([
      v[0] + 0.3 * fbm(n2, v, 1.3, 3),
      v[1] + 0.3 * fbm(n3, v, 1.3, 3),
      v[2] + 0.3 * fbm(n4, v, 1.3, 3),
    ]);
  const coastNoise = (w: V) => config.coastNoise * fbm(n1, w, 2.1, 6);
  const centres: V[] = [];
  for (let n = 0; n < count; n++) centres.push(point(n));
  const area = cellAreas;
  const warped = centres.map((c) => warp(c));
  const noise = warped.map((w) => coastNoise(w));

  function platesFor(attempt: number): Plate[] {
    const rot = rotation(hash(seed, attempt, 1), hash(seed, attempt, 2), hash(seed, attempt, 3));
    const tetra: V[] = [
      [1, 1, 1],
      [1, -1, -1],
      [-1, 1, -1],
      [-1, -1, 1],
    ].map((t) => rot(normal(t as V)));
    const drop = Math.floor(hash(seed, attempt, 4) * 4);
    const chosen = tetra.filter((_, i) => i !== drop);
    return chosen.map((centre, i) => {
      // Elongation axis: a random tangent direction at the centre.
      const r: V = normal([
        hash(seed, attempt, 10 + i) - 0.5,
        hash(seed, attempt, 20 + i) - 0.5,
        hash(seed, attempt, 30 + i) - 0.5,
      ]);
      let e = cross(centre, r);
      if (Math.hypot(...e) < 1e-6) e = cross(centre, [0, 1, 0]);
      e = normal(e);
      return { centre, e, g: cross(centre, e), aspect: P[i].elongation };
    });
  }
  /** Elliptical angular distance from a plate centre. */
  const distance = (p: Plate, w: V) => {
    const z = dot(w, p.centre),
      x = dot(w, p.e),
      y = dot(w, p.g);
    const theta = Math.acos(Math.max(-1, Math.min(1, z)));
    const r = Math.hypot(x, y);
    if (r < 1e-12) return theta;
    return theta * Math.sqrt((x / r / p.aspect) ** 2 + ((y / r) * p.aspect) ** 2);
  };

  type Layout = {
    attempt: number;
    plates: Plate[];
    offset: number[];
    islands: [V, number][];
    valid: boolean;
    score: number;
  };
  /** Land field from plate scores (before islands). */
  const fieldOf = (s: number[], coast: number) => {
    let a = 0;
    for (let i = 1; i < s.length; i++) if (s[i] > s[a]) a = i;
    let b = a === 0 ? 1 : 0;
    for (let i = 0; i < s.length; i++) if (i !== a && s[i] > s[b]) b = i;
    return {
      owner: a,
      f: Math.min(s[a] + coast, s[a] - s[b] - config.strait),
      margin: s[a] - s[b],
    };
  };

  function layout(attempt: number): Layout {
    const plates = platesFor(attempt);
    const dist = plates.map((p) => warped.map((w) => distance(p, w)));
    const target = P.map((p) => p.landShare * (1 - config.ocean));
    const offset = target.map((t) => Math.acos(1 - 2 * t));
    const s = [0, 0, 0];
    const measure = () => {
      const land = [0, 0, 0];
      const owner = new Int8Array(count).fill(-1);
      for (let n = 0; n < count; n++) {
        for (let i = 0; i < 3; i++) s[i] = offset[i] - dist[i][n];
        const r = fieldOf(s, noise[n]);
        if (r.f > 0) {
          land[r.owner] += area[n];
          owner[n] = r.owner;
        }
      }
      return { land, owner };
    };
    for (let k = 0; k < 80; k++) {
      const { land } = measure();
      let worst = 0;
      for (let i = 0; i < 3; i++) {
        const err = target[i] - land[i];
        worst = Math.max(worst, Math.abs(err));
        const slope = Math.max(0.12, Math.sin(Math.max(0.2, offset[i])) / 2);
        offset[i] += Math.max(-0.08, Math.min(0.08, (0.8 * err) / slope));
      }
      if (worst < 0.0008) break;
    }
    const { land, owner } = measure();
    // Validity: one dominant landmass per plate, no land of two plates
    // within two cells, shares near their targets.
    const comp = components(owner);
    let valid = true,
      score = 0;
    const totalLand = land[0] + land[1] + land[2];
    for (let i = 0; i < 3; i++) {
      const parts = comp.sizes.filter((c) => c.owner === i).sort((a, b) => b.area - a.area);
      const major = parts[0]?.area ?? 0;
      if (major < 0.85 * land[i]) valid = false;
      if (parts.slice(1).some((c) => c.area > 0.02 * totalLand)) valid = false;
      if (Math.abs(land[i] / totalLand - P[i].landShare) > 0.02) valid = false;
      score += major / Math.max(1e-9, land[i]);
    }
    if (!separated(owner)) valid = false;
    return { attempt, plates, offset, islands: [], valid, score };
  }

  // Deterministic search: the first valid layout among eight rotations.
  let chosen: Layout | undefined,
    best: Layout | undefined;
  for (let attempt = 0; attempt < 8 && !chosen; attempt++) {
    const l = layout(attempt);
    if (l.valid) chosen = l;
    else if (!best || l.score > best.score) best = l;
  }
  const L = chosen ?? best!;
  const plates = L.plates,
    offset = L.offset;

  const scores = (w: V) => plates.map((p, i) => offset[i] - distance(p, w));
  /** Continuous land field at a direction (> 0 land), with its parts. */
  function evalAt(v: V, w = warp(v)) {
    const s = scores(w);
    const r = fieldOf(s, coastNoise(w));
    let f = r.f;
    for (const [h, amp] of L.islands) {
      const d = Math.acos(Math.min(1, dot(v, h)));
      f += amp * Math.exp(-((d / 0.09) ** 2));
    }
    // Smooth plate weights (sharp, continuous) for profile blending.
    const top = Math.max(...s);
    const ew = s.map((x) => Math.exp(30 * (x - top)));
    const sum = ew[0] + ew[1] + ew[2];
    return { f, owner: r.owner, weights: ew.map((x) => x / sum), w };
  }
  const blend = (weights: number[], key: keyof ContinentProfile) =>
    weights.reduce((acc, x, i) => acc + x * (P[i][key] as number), 0);
  /** Ruggedness: ranges, hills and highlands, zero at the coast. */
  function rugged(f: number, weights: number[], w: V) {
    const inland = clamp01(f / 0.12);
    if (!inland) return 0;
    const r = 1 - Math.abs(fbm(n6, w, blend(weights, "ridgeFrequency"), 3) * 2);
    const hill = clamp01(0.5 + fbm(n5, w, 3, 3));
    return (
      inland *
      (blend(weights, "ridgeAmplitude") * r * r +
        blend(weights, "hillAmplitude") * hill +
        blend(weights, "highland") * clamp01(f / 0.3))
    );
  }

  // Fallback islands: a face with under 5 % land gets one small island at
  // its cell farthest from any land inside one plate's domain, so every
  // region has a land site (never a continent: it is a separate landmass).
  {
    const land: boolean[] = [];
    const margin: number[] = [];
    for (let n = 0; n < count; n++) {
      const s = scores(warped[n]);
      const r = fieldOf(s, noise[n]);
      land.push(r.f > 0);
      margin.push(r.margin);
    }
    const landCells = centres.filter((_, n) => land[n]);
    const perFace = size * size;
    for (let fi = 0; fi < faces.length; fi++) {
      let k = 0;
      for (let n = fi * perFace; n < (fi + 1) * perFace; n++) if (land[n]) k++;
      if (k >= perFace * 0.05) continue;
      let pick = -1,
        far = -1;
      for (let n = fi * perFace; n < (fi + 1) * perFace; n++) {
        if (margin[n] < config.strait * 2) continue;
        let near = Infinity;
        for (const c of landCells) near = Math.min(near, Math.acos(Math.min(1, dot(c, centres[n]))));
        if (near > far + 1e-12) {
          far = near;
          pick = n;
        }
      }
      if (pick < 0) pick = fi * perFace + Math.floor(perFace / 2);
      const s = scores(warped[pick]);
      const f = fieldOf(s, noise[pick]).f;
      L.islands.push([centres[pick], -f + 0.1]);
    }
  }

  // ------------------------------------------------------------ cells ----
  const field = new Float64Array(count),
    rough = new Float64Array(count),
    owner = new Int8Array(count).fill(-1),
    weightsAt: number[][] = [];
  for (let n = 0; n < count; n++) {
    const e = evalAt(centres[n], warped[n]);
    field[n] = e.f;
    weightsAt.push(e.weights);
    if (e.f > 0) {
      owner[n] = e.owner;
      rough[n] = rugged(e.f, e.weights, e.w);
    }
  }
  const landIdx: number[] = [];
  for (let n = 0; n < count; n++) if (owner[n] >= 0) landIdx.push(n);
  const landRough = landIdx.map((n) => rough[n]),
    landArea = landIdx.map((n) => area[n]);
  // Mountains/hills: the rugged half of the land, by area.
  const tau = quantile(landRough, landArea, 1 - config.mountainShareOfLand);
  const mIdx = landIdx.filter((n) => rough[n] > tau);
  const mRough = mIdx.map((n) => rough[n]),
    mArea = mIdx.map((n) => area[n]);
  const tauScree = quantile(mRough, mArea, 0.63),
    tauRidge = quantile(mRough, mArea, 0.75),
    tauCliff = quantile(mRough, mArea, 0.9);

  const passAt = (v: V) => fbm(n7, v, 5.5, 2);

  // ------------------------------------------- highlands (continents-4) ----
  // Continuous landform fields evaluated at any direction; cell landforms
  // are the same fields at cell centres. None of them reads or changes the
  // terrain class (ruggedness `rough` and its median `tau`).
  const H = highlands;
  const HP = H?.profiles;
  const n8 = gradientNoise(seed * 11 + 8),
    n9 = gradientNoise(seed * 11 + 9),
    n10 = gradientNoise(seed * 11 + 10),
    n11 = gradientNoise(seed * 11 + 11),
    n12 = gradientNoise(seed * 11 + 12);
  const hblend = (weights: number[], key: keyof HighlandProfile) =>
    weights.reduce((acc, x, i) => acc + x * ((HP![i][key] as number | undefined) ?? 0), 0);
  /** 0 on plains, 1 inside the mountains/hills class (narrow transition). */
  const hillZone = (r: number) => smooth01((r - tau) / (0.3 * tau));
  /** 1 on the rugged ranges (ridges and cliffs). */
  const rangeZone = (r: number) => smooth01((r - tauRidge) / Math.max(1e-6, tauCliff - tauRidge));
  /**
   * Plateau mask: a noise field above a per-continent threshold, inside the
   * hills but outside the rugged ranges. The final smoothstep is narrow
   * (steep scarps) except where a ramp field opens a gentle access route.
   */
  function plateauAt(u: V, weights: number[], r: number) {
    const zone = hillZone(r) * (1 - rangeZone(r));
    if (zone <= 0) return 0;
    const pf = fbm(n8, u, 2.4, 4) + 0.06 * fbm(n9, u, 13, 2) - hblend(weights, "plateauThreshold");
    const spread = HP!.some((x) => x.plateauSpread) ? hblend(weights, "plateauSpread") : 0;
    const raw = smooth01((pf + spread) / 0.08) * zone;
    const bias = HP!.some((x) => x.rampBias) ? hblend(weights, "rampBias") : 0;
    const ramp = clamp01((-0.16 + bias - fbm(n10, u, 6.5, 2)) / 0.12);
    const lo = 0.42 - 0.32 * ramp,
      hi = 0.58 + 0.32 * ramp;
    return smooth01((raw - lo) / (hi - lo));
  }
  type MesaSite = { v: V; rho: number; cos: number; top: number };
  type LakeSite = { v: V; rho: number; cos: number; depth: number };
  const mesaSites: MesaSite[] = [],
    lakeSites: LakeSite[] = [];

  function elevation(v: V) {
    const u = normal(v);
    const e = evalAt(u);
    const c = e.f;
    const r = c > 0 ? rugged(c, e.weights, e.w) : 0;
    const hills = smooth01((r - 0.5 * tau) / Math.max(1e-6, tauScree - 0.5 * tau));
    const m = smooth01((r - tauScree) / Math.max(1e-6, tauCliff - tauScree));
    const pass = clamp01((-0.1 - passAt(u)) / 0.1);
    const lat = Math.max(0, Math.abs(u[1]) - 0.8);
    const height =
      0.3 +
      Math.min(1.2, Math.max(0, c * 4)) +
      0.9 * hills +
      m * (2.4 - 1.6 * pass) +
      1.1 * blend(e.weights, "highland") * clamp01(c / 0.3) +
      0.4 * lat;
    if (!H) return { height, mountain: m * (1 - 0.5 * pass), coast: c, rugged: r, plateau: 0, mesa: 0, valley: 0 };
    let h = height,
      mount = m * (1 - 0.5 * pass);
    // Plateau: an elevated surface with gentle summit variation.
    const pl = c > 0 ? plateauAt(u, e.weights, r) : 0;
    if (pl > 0) {
      const top =
        0.3 +
        Math.min(1.2, Math.max(0, c * 4)) +
        hblend(e.weights, "plateauLift") +
        0.12 * fbm(n11, u, 9, 2) +
        0.4 * lat;
      h += (top - h) * pl;
      mount = mount * (1 - pl) + 0.06 * pl;
    }
    // Mesas and table mountains: flat tops, steep eroded sides.
    let mesa = 0;
    for (const s of mesaSites) {
      const cosd = dot(u, s.v);
      if (cosd < s.cos) continue;
      const d = (Math.acos(Math.min(1, cosd)) / s.rho) * (1 + 0.22 * fbm(n12, u, 31, 2));
      const mm = smooth01((1 - d) / 0.14);
      if (mm <= 0) continue;
      h += (s.top + 0.05 * fbm(n9, u, 40, 2) - h) * mm;
      mount = mount * (1 - mm) + 0.05 * mm;
      mesa = Math.max(mesa, mm);
    }
    // Highland valleys: the zero lines of a noise field inside the hills
    // form a connected network of lowered, smoother floors.
    const vf = Math.abs(fbm(n10, u, 1.8, 3));
    const val = smooth01(1 - vf / hblend(e.weights, "valleyWidth")) * hillZone(r) * (1 - pl) * (1 - mesa);
    if (val > 0) {
      h -= hblend(e.weights, "valleyDepth") * val * clamp01((h - 0.6) / 1.5);
      mount *= 1 - 0.85 * val;
    }
    // Mountain lake basins (filled by the drainage below).
    for (const l of lakeSites) {
      const cosd = dot(u, l.v);
      if (cosd < l.cos) continue;
      const d = (Math.acos(Math.min(1, cosd)) / l.rho) * (1 + 0.2 * fbm(n12, u, 23, 2));
      if (d < 1) h -= l.depth * smooth01((1 - d) / 0.6);
    }
    return { height: h, mountain: mount, coast: c, rugged: r, plateau: pl, mesa, valley: val };
  }
  if (H) {
    // Sites from a pre-pass of the continuous fields at cell centres.
    const pre = centres.map((c, n) => (owner[n] >= 0 ? elevation(c) : undefined));
    const cellAngle = Math.PI / 2 / size;
    const order = landIdx.slice().sort((a, b) => hash(seed, a, 71) - hash(seed, b, 71) || a - b);
    const near = (v: V, sites: { v: V }[], cells: number) =>
      sites.some((s) => Math.acos(Math.min(1, dot(v, s.v))) < cells * cellAngle);
    // Plains centres within three cells (a mesa never reaches a plains cell).
    const plainsGap = (n: number) => {
      let best = Infinity;
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++) {
          const m = locate(point(n, dx, dy));
          if (owner[m] >= 0 && rough[m] <= tau)
            best = Math.min(best, Math.acos(Math.min(1, dot(centres[n], centres[m]))));
        }
      return best;
    };
    for (let i = 0; i < 3; i++) {
      const prof = HP![i];
      let placed = 0;
      for (const n of order) {
        if (placed >= prof.mesas) break;
        const e = pre[n]!;
        if (owner[n] !== i || rough[n] <= tau || rough[n] >= tauRidge || e.plateau > 0.2 || field[n] < 0.1) continue;
        if (near(centres[n], mesaSites, 4)) continue;
        const want = cellAngle * (prof.mesaRadius[0] + (prof.mesaRadius[1] - prof.mesaRadius[0]) * hash(seed, n, 72));
        const rho = Math.min(want, 0.9 * plainsGap(n));
        if (rho < 0.4 * cellAngle) continue;
        const top = e.height + prof.mesaLift[0] + (prof.mesaLift[1] - prof.mesaLift[0]) * hash(seed, n, 73);
        mesaSites.push({ v: centres[n], rho, cos: Math.cos(1.4 * rho), top });
        placed++;
      }
    }
    for (let i = 0; i < 3; i++) {
      const prof = HP![i];
      let placed = 0;
      for (const n of order) {
        if (placed >= prof.lakes) break;
        const e = pre[n]!;
        if (owner[n] !== i || rough[n] <= tau || e.valley < 0.55 || e.plateau > 0.2 || e.mesa > 0) continue;
        if (field[n] < 0.12 || Math.abs(centres[n][1]) > 0.8) continue;
        if (near(centres[n], lakeSites, 5) || near(centres[n], mesaSites, 3)) continue;
        const rho = cellAngle * (0.8 + 0.5 * hash(seed, n, 74));
        lakeSites.push({ v: centres[n], rho, cos: Math.cos(1.3 * rho), depth: 0.7 + 0.4 * hash(seed, n, 75) });
        placed++;
      }
    }
  }

  const kinds: Kind[] = new Array(count);
  const terrainClass = new Uint8Array(count);
  const height = new Float64Array(count);
  // continents-4 landform fields at cell centres.
  const plateauC = new Float64Array(count),
    mesaC = new Float64Array(count),
    valleyC = new Float64Array(count);
  for (let n = 0; n < count; n++) {
    const ev = elevation(centres[n]);
    height[n] = ev.height;
    plateauC[n] = ev.plateau;
    mesaC[n] = ev.mesa;
    valleyC[n] = ev.valley;
    if (owner[n] < 0) {
      kinds[n] = "ocean";
      continue;
    }
    const r = rough[n];
    terrainClass[n] = r > tau ? MOUNTAINS : PLAINS;
    kinds[n] = r > tauCliff ? "cliff" : r > tauRidge ? "ridge" : r > tauScree ? "scree" : "grass";
    const lat = Math.abs(centres[n][1]);
    if (lat > 0.86) kinds[n] = lat > 0.93 ? "ice" : "cold";
  }
  for (let n = 0; n < count; n++)
    if ((kinds[n] === "ridge" || kinds[n] === "cliff") && passAt(centres[n]) < -0.16) kinds[n] = "pass";
  // continents-4: landform of each land cell; plateau, mesa and valley
  // surfaces are walkable ground (their scarps are real slopes in the relief).
  const landform = H ? new Uint8Array(count) : undefined;
  if (landform)
    for (let n = 0; n < count; n++) {
      if (owner[n] < 0) continue;
      const cold = kinds[n] === "ice" || kinds[n] === "cold";
      if (terrainClass[n] === PLAINS) landform[n] = LANDFORM.plain;
      else if (!cold && mesaC[n] > 0.5) {
        landform[n] = LANDFORM.mesa;
        kinds[n] = owner[n] === 2 || hash(seed, n, 76) < 0.3 ? "scree" : "grass";
      } else if (!cold && plateauC[n] > 0.5) {
        landform[n] = LANDFORM.plateau;
        kinds[n] = HP![owner[n]].plateauStyle === "rocky" && hash(seed, n, 77) < 0.55 ? "scree" : "grass";
      } else if (!cold && valleyC[n] > 0.5) {
        landform[n] = LANDFORM.valley;
        kinds[n] = "grass";
      } else landform[n] = rough[n] > tauScree ? LANDFORM.range : LANDFORM.hills;
    }

  // ------------------------------------------------------- hydrology ----
  const { down, order } = drainage(kinds, height);
  const flow = new Float64Array(count).fill(1);
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i];
    if (down[n] >= 0) flow[down[n]] += flow[n] * (0.9 + 0.2 * hash(seed, n));
  }
  const hydro = new Uint16Array(count);
  // Lakes: water bodies not connected to the world ocean.
  const water = components(Int8Array.from(kinds, (k) => (k === "ocean" ? 0 : -1)));
  {
    let world = 0;
    for (let c = 1; c < water.sizes.length; c++) if (water.sizes[c].area > water.sizes[world].area) world = c;
    for (let n = 0; n < count; n++)
      if (kinds[n] === "ocean" && water.id[n] !== world) hydro[n] |= HYDRO.lake;
  }
  const threshold = (n: number) => P[Math.max(0, owner[n])].riverFlow;
  const rivers: number[] = [];
  // continents-4: mountain lakes fill the depressions left by the priority
  // flood (fill level − ground > lakeDepth); one flat surface per lake at
  // its spill height. Rivers then get water levels that never rise
  // downstream, from their cell's ground minus a bank down to the sea.
  let level: Float64Array | undefined;
  if (H) {
    const fill = new Float64Array(count);
    for (let n = 0; n < count; n++) fill[n] = height[n];
    for (const n of order) fill[n] = Math.max(fill[down[n]] + 1e-4, height[n]);
    const basin = new Int8Array(count).fill(-1);
    for (let n = 0; n < count; n++)
      if (
        owner[n] >= 0 &&
        kinds[n] !== "ice" &&
        kinds[n] !== "cold" &&
        fill[n] - height[n] > (terrainClass[n] === MOUNTAINS ? H.lakeDepth : H.basinDepth)
      )
        basin[n] = 0;
    const tarns = components(basin);
    const top = tarns.sizes.map(() => -Infinity);
    for (let n = 0; n < count; n++) if (basin[n] === 0) top[tarns.id[n]] = Math.max(top[tarns.id[n]], fill[n]);
    level = new Float64Array(count).fill(NaN);
    for (let n = 0; n < count; n++)
      if (basin[n] === 0) {
        level[n] = top[tarns.id[n]];
        kinds[n] = "deep";
        hydro[n] |= HYDRO.lake | HYDRO.tarn;
        landform![n] = LANDFORM.lake;
      }
    const isRiver = new Uint8Array(count);
    for (const n of order)
      if (!(hydro[n] & HYDRO.tarn) && kinds[n] !== "ice" && flow[n] >= threshold(n)) isRiver[n] = 1;
    // A river must reach the sea or a lake: channels draining into ice
    // sheets or cold ground (meltwater under glaciers) are not rivers.
    // `order` runs downstream first, so the outlet is decided before n.
    const reaches = new Uint8Array(count);
    for (const n of order) {
      if (!isRiver[n]) continue;
      const d = down[n];
      reaches[n] = kinds[d] === "ocean" || hydro[d] & HYDRO.tarn || (isRiver[d] && reaches[d]) ? 1 : 0;
    }
    for (let n = 0; n < count; n++) if (isRiver[n] && !reaches[n]) isRiver[n] = 0;
    const inflows = new Map<number, number[]>();
    for (const n of order) {
      const list = inflows.get(down[n]);
      if (list) list.push(n);
      else inflows.set(down[n], [n]);
    }
    const downLevel = (n: number) => {
      const d = down[n];
      if (kinds[d] === "ocean") return 0;
      return Number.isNaN(level![d]) ? height[d] - H.bank : level![d];
    };
    for (let i = order.length - 1; i >= 0; i--) {
      const n = order[i];
      if (!isRiver[n]) continue;
      let L = height[n] - H.bank;
      for (const m of inflows.get(n) ?? []) if (!Number.isNaN(level[m])) L = Math.min(L, level[m]);
      level[n] = Math.max(0, L);
    }
    for (const n of order) if (isRiver[n]) level[n] = Math.max(level[n], downLevel(n));
    for (const n of order) {
      if (!isRiver[n]) continue;
      const t = threshold(n);
      const drop = level[n] - downLevel(n);
      hydro[n] |= HYDRO.river;
      if (terrainClass[n] === MOUNTAINS) hydro[n] |= HYDRO.stream;
      if (flow[n] >= config.mainRiver * t) hydro[n] |= HYDRO.main;
      if (drop >= config.waterfallDrop) hydro[n] |= HYDRO.waterfall;
      else if (drop >= config.rapidsDrop) hydro[n] |= HYDRO.rapids;
      kinds[n] = hydro[n] & (HYDRO.waterfall | HYDRO.rapids) || hash(seed, n, 17) >= 0.14 ? "deep" : "ford";
      rivers.push(n);
    }
  }
  for (const n of H ? [] : order) {
    const k = kinds[n];
    if (k === "cliff" || k === "ice") continue;
    const t = threshold(n);
    if (flow[n] < t) continue;
    const drop = height[n] - height[down[n]];
    hydro[n] |= HYDRO.river;
    if (flow[n] >= config.mainRiver * t) hydro[n] |= HYDRO.main;
    if (drop >= config.waterfallDrop) hydro[n] |= HYDRO.waterfall;
    else if (drop >= config.rapidsDrop) hydro[n] |= HYDRO.rapids;
    if (hydro[n] & (HYDRO.waterfall | HYDRO.rapids)) kinds[n] = "deep";
    else {
      const r = hash(seed, n, 17);
      kinds[n] = r < 0.12 ? "ford" : r < 0.16 ? "bridge" : "deep";
    }
    rivers.push(n);
  }
  const upstream = new Map<number, number>();
  for (const n of rivers) upstream.set(down[n], (upstream.get(down[n]) ?? 0) + 1);
  // Headwaters: the source of each river, found by walking up from the
  // first river cell along the largest contributing flow to a cell with no
  // inflow (the spring, often in the hills above the visible channel).
  const inflow = new Map<number, number[]>();
  for (const n of order) {
    const list = inflow.get(down[n]);
    if (list) list.push(n);
    else inflow.set(down[n], [n]);
  }
  for (const n of rivers) {
    const ups = upstream.get(n) ?? 0;
    if (!ups) {
      let m = n;
      for (;;) {
        const up = inflow.get(m);
        if (!up?.length) break;
        m = up.reduce((a, b) => (flow[b] > flow[a] || (flow[b] === flow[a] && b < a) ? b : a));
      }
      hydro[m] |= HYDRO.headwater;
    }
    if (ups >= 2) hydro[n] |= HYDRO.junction;
    if (kinds[down[n]] === "ocean") {
      hydro[n] |= HYDRO.mouth;
      if (!(hydro[down[n]] & HYDRO.lake) && flow[n] >= config.estuary * threshold(n)) hydro[n] |= HYDRO.estuary;
    }
  }
  // Rainfall and forests.
  const rain = new Float32Array(count);
  for (let n = 0; n < count; n++) {
    if (owner[n] < 0) continue;
    const wet = adjacent(n).some((m) => hydro[m] & HYDRO.river);
    rain[n] =
      blend(weightsAt[n], "rainfall") +
      0.3 * fbm(n4, centres[n], 3.2, 3) +
      (wet ? 0.12 : 0) +
      0.1 * clamp01((rough[n] - tau) / Math.max(1e-6, tau));
    if (kinds[n] !== "grass") continue;
    // continents-4: no forest above the continent's treeline.
    if (rain[n] > config.forestRain && (!H || height[n] < HP![owner[n]].treeline)) kinds[n] = "forest";
    else if (terrainClass[n] === PLAINS && hash(seed, n, 29) < 0.012) kinds[n] = "rock";
  }
  if (landform) {
    // Alpine meadows: open high ground above the meadow line — high
    // valley floors, saddles (passes keep their kind) and gentle hill tops;
    // never ridges, cliffs, ice or water.
    for (let n = 0; n < count; n++) {
      if (owner[n] < 0 || terrainClass[n] !== MOUNTAINS) continue;
      const f = landform[n];
      if (f !== LANDFORM.hills && f !== LANDFORM.range && f !== LANDFORM.valley) continue;
      if (!["grass", "scree", "forest", "pass"].includes(kinds[n]) || height[n] < HP![owner[n]].meadowHeight) continue;
      landform[n] = LANDFORM.meadow;
      if (kinds[n] !== "pass") kinds[n] = "grass";
    }
    // Springs: river sources on plateaus, mesas, meadows or hills.
    for (let n = 0; n < count; n++)
      if (hydro[n] & HYDRO.headwater && terrainClass[n] === MOUNTAINS) hydro[n] |= HYDRO.spring;
  }
  for (let n = 0; n < count; n++)
    if (
      terrainClass[n] === PLAINS &&
      !(hydro[n] & HYDRO.river) &&
      adjacent(n).some((m) => hydro[m] & HYDRO.main)
    )
      hydro[n] |= HYDRO.floodplain;
  const channels = riverChannels(
    seed,
    rivers,
    down,
    flow,
    kinds,
    centres,
    level && {
      // Lakes feed the river leaving them, so channels start at the shore.
      sources: (() => {
        const map = new Map<number, number[]>();
        for (const m of order)
          if (hydro[m] & HYDRO.tarn && hydro[down[m]] & HYDRO.river) {
            const list = map.get(down[m]);
            if (list) list.push(m);
            else map.set(down[m], [m]);
          }
        return map;
      })(),
      level: (n) => (kinds[n] === "ocean" ? 0 : Number.isNaN(level![n]) ? height[n] - H!.bank : level![n]),
      fall: (n) => (hydro[n] & HYDRO.waterfall ? 1 : hydro[n] & HYDRO.rapids ? 0.5 : 0),
      estuary: (n) => kinds[down[n]] === "ocean",
    },
  );

  // ---------------------------------------------------------- atlas ----
  const land = components(owner);
  const isMajor = new Uint8Array(count);
  const majorOf = [-1, -1, -1];
  for (let i = 0; i < 3; i++) {
    let best = -1;
    land.sizes.forEach((c, k) => {
      if (c.owner === i && (best < 0 || c.area > land.sizes[best].area)) best = k;
    });
    majorOf[i] = best;
  }
  for (let n = 0; n < count; n++) if (owner[n] >= 0 && land.id[n] === majorOf[owner[n]]) isMajor[n] = 1;
  const basinOf = (n: number) => {
    let m = n;
    while (down[m] >= 0) m = down[m];
    return m;
  };
  let totalLand = 0,
    mountainArea = 0,
    lakeArea = 0;
  for (let n = 0; n < count; n++) {
    if (owner[n] >= 0) totalLand += area[n];
    if (terrainClass[n] === MOUNTAINS) mountainArea += area[n];
    if (hydro[n] & HYDRO.lake) lakeArea += area[n];
  }
  const stats: ContinentStats[] = P.map((p, i) => {
    let a = 0,
      major = 0,
      mountains = 0,
      forest = 0,
      grass = 0;
    const fset = new Set<Face>();
    const basins = new Set<number>(),
      lakes = new Set<number>();
    const r = {
      basins: 0,
      cells: 0,
      main: 0,
      headwaters: 0,
      junctions: 0,
      mouths: 0,
      estuaries: 0,
      rapids: 0,
      waterfalls: 0,
      floodplain: 0,
      lakes: 0,
    };
    for (let n = 0; n < count; n++) {
      if (owner[n] !== i) continue;
      a += area[n];
      if (isMajor[n]) {
        major += area[n];
        fset.add(region(centres[n]));
      }
      if (terrainClass[n] === MOUNTAINS) mountains += area[n];
      if (kinds[n] === "forest") forest += area[n];
      if (kinds[n] === "grass" && terrainClass[n] === PLAINS) grass += area[n];
      const h = hydro[n];
      if (h & HYDRO.river) {
        r.cells++;
        basins.add(basinOf(n));
      }
      if (h & HYDRO.main) r.main++;
      if (h & HYDRO.headwater) r.headwaters++;
      if (h & HYDRO.junction) r.junctions++;
      if (h & HYDRO.mouth) {
        r.mouths++;
        if (hydro[down[n]] & HYDRO.lake) lakes.add(water.id[down[n]]);
      }
      if (h & HYDRO.estuary) r.estuaries++;
      if (h & HYDRO.rapids) r.rapids++;
      if (h & HYDRO.waterfall) r.waterfalls++;
      if (h & HYDRO.floodplain) r.floodplain++;
    }
    r.basins = basins.size;
    r.lakes = lakes.size;
    const islands = land.sizes.filter((c, k) => c.owner === i && k !== majorOf[i]).length;
    return {
      id: p.id,
      centre: plates[i].centre,
      area: a,
      major,
      landShare: a / totalLand,
      faces: faces.filter((f) => fset.has(f)),
      mountains: mountains / a,
      plains: 1 - mountains / a,
      forest: forest / a,
      grassland: grass / a,
      islands,
      rivers: r,
      ...(landform ? { highlands: highlandStats(i, a) } : {}),
    };
  });
  /** Highland landform statistics of continent i (continents-4). */
  function highlandStats(i: number, landArea: number): HighlandStats {
    const groups = (pred: (n: number) => boolean) =>
      components(Int8Array.from(owner, (o, n) => (o === i && pred(n) ? i : -1))).sizes.length;
    const share = (f: number) => {
      let x = 0;
      for (let n = 0; n < count; n++) if (owner[n] === i && landform![n] === f) x += area[n];
      return x / landArea;
    };
    const styles = { forest: 0, grassland: 0, rocky: 0, alpine: 0 };
    let springs = 0,
      streams = 0;
    for (let n = 0; n < count; n++) {
      if (owner[n] !== i) continue;
      if (hydro[n] & HYDRO.spring) springs++;
      if (hydro[n] & HYDRO.stream) streams++;
      if (landform![n] !== LANDFORM.plateau) continue;
      if (height[n] >= HP![i].meadowHeight) styles.alpine++;
      else if (kinds[n] === "forest") styles.forest++;
      else if (kinds[n] === "scree") styles.rocky++;
      else styles.grassland++;
    }
    return {
      plateau: share(LANDFORM.plateau),
      mesa: share(LANDFORM.mesa),
      valley: share(LANDFORM.valley),
      meadow: share(LANDFORM.meadow),
      plateaus: groups((n) => landform![n] === LANDFORM.plateau),
      mesas: groups((n) => landform![n] === LANDFORM.mesa),
      valleys: groups((n) => landform![n] === LANDFORM.valley),
      tarns: groups((n) => !!(hydro[n] & HYDRO.tarn)),
      springs,
      streams,
      plateauStyles: styles,
    };
  }
  const atlas: Atlas = {
    version: H ? "atlas-2" : "atlas-1",
    ...(landform ? { landform, level } : {}),
    config,
    attempt: L.attempt,
    valid: L.valid,
    area,
    continent: owner,
    landmass: land.id,
    major: isMajor,
    terrain: terrainClass,
    rain,
    hydro,
    down,
    flow,
    height,
    ocean: 1 - totalLand,
    lakes: lakeArea,
    mountains: mountainArea,
    plains: totalLand - mountainArea,
    continents: stats,
    continentAt: (v) => {
      const e = evalAt(normal(v));
      return e.f > 0 ? continentIds[e.owner] : null;
    },
    plates: (v) => evalAt(normal(v)).weights,
  };

  const siteCells = faces.map((f) => chooseSite(f, kinds, centres));
  return {
    id: H ? (H.id ?? "continents-4") : "continents-3",
    seed,
    site: (f) => centres[siteCells[faces.indexOf(f)]],
    siteCell: (f) => siteCells[faces.indexOf(f)],
    kind: (n, tick) => (kinds[n] === "ford" && flooded(tick) ? "deep" : kinds[n]),
    lift: () => 0,
    coast: (v) => evalAt(normal(v)).f,
    channels,
    elevation: (v) => {
      const e = elevation(v);
      return { height: e.height, mountain: e.mountain, coast: e.coast };
    },
    atlas,
  };
}

/** Connected components (4-neighbour cell graph) of cells with owner ≥ 0. */
function components(owner: Int8Array) {
  const id = new Int32Array(count).fill(-1);
  const sizes: { owner: number; area: number; cells: number }[] = [];
  for (let n = 0; n < count; n++) {
    if (owner[n] < 0 || id[n] >= 0) continue;
    const c = sizes.length;
    const s = { owner: owner[n], area: 0, cells: 0 };
    sizes.push(s);
    const stack = [n];
    id[n] = c;
    while (stack.length) {
      const m = stack.pop()!;
      s.area += cellAreas[m];
      s.cells++;
      for (const k of adjacent(m))
        if (owner[k] >= 0 && id[k] < 0) {
          // A component mixing two plates marks a land bridge (see
          // `separated`); it is still traversed as one landmass.
          id[k] = c;
          stack.push(k);
        }
    }
  }
  return { id, sizes };
}

/** No land of two different plates within two cells of each other. */
function separated(owner: Int8Array) {
  for (let n = 0; n < count; n++) {
    if (owner[n] < 0) continue;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const m = locate(point(n, dx, dy));
        if (owner[m] >= 0 && owner[m] !== owner[n]) return false;
      }
  }
  return true;
}

/** Plate-weighted continent of a face (area shares of its cells). */
export function regionShares(atlas: Atlas, face: Face) {
  const f = faces.indexOf(face),
    per = size * size;
  const shares: Record<ContinentId | "ocean", number> = {
    CONTINENT_A: 0,
    CONTINENT_B: 0,
    CONTINENT_C: 0,
    ocean: 0,
  };
  let total = 0;
  for (let n = f * per; n < (f + 1) * per; n++) {
    total += atlas.area[n];
    const c = atlas.continent[n];
    if (c < 0) shares.ocean += atlas.area[n];
    else shares[continentIds[c]] += atlas.area[n];
  }
  for (const k of Object.keys(shares) as (keyof typeof shares)[]) shares[k] /= total;
  return shares;
}

/**
 * Checkpoint record of a continents-3 world's continents: stable ids, plate
 * centres (×1e5, integers) and land shares (‰). Restores recompute it from
 * the seed and reject any mismatch, so continent ids can never be silently
 * re-labelled by a generator change.
 */
export type ContinentRecord = { id: ContinentId; centre: [number, number, number]; land: number };
export function continentRecords(atlas: Atlas): ContinentRecord[] {
  return atlas.continents.map((c) => ({
    id: c.id,
    centre: c.centre.map((x) => Math.round(x * 1e5)) as [number, number, number],
    land: Math.round(c.landShare * 1000),
  }));
}
