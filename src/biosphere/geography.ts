// Versioned authoritative geography (Phase 12A.1R.2 authority migration).
//
// `fixture-1` is the original authored layout (terrain.ts `terrain()`), kept
// unchanged for legacy worlds and compatibility mode. `continents-1` is a
// deterministic procedural geography on the same 33×33 cells per face:
// irregular continents and islands from warped fBm, ridged mountain ranges
// with passes, rivers routed downhill over the cell graph to the sea, fords
// and bridges on rivers, forests by moisture and cold caps by latitude.
// A version string is part of the world model; changing the algorithm
// requires a new id (continents-2, …), never an edit of continents-1.
import { axes, dot, faces, normal, type Face, type V } from "../planet/geometry";
import { gradientNoise } from "./relief-noise";
import { adjacent, cell, locate, point, size, terrain, type Kind } from "./terrain";
import { continents3, continents3Config, continents4Config, continents5Config, type Atlas } from "./continents3";

export const geographies = ["fixture-1", "continents-1", "continents-2", "continents-3", "continents-4", "continents-5"] as const;
export type GeographyId = (typeof geographies)[number];
export type Geography = {
  id: GeographyId;
  seed: number;
  /** Authoritative class of a cell at a tick (fords flood on a clock). */
  kind(n: number, tick: number): Kind;
  /** Extra land elevation in metres from the continental field. */
  lift(n: number): number;
  /**
   * Continuous signed coastline field at any direction (> 0 land), if the
   * geography has one. Its sign agrees with the cell class at cell centres.
   */
  coast?(v: V): number;
  /**
   * River channels as centre-to-centre segments (cell → downstream cell)
   * with a half width in cell units, if the geography routes its rivers.
   * Indexed by cell: the segments that start or end in that cell.
   */
  channels?: Map<number, Channel[]>;
  /**
   * Continuous land elevation (m) and mountain weight (0–1) at a direction,
   * if the geography defines its relief continuously. Cell classes are the
   * thresholded values of the same fields at cell centres.
   */
  elevation?(v: V): { height: number; mountain: number; coast: number };
  /**
   * Resource site of a region (unit direction): where its canonical patches
   * and founding actors are anchored. The face centre for fixture-1 and
   * continents-1 (the checkpoint's legacy anchors); a deterministic land
   * site chosen from the geography for continents-2 (OPT.4).
   */
  site(face: Face): V;
  /** Cell of `site(face)`. */
  siteCell(face: Face): number;
  /**
   * Continental atlas (continents-3, OPT.4R): continent membership,
   * terrain classes, hydrology and climate per cell. Absent elsewhere.
   */
  atlas?: Atlas;
};
/** A river reach: a curve from the middle of the upstream link, through
 * the cell centre `via`, to the middle of the downstream link. */
export type Channel = {
  a: V;
  via: V;
  b: V;
  half: number;
  bed: Kind;
  /**
   * continents-4: water surface (base m) at the 9 points of the reach curve
   * (t = 0, 1/8, …, 1), never rising downstream; a waterfall drops at the
   * end of its reach. Absent on older geographies (water at sea level).
   */
  levels?: number[];
  /** continents-4: 1 waterfall, 0.5 rapids, 0 calm (end of the reach). */
  fall?: number;
  /** continents-4: upstream flow (cells) of the reach. */
  flow?: number;
};
/** continents-4 options of `riverChannels`: water levels per cell. */
export type ChannelLevels = {
  /** Extra upstream cells (lakes) whose outflow reach starts at their shore. */
  sources: Map<number, number[]>;
  /** Water surface (base m) of a cell (0 for the sea). */
  level(n: number): number;
  /** Steepness class of the reach leaving a cell. */
  fall(n: number): number;
  /** The reach ends in the sea: its water reaches sea level at the coast. */
  estuary(n: number): boolean;
};

const count = faces.length * size * size;
/** Fords flood on the same clock as the fixture (terrain.ts). */
export const flooded = (tick: number) => tick % 120 >= 75;

export const centreSite = (face: Face) => axes[face];
const centreCell = (face: Face) => cell(0, 0, face);
const fixture: Geography = {
  id: "fixture-1",
  seed: 0,
  kind: terrain,
  lift: () => 0,
  site: centreSite,
  siteCell: centreCell,
};

const cache = new Map<string, Geography>();
export function geography(seed: number, id: GeographyId): Geography {
  if (id === "fixture-1") return fixture;
  const key = id + ":" + seed;
  let g = cache.get(key);
  if (!g)
    cache.set(
      key,
      (g =
        id === "continents-3"
          ? continents3(seed)
          : id === "continents-4"
            ? continents3(seed, continents3Config, continents4Config)
            : id === "continents-5"
              ? continents3(seed, continents3Config, continents5Config)
            : continents(seed, id === "continents-2" ? 2 : 1)),
    );
  return g;
}

/**
 * Cells that host the founding actors (E, F) and every region's canonical
 * resource patches (each face centre). The checkpoint schema fixes patch
 * positions, so the continental field is lifted around them; E and F more.
 */
export const homes = faces.map((f) => cell(0, 0, f));
const homeLift = (n: number) =>
  n === cell(0, 0, "E") || n === cell(0, 0, "F") ? 0.42 : 0.3;

export function hash(...values: number[]) {
  let h = 0x9e3779b9;
  for (const v of values) {
    h ^= v | 0;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return (h >>> 0) / 4294967296;
}

const lat = (u: V) => Math.max(0, Math.abs(u[1]) - 0.8);
/**
 * Procedural continents. Version 1 (`continents-1`) is frozen. Version 2
 * (`continents-2`, OPT.4) removes every face-centre constraint: no home
 * lift, land floor, founders' valleys or dry homes. It has larger oceans
 * (sea level at the 60 % quantile), an extra very-low-frequency
 * continentality field (uneven continents, ocean-dominated hemispheres),
 * a sixth fBm octave (finer coasts, more islets) and, on a face with almost
 * no land, one island raised at the face's highest point (never at the
 * centre by rule), so every region has a land site for its resources.
 * Region resource sites are then chosen from the result (see `site`).
 */
function continents(seed: number, version: 1 | 2 = 1): Geography {
  const v2 = version === 2;
  const n1 = gradientNoise(seed * 7 + 1),
    n2 = gradientNoise(seed * 7 + 2),
    n3 = gradientNoise(seed * 7 + 3),
    n4 = gradientNoise(seed * 7 + 4),
    n5 = gradientNoise(seed * 7 + 5);
  const fbm = (
    f: ReturnType<typeof gradientNoise>,
    v: V,
    scale: number,
    octaves: number,
  ) => {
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
  const centres: V[] = [];
  for (let n = 0; n < count; n++) centres.push(point(n));
  const homeAxes = v2 ? [] : homes.map((h) => [centres[h], homeLift(h)] as const);
  /** continents-2 islands guaranteeing a land site: [axis, amplitude]. */
  const islands: [V, number][] = [];
  // Founders' valleys: mountain belts fade within about five cells of the E
  // and F homes so the founding NPCs start on open, walkable ground.
  const calm = (v: V) => {
    let c = 1;
    for (const [h, lift] of homeAxes)
      if (lift > 0.4) {
        const d = Math.acos(Math.min(1, dot(v, h)));
        c *= 1 - Math.exp(-((d / 0.2) ** 2));
      }
    return c;
  };
  // Continental field: warped fBm plus gentle uplift around the two homes.
  const field = new Float64Array(count),
    ridge = new Float64Array(count);
  const warp = (v: V) =>
    normal([
      v[0] + 0.35 * fbm(n2, v, 1.3, 3),
      v[1] + 0.35 * fbm(n3, v, 1.3, 3),
      v[2] + 0.35 * fbm(n4, v, 1.3, 3),
    ]);
  const fieldAt = (v: V, w = warp(v)) => {
    let c = v2 ? fbm(n1, w, 1.4, 6) + 0.5 * fbm(n5, v, 0.55, 2) : fbm(n1, w, 1.6, 5);
    for (const [h, lift] of homeAxes) {
      const d = Math.acos(Math.min(1, dot(v, h)));
      c += lift * Math.exp(-((d / (lift > 0.4 ? 0.36 : 0.2)) ** 2));
    }
    for (const [h, amp] of islands) {
      const d = Math.acos(Math.min(1, dot(v, h)));
      c += amp * Math.exp(-((d / 0.16) ** 2));
    }
    return c;
  };
  for (let n = 0; n < count; n++) {
    const v = centres[n];
    const w = warp(v);
    field[n] = fieldAt(v, w);
    // Ridged mountain belts.
    const r = 1 - Math.abs(fbm(n3, w, 2.4, 3) * 2);
    ridge[n] = r * r * calm(v);
  }
  // Sea level: about 52 % of the planet is ocean (60 % in continents-2).
  const sorted = Float64Array.from(field).sort();
  const sea = sorted[Math.floor(count * (v2 ? 0.6 : 0.52))];
  if (v2) {
    // A face with under 5 % land gets one island at its highest point, so
    // its region has a land site; the field (and coastline) includes it.
    const perFace = size * size;
    for (let f = 0; f < faces.length; f++) {
      let land = 0,
        top = f * perFace;
      for (let n = f * perFace; n < (f + 1) * perFace; n++) {
        if (field[n] > sea) land++;
        if (field[n] > field[top]) top = n;
      }
      if (land < perFace * 0.05) islands.push([centres[top], sea - field[top] + 0.3]);
    }
    if (islands.length)
      for (let n = 0; n < count; n++) field[n] = fieldAt(centres[n]);
  }
  // Smooth land floor around every home so the patch cells are land in
  // both the cell classes and the continuous coastline.
  const ring = (2.8 * Math.PI) / 2 / size;
  const floor = (v: V) => {
    let f = -Infinity;
    for (const [h] of homeAxes) {
      const d = Math.acos(Math.min(1, dot(v, h))) / ring;
      if (d < 1) f = Math.max(f, 0.08 * (1 - d * d));
    }
    return f;
  };
  const coastAt = (v: V, w?: V) => Math.max(fieldAt(v, w) - sea, floor(v));
  const kinds: Kind[] = new Array(count);
  const height = new Float64Array(count);
  const isHome = new Set<number>();
  if (!v2) for (const h of homes) {
    isHome.add(h);
    for (const m of adjacent(h)) {
      isHome.add(m);
      for (const k of adjacent(m)) isHome.add(k);
    }
  }
  for (let n = 0; n < count; n++) {
    const land = Math.max(field[n] - sea, floor(centres[n]));
    const inland = Math.min(1, Math.max(0, land / 0.25));
    height[n] = land + 0.55 * ridge[n] * inland;
    if (land <= 0) {
      kinds[n] = "ocean";
      continue;
    }
    const lat = Math.abs(centres[n][1]);
    const m = ridge[n] * inland;
    if (m > 0.62) kinds[n] = m > 0.8 ? "cliff" : "ridge";
    else if (m > 0.52) kinds[n] = "scree";
    else kinds[n] = "grass";
    if (lat > 0.86) kinds[n] = lat > 0.93 ? "ice" : "cold";
  }
  // Passes: lowest-noise ridge cells across each range stay walkable.
  for (let n = 0; n < count; n++)
    if (
      (kinds[n] === "ridge" || kinds[n] === "cliff") &&
      fbm(n2, centres[n], 5.5, 2) < -0.16
    )
      kinds[n] = "pass";
  // Rivers: priority-flood from the sea (fills pits so every land cell
  // drains), then accumulate flow from the highest cell downstream.
  const { down, order } = drainage(kinds, height);
  const flow = new Float64Array(count).fill(1);
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i];
    if (down[n] >= 0) flow[down[n]] += flow[n] * (0.9 + 0.2 * hash(seed, n));
  }
  const rivers: number[] = [];
  for (const n of order) {
    const k = kinds[n];
    // Homes stay dry: the founders' patches and spawn cells are land.
    if (k === "cliff" || k === "ice" || isHome.has(n)) continue;
    if (flow[n] >= 14) {
      const r = hash(seed, n, 17);
      kinds[n] = r < 0.12 ? "ford" : r < 0.16 ? "bridge" : "deep";
      rivers.push(n);
    }
  }
  // Moisture: forests near rivers and in wetter noise cells.
  for (let n = 0; n < count; n++) {
    if (kinds[n] !== "grass") continue;
    const wet = adjacent(n).some((m) =>
      ["deep", "ford", "bridge"].includes(kinds[m]),
    );
    const f = fbm(n4, centres[n], 3.2, 3) + (wet ? 0.18 : 0);
    if (f > 0.08) kinds[n] = "forest";
    else if (hash(seed, n, 29) < 0.012) kinds[n] = "rock";
  }
  // Homes: founding actors and patches stand on open land (never ocean).
  // continents-2 has no homes: sites are chosen from the geography below.
  for (const n of isHome)
    if (kinds[n] !== "grass" && kinds[n] !== "forest") kinds[n] = "grass";
  if (!v2) for (const h of homes) kinds[h] = "grass";
  const channels = riverChannels(seed, rivers, down, flow, kinds, centres);
  const lift = new Float64Array(count);
  for (let n = 0; n < count; n++)
    lift[n] =
      kinds[n] === "ocean"
        ? 0
        : Math.min(2.2, Math.max(0, (field[n] - sea) * 5));
  const siteCells = v2 ? faces.map((f) => chooseSite(f, kinds, centres)) : [];
  return {
    id: v2 ? "continents-2" : "continents-1",
    seed,
    site: v2 ? (f) => centres[siteCells[faces.indexOf(f)]] : centreSite,
    siteCell: v2 ? (f) => siteCells[faces.indexOf(f)] : centreCell,
    kind: (n, tick) =>
      kinds[n] === "ford" && flooded(tick) ? "deep" : kinds[n],
    lift: (n) => lift[n],
    coast: (v) => coastAt(normal(v)),
    channels,
    elevation: (v) => {
      const u = normal(v);
      const w = warp(u);
      const c = coastAt(u, w);
      const inland = Math.min(1, Math.max(0, c / 0.25));
      const r = 1 - Math.abs(fbm(n3, w, 2.4, 3) * 2);
      const m = r * r * inland * calm(u);
      const mountain = Math.min(1, Math.max(0, (m - 0.4) / 0.45));
      // Passes: the same low-noise bands that make 'pass' cells walkable.
      const pass = Math.min(1, Math.max(0, (-0.1 - fbm(n2, u, 5.5, 2)) / 0.1));
      const peak = mountain * mountain * (3 - 2 * mountain);
      return {
        height:
          0.3 +
          Math.min(1.2, Math.max(0, c * 4)) +
          peak * (2.4 - 1.6 * pass) +
          0.4 * lat(u),
        mountain: peak * (1 - 0.5 * pass),
        coast: c,
      };
    },
  };
}

/**
 * Priority-flood drainage from the coast (fills pits so every land cell
 * drains): `down[n]` is the downstream cell of each land cell (-1 for
 * ocean), `order` lists land cells from the coast inland. Deterministic:
 * ties break by cell index. Shared by continents-1/2/3.
 */
export function drainage(kinds: Kind[], height: Float64Array) {
  const down = new Int32Array(count).fill(-1);
  const visited = new Uint8Array(count);
  const heap: [number, number][] = [];
  const push = (h: number, n: number) => {
    heap.push([h, n]);
    let i = heap.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (
        heap[j][0] < heap[i][0] ||
        (heap[j][0] === heap[i][0] && heap[j][1] <= heap[i][1])
      )
        break;
      [heap[i], heap[j]] = [heap[j], heap[i]];
      i = j;
    }
  };
  const pop = () => {
    const top = heap[0],
      last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        const less = (x: number, y: number) =>
          heap[x][0] < heap[y][0] ||
          (heap[x][0] === heap[y][0] && heap[x][1] < heap[y][1]);
        if (l < heap.length && less(l, m)) m = l;
        if (r < heap.length && less(r, m)) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  for (let n = 0; n < count; n++)
    if (kinds[n] === "ocean" && adjacent(n).some((m) => kinds[m] !== "ocean")) {
      visited[n] = 1;
      push(height[n], n);
    }
  const order: number[] = [];
  while (heap.length) {
    const [h, n] = pop();
    for (const m of adjacent(n)) {
      if (visited[m] || kinds[m] === "ocean") continue;
      visited[m] = 1;
      down[m] = n;
      order.push(m);
      push(Math.max(h + 1e-4, height[m]), m);
    }
  }
  return { down, order };
}

/**
 * River reaches as smooth curves through cell centres, indexed by cell
 * (see `Channel`). Shared by continents-1/2/3.
 */
export function riverChannels(
  seed: number,
  rivers: number[],
  down: Int32Array,
  flow: Float64Array,
  kinds: Kind[],
  centres: V[],
  levels?: ChannelLevels,
) {
  // River reaches: smooth curves through cell centres, joined at the middle
  // of each link, so channels meander instead of following the cell grid.
  const channels = new Map<number, Channel[]>();
  // Link midpoints shift sideways by up to ±0.35 cell (deterministic per
  // link), so consecutive reaches bend; each curve still passes its centre.
  const cellAngle = Math.PI / 2 / size;
  const mid = (a: V, b: V, from: number, to: number) => {
    const m = normal([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
    const d: V = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const side = normal([
      d[1] * m[2] - d[2] * m[1],
      d[2] * m[0] - d[0] * m[2],
      d[0] * m[1] - d[1] * m[0],
    ]);
    const k =
      (hash(seed, Math.min(from, to), Math.max(from, to), 41) - 0.5) *
      0.7 *
      cellAngle;
    return normal([m[0] + side[0] * k, m[1] + side[1] * k, m[2] + side[2] * k]);
  };
  const upstream = new Map<number, number[]>();
  for (const n of rivers) {
    const list = upstream.get(down[n]);
    if (list) list.push(n);
    else upstream.set(down[n], [n]);
  }
  if (levels)
    for (const [n, lakes] of levels.sources) upstream.set(n, [...(upstream.get(n) ?? []), ...lakes]);
  /** Water surface at the middle of the link from → to (continents-4). */
  const link = (from: number, to: number) => {
    const L = levels!;
    if (L.estuary(from) && kinds[to] === "ocean") return 0;
    // A waterfall drops at the end of its reach: the link is at the foot.
    if (L.fall(from) === 1) return L.level(to);
    return (L.level(from) + L.level(to)) / 2;
  };
  for (const n of rivers) {
    const c = centres[n];
    const half = Math.min(0.45, 0.26 + 0.05 * Math.sqrt(flow[n] / 14));
    const b = mid(c, centres[down[n]], n, down[n]);
    const ups = upstream.get(n) ?? [];
    const starts = ups.length ? ups.map((u) => mid(centres[u], c, u, n)) : [c];
    for (const [i, a] of starts.entries()) {
      const reach: Channel = { a, via: c, b, half, bed: kinds[n] };
      if (levels) {
        const lv = levels.level(n),
          la = ups.length ? link(ups[i], n) : lv,
          lb = link(n, down[n]),
          fall = levels.fall(n);
        reach.levels = Array.from({ length: 9 }, (_, k) => {
          const t = k / 8;
          if (t <= 0.5) return la + (lv - la) * (t / 0.5);
          // A waterfall keeps its pool level to 80 % of the half-reach, then
          // drops steeply; rapids and calm reaches descend evenly.
          const q = (t - 0.5) / 0.5;
          const shape = fall === 1 ? Math.max(0, (q - 0.8) / 0.2) : q;
          return lv + (lb - lv) * shape;
        });
        reach.fall = fall;
        reach.flow = flow[n];
      }
      for (const m of [n, down[n], ...adjacent(n)]) {
        const list = channels.get(m);
        if (list) list.push(reach);
        else channels.set(m, [reach]);
      }
    }
  }
  return channels;
}

/**
 * Resource site of a continents-2 region (deterministic). The open land
 * cell of the face nearest its centre whose ring of `r` cells is all open
 * land (grass or forest), trying r = 3, 2, 1, 0; ties by cell index. Rock
 * cells (landmark boulders) are kept 3 cells away when possible, outside
 * the 4.5 m resource clearing at R = 32. Patches
 * (2–3 m from the site) and founders then stand on dry, walkable ground at
 * R = 32 (cells 1.5 m) and larger radii. The face's land guarantee makes
 * r = 0 always possible.
 */
export function chooseSite(face: Face, kinds: Kind[], centres: V[]): number {
  const open = (k: Kind) => k === "grass" || k === "forest";
  const perFace = size * size,
    first = faces.indexOf(face) * perFace;
  const centre = axes[face];
  // [open ring, rock-free ring]
  const tiers: [number, number][] = [[3, 3], [2, 3], [2, 2], [1, 1], [0, 0]];
  for (const [r, free] of tiers) {
    let best = -1,
      bestD = Infinity;
    for (let n = first; n < first + perFace; n++) {
      if (!open(kinds[n])) continue;
      let ok = true;
      for (let dy = -free; dy <= free && ok; dy++)
        for (let dx = -free; dx <= free && ok; dx++) {
          const k = kinds[locate(point(n, dx, dy))];
          if (k === "rock" || (Math.abs(dx) <= r && Math.abs(dy) <= r && !open(k))) ok = false;
        }
      if (!ok) continue;
      const d = Math.acos(Math.min(1, dot(centres[n], centre)));
      if (d < bestD - 1e-12) {
        best = n;
        bestD = d;
      }
    }
    if (best >= 0) return best;
  }
  throw Error("continents-2: no land site on face " + face);
}

export type Landmark = {
  name: "coast" | "river" | "bridge" | "pass" | "forest" | "ridge";
  /** Land cell to stand on, and the feature cell to look at. */
  stand: number;
  look: number;
};
/**
 * Nearest viewpoint of each feature to a start cell, by breadth-first search
 * over the cell graph (deterministic). Used by the demo and visual checks so
 * the same views exist in every geography version.
 */
export function landmarks(g: Geography, start = g.siteCell("E")): Landmark[] {
  const want: Record<Landmark["name"], (k: Kind) => boolean> = {
    coast: (k) => k === "ocean",
    river: (k) => k === "deep" || k === "ford",
    bridge: (k) => k === "bridge",
    pass: (k) => k === "pass",
    forest: (k) => k === "forest",
    ridge: (k) => k === "ridge" || k === "cliff",
  };
  const land = (k: Kind) =>
    ["grass", "forest", "scree", "pass", "cold"].includes(k);
  const found = new Map<Landmark["name"], Landmark>();
  const seen = new Set([start]);
  let layer = [start];
  while (layer.length && found.size < 6) {
    const next: number[] = [];
    for (const n of layer) {
      const k = g.kind(n, 0);
      if (land(k))
        for (const m of adjacent(n))
          for (const name of Object.keys(want) as Landmark["name"][])
            if (!found.has(name) && want[name](g.kind(m, 0)) && m !== n)
              found.set(name, { name, stand: n, look: m });
      for (const m of adjacent(n))
        if (!seen.has(m)) {
          seen.add(m);
          next.push(m);
        }
    }
    layer = next;
  }
  return [...found.values()];
}
