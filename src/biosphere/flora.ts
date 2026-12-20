// Deterministic placement of catalog GLB assets on the continuous relief.
//
// Headless (no Three.js). Every candidate lives on a fixed per-face grid and
// its acceptance depends only on (seed, face, layer, grid index) and the
// relief/ecology fields at that point, so camera LOD and patch boundaries
// never change which trees, rocks or logs exist. The same records feed the
// renderer (instancing) and the collision proxies used by ground movement.
import {
  dot,
  faces,
  normal,
  region,
  type Face,
  type V,
} from "../planet/geometry";
import { continents4Config } from "./continents3";
import { geography, type GeographyId } from "./geography";
import { relief, type ReliefSample } from "./relief";
import { adjacent, basis, decode, locate, point, size, type Kind } from "./terrain";

export type AssetId =
  | "pine-01"
  | "pine-02"
  | "oak-01"
  | "oak-02"
  | "stone-01"
  | "boulder-01"
  | "talus-01"
  | "cliff-01"
  | "grass-01"
  | "grass-02"
  | "shrub-01"
  | "broadleaf-01"
  | "berry-01"
  | "log-01"
  | "branch-01"
  // trunks-4 alpine vegetation (M1), decorative (no collision proxy).
  | "flower-01"
  | "flower-02"
  | "alpine-shrub-01"
  | "cushion-01"
  | "tussock-01";

export type Placement = {
  /** Stable identifier: face, layer and grid index, or the authored cell. */
  id: string;
  asset: AssetId;
  /** Unit direction of the base point. */
  up: V;
  /** Ground elevation (metres above the water surface) at the base. */
  height: number;
  yaw: number;
  scale: number;
  /** Fine detail is only drawn close to the camera. */
  layer: LayerName;
  /** Walkable deck (bridge logs) rather than an obstacle. */
  deck?: boolean;
  /**
   * trunks-3: model up axis (unit, world) for props that follow the ground
   * (grass, shrubs, rocks); trees stay vertical and have none.
   */
  tilt?: V;
};
export type LayerName = "tree" | "rock" | "wood" | "shrub" | "grass" | "alpine";

// Collision proxies at scale 1 from catalog.json `collision` metadata
// (tests/flora.test.ts checks this table against the catalog): capsules use
// their radius; `bounds` assets use a vertical cylinder of half the larger
// horizontal extent plus padding. Decorative meshes never collide.
export const footprint: Partial<Record<AssetId, number>> = {
  "pine-01": 0.24,
  "pine-02": 0.24,
  "oak-01": 0.24,
  "oak-02": 0.24,
  "boulder-01": 2.06666 / 2 + 0.04,
  "talus-01": 2.60062 / 2 + 0.04,
  "cliff-01": 3.4303 / 2 + 0.04,
  "log-01": 0.27,
};

type Layer = {
  name: LayerName;
  /** Candidates per cell along each face axis. */
  density: number;
  choose(
    s: ReliefSample,
    slope: number,
    random: () => number,
  ): { asset: AssetId; scale: number } | undefined;
};

const pick = <T>(items: T[], r: number) =>
  items[Math.floor(r * items.length) % items.length];
const water = new Set<Kind>(["ocean", "deep", "ford", "bridge"]);

const layers: Layer[] = [
  {
    name: "tree",
    density: 1,
    choose(s, slope, random) {
      if (s.land < 0.45 || slope > 28 || water.has(s.kind)) return;
      const forest = s.forest;
      const p =
        s.kind === "forest"
          ? 0.62
          : s.kind === "grass"
            ? 0.02 + 0.22 * forest
            : s.kind === "ridge" || s.kind === "scree"
              ? 0.06
              : 0;
      if (random() > p) return;
      const highland = s.mountain > 0.25 || s.cold > 0.2 || s.height > 1.2;
      const asset = highland
        ? pick<AssetId>(["pine-01", "pine-02"], random())
        : pick<AssetId>(["oak-01", "oak-02", "pine-01"], random());
      return { asset, scale: 0.62 + random() * 0.38 };
    },
  },
  {
    name: "rock",
    density: 2,
    choose(s, slope, random) {
      if (s.land < 0.05) return;
      const r = random();
      if (s.kind === "cliff")
        return r < 0.75
          ? { asset: "cliff-01", scale: 0.55 + random() * 0.4 }
          : { asset: "boulder-01", scale: 0.4 + random() * 0.4 };
      if (s.kind === "scree")
        return r < 0.55
          ? { asset: "talus-01", scale: 0.35 + random() * 0.35 }
          : r < 0.85
            ? { asset: "stone-01", scale: 0.8 + random() * 1.2 }
            : undefined;
      if (s.kind === "ridge" || s.kind === "pass")
        return r < 0.25
          ? { asset: "boulder-01", scale: 0.3 + random() * 0.35 }
          : r < 0.55
            ? { asset: "stone-01", scale: 0.8 + random() * 1.4 }
            : undefined;
      // River and coast banks collect pebbles; open ground is mostly clear.
      const bank = s.land < 0.35 && s.moisture > 0.1;
      if (
        r < (bank ? 0.22 : 0.035 + 0.1 * s.mountain + (slope > 18 ? 0.08 : 0))
      )
        return { asset: "stone-01", scale: 0.7 + random() * 1.3 };
      if (r > 0.992 && s.kind === "grass")
        return { asset: "boulder-01", scale: 0.25 + random() * 0.25 };
    },
  },
  {
    name: "wood",
    density: 1,
    choose(s, slope, random) {
      if (s.land < 0.4 || slope > 22) return;
      const p = s.kind === "forest" ? 0.16 : 0.02 * s.forest;
      if (random() > p) return;
      return random() < 0.45
        ? { asset: "log-01", scale: 0.55 + random() * 0.35 }
        : { asset: "branch-01", scale: 0.7 + random() * 0.5 };
    },
  },
  {
    name: "shrub",
    density: 2,
    choose(s, slope, random) {
      if (s.land < 0.3 || slope > 30 || s.cold > 0.4) return;
      const p =
        s.kind === "forest"
          ? 0.3
          : s.kind === "grass"
            ? 0.07 + 0.2 * s.moisture
            : 0.03;
      if (random() > p) return;
      const r = random();
      return {
        asset: r < 0.5 ? "shrub-01" : r < 0.85 ? "broadleaf-01" : "berry-01",
        scale: 0.45 + random() * 0.45,
      };
    },
  },
  {
    name: "grass",
    density: 3,
    choose(s, slope, random) {
      if (s.land < 0.12 || slope > 32 || s.cold > 0.5 || s.mountain > 0.6)
        return;
      const p = s.kind === "grass" ? 0.55 : s.kind === "forest" ? 0.3 : 0.12;
      if (random() > p) return;
      return {
        asset: random() < 0.5 ? "grass-01" : "grass-02",
        scale: 0.6 + random() * 0.7,
      };
    },
  },
  {
    // trunks-4 only (M1): alpine flowers, mountain shrubs, cushion plants
    // and grass tussocks. Older rules never place this layer.
    name: "alpine",
    density: 2,
    choose: () => undefined,
  },
];
export const layerNames = layers.map((l) => l.name);
/** Alpine vegetation assets (trunks-4). */
export const alpineAssets: AssetId[] = ["flower-01", "flower-02", "alpine-shrub-01", "cushion-01", "tussock-01"];
/**
 * Tree geometry at scale 1 from catalog.json (dimensions and the trunk
 * capsule top): full height, trunk top (where a bird perches) and canopy
 * radius (half the larger horizontal extent).
 */
export const treeShape: Partial<Record<AssetId, { height: number; perch: number; canopy: number }>> = {
  "pine-01": { height: 6.27469, perch: 4.464, canopy: 2.28539 },
  "pine-02": { height: 7.33643, perch: 5.22288, canopy: 2.27013 },
  "oak-01": { height: 6.32139, perch: 3.888, canopy: 2.18461 },
  "oak-02": { height: 7.11537, perch: 4.54896, canopy: 2.10141 },
};

function hash(...values: number[]) {
  let h = 0x811c9dc5;
  for (const v of values) {
    h ^= v | 0;
    h = Math.imul(h, 0x01000193);
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return h >>> 0;
}
function generator(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Face-plane coordinates in [-1, 1] for a direction on its own face. */
export function faceCoordinates(v: V) {
  const face = region(v),
    { up, north, east } = basis(face);
  const d = dot(v, up);
  return { face, a: dot(v, east) / d, b: dot(v, north) / d };
}
export function fromFace(face: Face, a: number, b: number): V {
  const { up, north, east } = basis(face);
  return normal([
    up[0] + east[0] * a + north[0] * b,
    up[1] + east[1] * a + north[1] * b,
    up[2] + east[2] * a + north[2] * b,
  ]);
}

/**
 * Placement density multiplier per ecological cell under the `trunks-2`
 * collision rule (OPT.4): cells grow with the radius (33 per face edge), so
 * trunks-1 vegetation thins out per square metre on large planets. trunks-2
 * places (R/32)^0.75 times more candidates per cell axis (rounded): about a
 * fifth of the R = 32 density per m² at R = 128 and a thirtieth at R = 512,
 * which keeps instance counts bounded while ground views stay vegetated.
 */
export const floraDensity = (radius: number) =>
  Math.max(1, Math.round(Math.pow(Math.max(32, radius) / 32, 0.75)));
export type FloraRule = "trunks-1" | "trunks-2" | "trunks-3" | "trunks-4";
/** Flora rule of a collision rule (cells-1 worlds use trunks-1 props). */
export const floraRuleOf = (collision: string): FloraRule =>
  collision === "trunks-4" ? "trunks-4" : collision === "trunks-3" ? "trunks-3" : collision === "trunks-2" ? "trunks-2" : "trunks-1";

/**
 * trunks-3 (OPT.4R highlands) vegetation and rock rules, per layer: the
 * habitat (cell kind and continents-4 landform, treeline), the steepest
 * slope it grows or rests on, the support radius (m at scale 1) whose
 * ground must vary by at most `spread` (m), and how far the model follows
 * the ground normal (0 vertical, 1 fully aligned).
 */
type Habitat = { kind: Kind; landform: number; aboveTreeline: boolean; cold: boolean };
type Layer3 = {
  slope: number;
  support: number;
  spread: number;
  follow: number;
  choose(
    s: ReliefSample,
    h: Habitat,
    random: () => number,
  ): { asset: AssetId; scale: number } | undefined;
  /**
   * M1, optional: an upper bound of the probability `choose` compares its
   * first random draw with (`random() > p` rejects), from the cell alone
   * (`h.cold` here only from the cell kind); −1 when `choose` rejects
   * before drawing. A candidate whose first draw exceeds it is rejected
   * without sampling the relief — exactly as `choose` would reject it.
   */
  bound?(h: Habitat): number;
};
/** Margin on probability bounds (float rounding of p = a + b·field). */
const slack = 1e-9;
// LANDFORM values (continents3.ts): plain 1, hills 2, range 3, plateau 4,
// mesa 5, valley 6, meadow 7, lake 8.
const MEADOW = 7,
  VALLEY = 6,
  PLATEAU = 4,
  MESA = 5;
const layers3: Layer3[] = [
  {
    // Trees: forests, forested plateaus, valley groves and scattered pines
    // on rocky slopes; never above the treeline, on meadows or cliffs.
    slope: 30,
    support: 0.45,
    spread: 0.35,
    follow: 0,
    choose(s, h, random) {
      if (h.aboveTreeline || h.cold || h.landform === MEADOW || s.land < 0.45) return;
      const p =
        h.kind === "forest"
          ? 0.62
          : h.kind === "grass"
            ? h.landform === VALLEY
              ? 0.12 + 0.3 * s.forest
              : 0.02 + 0.22 * s.forest
            : h.kind === "scree"
              ? 0.08
              : h.kind === "ridge" || h.kind === "pass"
                ? 0.03
                : 0;
      if (random() > p) return;
      const highland = s.mountain > 0.25 || s.cold > 0.2 || h.landform >= PLATEAU || s.height > 2.6;
      const asset = highland
        ? pick<AssetId>(["pine-01", "pine-02"], random())
        : pick<AssetId>(["oak-01", "oak-02", "pine-01"], random());
      return { asset, scale: 0.62 + random() * 0.38 };
    },
    bound(h) {
      if (h.aboveTreeline || h.cold || h.landform === MEADOW) return -1;
      return (
        (h.kind === "forest"
          ? 0.62
          : h.kind === "grass"
            ? h.landform === VALLEY
              ? 0.42
              : 0.24
            : h.kind === "scree"
              ? 0.08
              : h.kind === "ridge" || h.kind === "pass"
                ? 0.03
                : 0) + slack
      );
    },
  },
  {
    // Rocks: scarps and cliffs collect boulders and cliff blocks, scree
    // slopes talus; banks pebbles; open ground is mostly clear.
    slope: 90,
    support: 0.5,
    spread: 1.2,
    follow: 1,
    choose(s, h, random) {
      if (s.land < 0.05) return;
      const r = random();
      if (h.kind === "cliff")
        return r < 0.75
          ? { asset: "cliff-01", scale: 0.55 + random() * 0.4 }
          : { asset: "boulder-01", scale: 0.4 + random() * 0.4 };
      if (h.kind === "scree" || h.landform === MESA)
        return r < 0.45
          ? { asset: "talus-01", scale: 0.35 + random() * 0.35 }
          : r < 0.8
            ? { asset: "stone-01", scale: 0.8 + random() * 1.2 }
            : undefined;
      if (h.kind === "ridge" || h.kind === "pass")
        return r < 0.25
          ? { asset: "boulder-01", scale: 0.3 + random() * 0.35 }
          : r < 0.55
            ? { asset: "stone-01", scale: 0.8 + random() * 1.4 }
            : undefined;
      const bank = s.land < 0.35 && s.moisture > 0.1;
      if (r < (bank ? 0.22 : 0.035 + 0.1 * s.mountain + (h.landform === MEADOW ? 0.08 : 0)))
        return { asset: "stone-01", scale: 0.7 + random() * 1.3 };
      if (r > 0.992 && h.kind === "grass")
        return { asset: "boulder-01", scale: 0.25 + random() * 0.25 };
    },
  },
  {
    // Fallen wood in forests only, on gentle ground.
    slope: 18,
    support: 1.0,
    spread: 0.25,
    follow: 0.6,
    choose(s, h, random) {
      if (s.land < 0.4 || h.aboveTreeline) return;
      const p = h.kind === "forest" ? 0.16 : 0.02 * s.forest;
      if (random() > p) return;
      return random() < 0.45
        ? { asset: "log-01", scale: 0.55 + random() * 0.35 }
        : { asset: "branch-01", scale: 0.7 + random() * 0.5 };
    },
    bound(h) {
      if (h.aboveTreeline) return -1;
      return (h.kind === "forest" ? 0.16 : 0.02) + slack;
    },
  },
  {
    // Shrubs: understorey, valley thickets; low alpine shrubs on meadows;
    // edible berries only below the treeline.
    slope: 34,
    support: 0.3,
    spread: 0.3,
    follow: 0.5,
    choose(s, h, random) {
      if (s.land < 0.3 || h.cold) return;
      const alpine = h.landform === MEADOW || h.aboveTreeline;
      const p = alpine
        ? 0.18
        : h.kind === "forest"
          ? 0.3
          : h.kind === "grass"
            ? (h.landform === VALLEY ? 0.15 : 0.07) + 0.2 * s.moisture
            : h.kind === "scree"
              ? 0.05
              : 0.03;
      if (random() > p) return;
      if (alpine) return { asset: "shrub-01", scale: 0.3 + random() * 0.25 };
      const r = random();
      return {
        asset: r < 0.5 ? "shrub-01" : r < 0.85 ? "broadleaf-01" : "berry-01",
        scale: 0.45 + random() * 0.45,
      };
    },
  },
  {
    // Grass: meadows (short alpine grass), open ground, rocky grassland.
    slope: 36,
    support: 0.2,
    spread: 0.25,
    follow: 1,
    choose(s, h, random) {
      if (s.land < 0.12 || h.cold) return;
      const alpine = h.landform === MEADOW || h.aboveTreeline;
      const p = alpine
        ? 0.7
        : h.kind === "grass"
          ? 0.55
          : h.kind === "forest"
            ? 0.3
            : h.kind === "scree"
              ? 0.25
              : h.kind === "ridge" || h.kind === "pass"
                ? 0.05
                : 0;
      if (random() > p) return;
      return alpine
        ? { asset: "grass-02", scale: 0.4 + random() * 0.35 }
        : { asset: random() < 0.5 ? "grass-01" : "grass-02", scale: 0.6 + random() * 0.7 };
    },
  },
  {
    // Alpine vegetation (trunks-4, M1): flowers and tussocks on meadows,
    // above the treeline and on plateau grassland; cushion plants and dwarf
    // shrubs on scree, ridges and passes; flowers along highland valleys.
    // Slope-aware (support samples, base at the lowest point: never
    // floating) and following the ground. Never on ice, cold ground,
    // water or cliffs; sparse in forests.
    slope: 38,
    support: 0.18,
    spread: 0.14,
    follow: 1,
    choose(s, h, random) {
      if (s.land < 0.12 || h.cold || h.kind === "cliff") return;
      const meadow = h.landform === MEADOW || h.aboveTreeline;
      const rocky = h.kind === "scree" || h.kind === "ridge" || h.kind === "pass";
      const p = alpineChance(h);
      if (random() > p) return;
      const r = random();
      const asset: AssetId = meadow
        ? r < 0.34
          ? "flower-01"
          : r < 0.6
            ? "flower-02"
            : r < 0.75
              ? "cushion-01"
              : r < 0.9
                ? "tussock-01"
                : "alpine-shrub-01"
        : rocky
          ? r < 0.55
            ? "cushion-01"
            : r < 0.82
              ? "alpine-shrub-01"
              : "tussock-01"
          : r < 0.24
            ? "flower-01"
            : r < 0.45
              ? "flower-02"
              : r < 0.8
                ? "tussock-01"
                : "alpine-shrub-01";
      const size = asset === "alpine-shrub-01" ? 0.55 + random() * 0.45 : 0.7 + random() * 0.6;
      return { asset, scale: size };
    },
    bound(h) {
      if (h.cold || h.kind === "cliff") return -1;
      return alpineChance(h) + slack;
    },
  },
];
/** Alpine layer probability from the habitat alone (trunks-4). */
function alpineChance(h: Habitat) {
  if (h.landform === MEADOW || h.aboveTreeline) return 0.55;
  if (h.kind === "scree") return 0.22;
  if (h.kind === "ridge" || h.kind === "pass") return 0.14;
  if (h.landform === PLATEAU || h.landform === MESA) return h.kind === "forest" ? 0.04 : 0.32;
  if (h.landform === VALLEY) return h.kind === "forest" ? 0.03 : 0.2;
  if (h.landform === 2 /* hills */ && h.kind === "grass") return 0.06;
  return 0;
}
/** trunks-3 layers that outrank each other for space (lower index wins). */
const solid = (a: AssetId) => footprint[a] !== undefined;

export function flora(
  seed: number,
  worldRadius: number,
  geo: GeographyId = "fixture-1",
  terrain = "relief-1",
  rule: FloraRule = "trunks-1",
) {
  const ground = relief(seed, geo, terrain, worldRadius);
  const v4 = rule === "trunks-4";
  const v3 = rule === "trunks-3" || v4;
  const v2 = rule === "trunks-2" || v3;
  const scale = v2 ? floraDensity(worldRadius) : 1;
  // trunks-2: clearings around each region's resource site (geography
  // sites, e.g. continents-2), not around the face centre.
  const g = geography(seed, geo);
  // M1: numeric memo keys (face, layer, cell) instead of string keys; the
  // grid is at most 33 × 3 × 8 = 792 cells per face axis (< 4096).
  const keyOf = (face: Face, layer: number, i: number, j: number) =>
    ((faces.indexOf(face) * 8 + layer) * 4096 + i) * 4096 + j;
  const memo = new Map<number, Placement | null>();
  // Authored landmarks: the solid rock cell holds one boulder at its centre
  // and the bridge cell carries a deck of three logs across the channel.
  const landmarks: Placement[] = [];
  for (let n = 0; n < ground.cells; n++) {
    const kind = ground.kinds[n];
    if (kind === "rock")
      landmarks.push({
        id: "rock:" + n,
        asset: "boulder-01",
        up: point(n),
        height: ground.sample(point(n)).height,
        yaw: 0.7,
        scale: 0.95,
        layer: "rock",
      });
    if (kind === "bridge") {
      const { f } = decode(n);
      const up = point(n);
      // Across the channel: perpendicular to the neighbouring river cells.
      const river = adjacent(n).find((m) =>
        ["deep", "ford", "bridge"].includes(ground.kinds[m]),
      );
      let across = basis(f).east;
      if (river !== undefined) {
        const r = point(river);
        const axis: V = [r[0] - up[0], r[1] - up[1], r[2] - up[2]];
        across = normal([
          up[1] * axis[2] - up[2] * axis[1],
          up[2] * axis[0] - up[0] * axis[2],
          up[0] * axis[1] - up[1] * axis[0],
        ]);
      }
      // Local renderer frame: e = normalize(ref × up); yaw 0 points along e.
      const ref: V = Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const e = normal([
        ref[1] * up[2] - ref[2] * up[1],
        ref[2] * up[0] - ref[0] * up[2],
        ref[0] * up[1] - ref[1] * up[0],
      ]);
      const n2: V = [
        up[1] * e[2] - up[2] * e[1],
        up[2] * e[0] - up[0] * e[2],
        up[0] * e[1] - up[1] * e[0],
      ];
      const yaw = Math.atan2(dot(across, n2), dot(across, e));
      for (const [k, offset] of [-0.36, 0, 0.36].entries())
        landmarks.push({
          id: "deck:" + n + ":" + k,
          asset: "log-01",
          up: normal([
            up[0] + (n2[0] * offset) / worldRadius,
            up[1] + (n2[1] * offset) / worldRadius,
            up[2] + (n2[2] * offset) / worldRadius,
          ]),
          height: 0.12,
          yaw,
          scale: 1.05,
          layer: "wood",
          deck: true,
        });
    }
  }
  function slopeOf(v: V, h: number) {
    // Two-sample gradient; cheaper than the full normal and sufficient here.
    const step = 0.25 / worldRadius;
    const ref: V = Math.abs(v[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e = normal([
      ref[1] * v[2] - ref[2] * v[1],
      ref[2] * v[0] - ref[0] * v[2],
      ref[0] * v[1] - ref[1] * v[0],
    ]);
    const n: V = [
      v[1] * e[2] - v[2] * e[1],
      v[2] * e[0] - v[0] * e[2],
      v[0] * e[1] - v[1] * e[0],
    ];
    const hx = ground.sample(
      normal([v[0] + e[0] * step, v[1] + e[1] * step, v[2] + e[2] * step]),
    ).height;
    const hy = ground.sample(
      normal([v[0] + n[0] * step, v[1] + n[1] * step, v[2] + n[2] * step]),
    ).height;
    const g = Math.hypot(hx - h, hy - h) / 0.25;
    return (Math.atan(g) * 180) / Math.PI;
  }
  function candidate(face: Face, layer: number, i: number, j: number) {
    const key = keyOf(face, layer, i, j);
    const known = memo.get(key);
    if (known !== undefined) return known;
    const L = layers[layer];
    const random = generator(hash(seed, faces.indexOf(face), layer, i, j));
    const cellSize = 2 / size / (L.density * scale);
    const a = -1 + (i + 0.5 + (random() - 0.5) * 0.9) * cellSize,
      b = -1 + (j + 0.5 + (random() - 0.5) * 0.9) * cellSize;
    let result: Placement | null = null;
    if (Math.abs(a) < 1 && Math.abs(b) < 1) {
      const up = fromFace(face, a, b);
      const s = ground.sample(up);
      // Clearing around each face centre: the regions' canonical resource
      // patches and founding actors stand there; solid props stay clear.
      const site = v2 ? g.site(face) : undefined;
      const centre = site
        ? Math.acos(Math.min(1, dot(up, site)))
        : Math.acos(Math.min(1, Math.hypot(a, b) ? 1 / Math.hypot(1, a, b) : 1));
      const clear =
        L.name !== "grass" && L.name !== "shrub" && centre * worldRadius < 4.5;
      const choice =
        s.height > 0.02 && !clear
          ? L.choose(s, slopeOf(up, s.height), random)
          : undefined;
      if (choice)
        result = {
          id: face + ":" + L.name + ":" + i + ":" + j,
          asset: choice.asset,
          up,
          height: s.height,
          yaw: random() * Math.PI * 2,
          scale: choice.scale,
          layer: L.name,
        };
    }
    if (memo.size > 400000) memo.clear();
    memo.set(key, result);
    return result;
  }
  // ------------------------------------------------- trunks-3 ----
  const atlas = v3 ? g.atlas : undefined;
  const treeline = (n: number) => {
    const c = atlas!.continent[n];
    return c >= 0 ? continents4Config.profiles[c].treeline : Infinity;
  };
  const tangentFrame = (v: V) => {
    const ref: V = Math.abs(v[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e = normal([
      ref[1] * v[2] - ref[2] * v[1],
      ref[2] * v[0] - ref[0] * v[2],
      ref[0] * v[1] - ref[1] * v[0],
    ]);
    const n: V = [v[1] * e[2] - v[2] * e[1], v[2] * e[0] - v[0] * e[2], v[0] * e[1] - v[1] * e[0]];
    return { e, n };
  };
  const base3memo = new Map<number, Placement | null>();
  /**
   * One trunks-3 candidate before spacing: (1) sample the authoritative
   * relief, (2) habitat from the cell kind, landform and treeline, (3) the
   * slope limit of the layer, (4) stable support — four ground samples
   * around the footprint, all dry, varying by at most the layer's spread —
   * (5) base height at the lowest support point (never floating) and the
   * model axis following the ground normal where the layer does, (6) a
   * deterministic yaw. Spacing (collision) is `candidate3`.
   */
  function base3(face: Face, layer: number, i: number, j: number) {
    const key = keyOf(face, layer, i, j);
    const known = base3memo.get(key);
    if (known !== undefined) return known;
    const L = layers[layer],
      L3 = layers3[layer];
    const random = generator(hash(seed, faces.indexOf(face), layer, i, j));
    const cellSize = 2 / size / (L.density * scale);
    const a = -1 + (i + 0.5 + (random() - 0.5) * 0.9) * cellSize,
      b = -1 + (j + 0.5 + (random() - 0.5) * 0.9) * cellSize;
    let result: Placement | null = null;
    let cheap = false;
    if (Math.abs(a) < 1 && Math.abs(b) < 1 && L3.bound) {
      // M1: reject from the cell before sampling the relief (see `bound`).
      const up = fromFace(face, a, b);
      const n = locate(normal(up));
      const kind = ground.kinds[n];
      const bound = L3.bound({
        kind,
        landform: atlas?.landform?.[n] ?? 0,
        aboveTreeline: !!atlas && atlas.height[n] >= treeline(n),
        cold: kind === "ice" || kind === "cold",
      });
      const peek = generator(hash(seed, faces.indexOf(face), layer, i, j));
      peek();
      peek();
      cheap = peek() > bound;
    }
    if (!cheap && Math.abs(a) < 1 && Math.abs(b) < 1) {
      const up = fromFace(face, a, b);
      const s = ground.sample(up);
      const site = g.site(face);
      const clear =
        L.name !== "grass" && L.name !== "shrub" && Math.acos(Math.min(1, dot(up, site))) * worldRadius < 4.5;
      const n = s.cell;
      const h: Habitat = {
        kind: s.kind,
        landform: atlas?.landform?.[n] ?? 0,
        aboveTreeline: !!atlas && atlas.height[n] >= treeline(n),
        cold: s.kind === "ice" || s.kind === "cold" || s.cold > 0.5,
      };
      // M1: the habitat choice first, the slope (two ground samples) only
      // for a chosen prop. `choose` does not read the slope and the slope
      // draws no random numbers, so every kept placement is identical to
      // slope-first order (byte gates); a slope of at most 90° never
      // rejects, so the 90° rock layer skips it.
      let choice = s.land >= 0 && !clear ? L3.choose(s, h, random) : undefined;
      if (choice && L3.slope < 90 && slopeOf(up, s.height) > L3.slope) choice = undefined;
      if (choice) {
        const r = Math.max(0.15, L3.support * choice.scale) / worldRadius;
        const { e, n: north } = tangentFrame(up);
        let lo = s.height,
          hi = s.height,
          dry = true;
        for (const [x, y] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const q = ground.sample(
            normal([
              up[0] + (e[0] * x + north[0] * y) * r,
              up[1] + (e[1] * x + north[1] * y) * r,
              up[2] + (e[2] * x + north[2] * y) * r,
            ]),
          );
          if (q.land < 0) dry = false;
          lo = Math.min(lo, q.height);
          hi = Math.max(hi, q.height);
        }
        if (dry && hi - lo <= L3.spread * Math.max(1, choice.scale)) {
          let tilt: V | undefined;
          if (L3.follow > 0) {
            const g = ground.surfaceNormal(up, worldRadius);
            tilt = normal([
              up[0] * (1 - L3.follow) + g[0] * L3.follow,
              up[1] * (1 - L3.follow) + g[1] * L3.follow,
              up[2] * (1 - L3.follow) + g[2] * L3.follow,
            ]);
          }
          result = {
            id: face + ":" + L.name + ":" + i + ":" + j,
            asset: choice.asset,
            up,
            height: lo,
            yaw: random() * Math.PI * 2,
            scale: choice.scale,
            layer: L.name,
            ...(tilt ? { tilt } : {}),
          };
        }
      }
    }
    if (base3memo.size > 400000) base3memo.clear();
    base3memo.set(key, result);
    return result;
  }
  /** Rank for space: rocks outrank trees, trees outrank fallen wood. */
  const rank: Partial<Record<LayerName, number>> = { rock: 0, tree: 1, wood: 2 };
  const order3 = (p: Placement) => hash(seed, ...Array.from(p.id, (c) => c.charCodeAt(0)));
  const spacedMemo = new Map<number, Placement | null>();
  /**
   * trunks-3 spacing: a solid prop (trunk, log, large rock) is dropped when
   * its collision footprint plus 0.2 m overlaps a higher-ranked solid prop
   * of the same face, so trunks never intersect rocks or each other.
   */
  function candidate3(face: Face, layer: number, i: number, j: number) {
    const p = base3(face, layer, i, j);
    if (!p || !solid(p.asset)) return p;
    const key = keyOf(face, layer, i, j);
    const known = spacedMemo.get(key);
    if (known !== undefined) return known;
    const mine = footprint[p.asset]! * p.scale;
    const c = faceCoordinates(p.up);
    let result: Placement | null = p;
    search: for (let other = 0; other < 3; other++) {
      const n = size * layers[other].density * scale,
        cellSize = 2 / n;
      const span = 4 / worldRadius;
      const i0 = Math.max(0, Math.floor((c.a - span + 1) / cellSize)),
        i1 = Math.min(n - 1, Math.floor((c.a + span + 1) / cellSize)),
        j0 = Math.max(0, Math.floor((c.b - span + 1) / cellSize)),
        j1 = Math.min(n - 1, Math.floor((c.b + span + 1) / cellSize));
      for (let jj = j0; jj <= j1; jj++)
        for (let ii = i0; ii <= i1; ii++) {
          const q = base3(face, other, ii, jj);
          if (!q || q === p || !solid(q.asset)) continue;
          const d = Math.acos(Math.min(1, dot(p.up, q.up))) * worldRadius;
          if (d >= mine + footprint[q.asset]! * q.scale + 0.2) continue;
          const wins =
            rank[q.layer]! < rank[p.layer]! || (q.layer === p.layer && (order3(q) < order3(p) || (order3(q) === order3(p) && q.id < p.id)));
          if (wins) {
            result = null;
            break search;
          }
        }
    }
    if (spacedMemo.size > 400000) spacedMemo.clear();
    spacedMemo.set(key, result);
    return result;
  }
  const candidateOf = v3 ? candidate3 : candidate;

  /** Every placement whose base lies inside a face-coordinate rectangle. */
  function within(
    face: Face,
    a0: number,
    a1: number,
    b0: number,
    b1: number,
    include: LayerName[] = layerNames,
  ) {
    const out: Placement[] = [];
    for (const p of landmarks) {
      if (!include.includes(p.layer)) continue;
      const c = faceCoordinates(p.up);
      if (c.face === face && c.a >= a0 && c.a < a1 && c.b >= b0 && c.b < b1)
        out.push(p);
    }
    for (const [index, L] of layers.entries()) {
      if (!include.includes(L.name) || (L.name === "alpine" && !v4)) continue;
      const n = size * L.density * scale,
        cellSize = 2 / n;
      const i0 = Math.max(0, Math.floor((a0 + 1) / cellSize) - 1),
        i1 = Math.min(n - 1, Math.floor((a1 + 1) / cellSize) + 1),
        j0 = Math.max(0, Math.floor((b0 + 1) / cellSize) - 1),
        j1 = Math.min(n - 1, Math.floor((b1 + 1) / cellSize) + 1);
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const p = candidateOf(face, index, i, j);
          if (!p) continue;
          const c = faceCoordinates(p.up);
          if (c.face === face && c.a >= a0 && c.a < a1 && c.b >= b0 && c.b < b1)
            out.push(p);
        }
    }
    return out;
  }
  type Proxy = { id: string; up: V; radius: number; asset: AssetId; height: number; scale: number };
  /** Solid collision proxies (trunks, logs, large rocks) near a point. */
  function obstacles(v: V, metres: number, include: LayerName[] = ["tree", "rock", "wood"]) {
    const c = faceCoordinates(v);
    const span =
      (metres + 3) / worldRadius / Math.abs(dot(v, basis(c.face).up)) ** 2;
    const result: Proxy[] = [];
    for (const p of within(
      c.face,
      c.a - span,
      c.a + span,
      c.b - span,
      c.b + span,
      include,
    ))
      proxies(p, result);
    return result;
  }
  /** The collision proxies of one placement (none for decks and decoration). */
  function proxies(p: Placement, result: Proxy[]) {
    {
      if (p.deck) return;
      if (p.asset === "log-01") {
        // Capsule along the log axis, approximated by three circles.
        const ref: V = Math.abs(p.up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
        const e = normal([
          ref[1] * p.up[2] - ref[2] * p.up[1],
          ref[2] * p.up[0] - ref[0] * p.up[2],
          ref[0] * p.up[1] - ref[1] * p.up[0],
        ]);
        const n: V = [
          p.up[1] * e[2] - p.up[2] * e[1],
          p.up[2] * e[0] - p.up[0] * e[2],
          p.up[0] * e[1] - p.up[1] * e[0],
        ];
        const ax = Math.cos(p.yaw),
          ay = Math.sin(p.yaw);
        for (const t of [-1.1, 0, 1.1]) {
          const d = (t * p.scale) / worldRadius;
          result.push({
            up: normal([
              p.up[0] + (e[0] * ax + n[0] * ay) * d,
              p.up[1] + (e[1] * ax + n[1] * ay) * d,
              p.up[2] + (e[2] * ax + n[2] * ay) * d,
            ]),
            radius: footprint["log-01"]! * p.scale,
            asset: p.asset,
            id: p.id + ":" + t,
            height: p.height,
            scale: p.scale,
          });
        }
        return;
      }
      const r = footprint[p.asset];
      if (r)
        result.push({
          id: p.id,
          up: p.up,
          radius: r * p.scale,
          asset: p.asset,
          height: p.height,
          scale: p.scale,
        });
    }
  }
  /**
   * Trees whose base lies within `metres` of a point on the point's own
   * face (M1): the same placements `obstacles(v, …, ["tree"])` returns
   * within that distance, from only the tree-layer cells that can hold
   * them. Gnomonic face coordinates stretch by at most 1/d² (d = cos of
   * the angle to the face axis), so the box below contains the disc; the
   * distance filter then keeps exactly the trees inside it.
   */
  const treeLayer = layerNames.indexOf("tree");
  /** Placement before spacing (trunks-3) or the placement itself (older rules). */
  const preOf = (face: Face, layer: number, i: number, j: number) => (v3 ? base3(face, layer, i, j) : candidate(face, layer, i, j));
  /**
   * Grid cells of a layer that can hold a base within `metres` of `v` on its
   * face: a candidate always lies inside its own cell (jitter ±0.45 cell),
   * and gnomonic coordinates stretch by at most 1/d², so cells overlapping
   * the box below hold every such base.
   */
  function cellsNear(c: { face: Face; a: number; b: number }, v: V, metres: number, layer: number) {
    const d = Math.abs(dot(v, basis(c.face).up));
    const span = (metres + 0.5) / worldRadius / (d * d);
    const n = size * layers[layer].density * scale,
      cellSize = 2 / n;
    return {
      i0: Math.max(0, Math.floor((c.a - span + 1) / cellSize)),
      i1: Math.min(n - 1, Math.floor((c.a + span + 1) / cellSize)),
      j0: Math.max(0, Math.floor((c.b - span + 1) / cellSize)),
      j1: Math.min(n - 1, Math.floor((c.b + span + 1) / cellSize)),
    };
  }
  const near = (p: Placement, face: Face, v: V, metres: number) =>
    region(p.up) === face && Math.acos(Math.min(1, dot(p.up, v))) * worldRadius <= metres;
  /**
   * Trees whose base lies within `metres` of a point on the point's own
   * face (M1): the same trees `obstacles(v, …, ["tree"])` returns within
   * that distance. Spacing (`candidate3`) runs only for bases in the disc.
   */
  function trees(v: V, metres: number) {
    const c = faceCoordinates(v);
    const { i0, i1, j0, j1 } = cellsNear(c, v, metres, treeLayer);
    const out: { id: string; up: V; asset: AssetId; height: number; scale: number }[] = [];
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const q = preOf(c.face, treeLayer, i, j);
        if (!q || q.deck || footprint[q.asset] === undefined || !near(q, c.face, v, metres)) continue;
        const p = candidateOf(c.face, treeLayer, i, j);
        if (!p) continue;
        out.push({ id: p.id, up: p.up, asset: p.asset, height: p.height, scale: p.scale });
      }
    return out;
  }
  /**
   * Collision proxies of the placements whose base lies within `metres` of
   * a point on its face (M1), in `obstacles` order: landmarks, then layers
   * in order, cells row by row. Every proxy `obstacles` returns whose base
   * is in the disc is here, in the same relative order, so the first proxy
   * meeting a distance test is the same.
   */
  function solids(v: V, metres: number, include: LayerName[] = ["tree", "rock", "wood"]) {
    const c = faceCoordinates(v);
    const result: Proxy[] = [];
    for (const p of landmarks) if (include.includes(p.layer) && near(p, c.face, v, metres)) proxies(p, result);
    for (const [index, L] of layers.entries()) {
      if (!include.includes(L.name) || (L.name === "alpine" && !v4)) continue;
      const { i0, i1, j0, j1 } = cellsNear(c, v, metres, index);
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const q = preOf(c.face, index, i, j);
          if (!q || !near(q, c.face, v, metres)) continue;
          const p = candidateOf(c.face, index, i, j);
          if (p) proxies(p, result);
        }
    }
    return result;
  }
  /**
   * Placements of the given layers whose base lies within `metres` of a
   * point on its face (Phase 12A-S2 food queries): the same placements
   * `within` returns there, from only the grid cells that can hold them.
   */
  function nearby(v: V, metres: number, include: LayerName[]) {
    const c = faceCoordinates(v);
    const out: Placement[] = [];
    for (const [index, L] of layers.entries()) {
      if (!include.includes(L.name) || (L.name === "alpine" && !v4)) continue;
      const { i0, i1, j0, j1 } = cellsNear(c, v, metres, index);
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const q = preOf(c.face, index, i, j);
          if (!q || !near(q, c.face, v, metres)) continue;
          const p = candidateOf(c.face, index, i, j);
          if (p) out.push(p);
        }
    }
    return out;
  }
  /** The grid placement with id `face:layer:i:j` under these rules, if it exists (S2). */
  function placement(id: string): Placement | undefined {
    const m = /^([NSEWFB]):([a-z]+):(\d{1,4}):(\d{1,4})$/.exec(id);
    if (!m) return;
    const index = layers.findIndex((L) => L.name === m[2]);
    if (index < 0 || (layers[index].name === "alpine" && !v4)) return;
    const n = size * layers[index].density * scale,
      i = Number(m[3]),
      j = Number(m[4]);
    if (i >= n || j >= n) return;
    const p = candidateOf(m[1] as Face, index, i, j);
    return p && p.id === id ? p : undefined;
  }
  return { within, obstacles, trees, solids, nearby, placement, relief: ground };
}

const shared = new Map<string, ReturnType<typeof flora>>();
export function sharedFlora(
  seed: number,
  worldRadius: number,
  geo: GeographyId = "fixture-1",
  terrain = "relief-1",
  rule: FloraRule = "trunks-1",
) {
  const key = seed + ":" + worldRadius + ":" + geo + ":" + reliefRuleOf(terrain) + ":" + rule;
  let f = shared.get(key);
  if (!f) shared.set(key, (f = flora(seed, worldRadius, geo, terrain, rule)));
  return f;
}
const reliefRuleOf = (t: string) => (t === "relief-3" ? "relief-3" : t === "relief-2" ? "relief-2" : "relief-1");
