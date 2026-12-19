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
import { geography, type GeographyId } from "./geography";
import { relief, type ReliefSample } from "./relief";
import { adjacent, basis, decode, point, size, type Kind } from "./terrain";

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
  | "branch-01";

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
};
export type LayerName = "tree" | "rock" | "wood" | "shrub" | "grass";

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
];
export const layerNames = layers.map((l) => l.name);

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
export type FloraRule = "trunks-1" | "trunks-2";

export function flora(
  seed: number,
  worldRadius: number,
  geo: GeographyId = "fixture-1",
  terrain = "relief-1",
  rule: FloraRule = "trunks-1",
) {
  const ground = relief(seed, geo, terrain, worldRadius);
  const v2 = rule === "trunks-2";
  const scale = v2 ? floraDensity(worldRadius) : 1;
  // trunks-2: clearings around each region's resource site (geography
  // sites, e.g. continents-2), not around the face centre.
  const g = geography(seed, geo);
  const memo = new Map<string, Placement | null>();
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
    const key = face + layer + ":" + i + ":" + j;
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
      if (!include.includes(L.name)) continue;
      const n = size * L.density * scale,
        cellSize = 2 / n;
      const i0 = Math.max(0, Math.floor((a0 + 1) / cellSize) - 1),
        i1 = Math.min(n - 1, Math.floor((a1 + 1) / cellSize) + 1),
        j0 = Math.max(0, Math.floor((b0 + 1) / cellSize) - 1),
        j1 = Math.min(n - 1, Math.floor((b1 + 1) / cellSize) + 1);
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const p = candidate(face, index, i, j);
          if (!p) continue;
          const c = faceCoordinates(p.up);
          if (c.face === face && c.a >= a0 && c.a < a1 && c.b >= b0 && c.b < b1)
            out.push(p);
        }
    }
    return out;
  }
  /** Solid collision proxies (trunks, logs, large rocks) near a point. */
  function obstacles(v: V, metres: number) {
    const c = faceCoordinates(v);
    const span =
      (metres + 3) / worldRadius / Math.abs(dot(v, basis(c.face).up)) ** 2;
    const result: { id: string; up: V; radius: number; asset: AssetId }[] = [];
    for (const p of within(
      c.face,
      c.a - span,
      c.a + span,
      c.b - span,
      c.b + span,
      ["tree", "rock", "wood"],
    )) {
      if (p.deck) continue;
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
          });
        }
        continue;
      }
      const r = footprint[p.asset];
      if (r)
        result.push({
          id: p.id,
          up: p.up,
          radius: r * p.scale,
          asset: p.asset,
        });
    }
    return result;
  }
  return { within, obstacles, relief: ground };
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
const reliefRuleOf = (t: string) => (t === "relief-2" ? "relief-2" : "relief-1");
