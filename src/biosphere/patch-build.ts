// Pure terrain patch builder (Phase 12A.1R.2-OPT.2).
//
// The CPU half of a terrain patch, extracted from mesh.ts build() without
// Three.js, DOM, WebGL, renderer or camera state. Inputs are serialisable
// numbers; the output is plain typed arrays, so the same function runs on
// the main thread (fallback, Node, tests) and in a module Web Worker.
//
// Byte-identical to the OPT.1 builder: every arithmetic step and iteration
// order reproduces what the Three.js calls did (Vector3 normalize/cross,
// BufferGeometry.computeVertexNormals with float32 accumulation, Color in
// the linear working space). tests/fixtures/terrain-reference.json holds
// SHA-256 digests captured from the OPT.1 builder before this extraction.
//
// Presentation only: authority, collision and NPC state never read it.
import { fromFace } from "./flora";
import type { Relief, ReliefSample } from "./relief";

export type PatchFace = Parameters<typeof fromFace>[0];
/** Serialisable description of one patch: face rectangle and grid size. */
export type PatchInput = {
  face: PatchFace;
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  /** Grid cells per patch edge. */
  res: number;
  /** Planet radius in metres. */
  radius: number;
};
export type WaterArrays = {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  info: Float32Array;
  index: Uint16Array;
};
export type PatchArrays = {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  splatA: Float32Array;
  splatB: Float32Array;
  index: Uint16Array;
  water?: WaterArrays;
  /** OPT.3 render-only extension (patch-morph.ts); never set by buildPatch. */
  geomorph?: { shadeNormal: Float32Array; morph: Float32Array; morphNormal: Float32Array };
  /**
   * OPT.4 render-only packed material (patch-material.ts); never set by
   * buildPatch. With it, the builder's normal/colour/splats may be empty
   * (worker geomorph replies do not send them).
   */
  material?: {
    color: Uint16Array;
    morphColor: Uint16Array;
    splatA: Uint8Array;
    splatB: Uint8Array;
    morphSplatA: Uint8Array;
    morphSplatB: Uint8Array;
  };
  /** Terrain plus water triangles. */
  triangles: number;
  /** Relief samples taken (grid vertices). */
  samples: number;
};

/** Skirt depth in metres for a patch whose edge spans `edge` planet units. */
export const skirtDepth = (edge: number, radius: number) =>
  Math.max(0.6, edge * radius * 0.08);

/** Chord length (planet units) of the patch's a-edge at b0. */
export function patchEdge(
  face: PatchFace,
  a0: number,
  a1: number,
  b0: number,
): number {
  const p = fromFace(face, a0, b0),
    q = fromFace(face, a1, b0);
  // Vector3.distanceTo: sqrt(dx·dx + dy·dy + dz·dz).
  const dx = p[0] - q[0],
    dy = p[1] - q[1],
    dz = p[2] - q[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// ----------------------------------------------------------- colours ----
type RGB = { r: number; g: number; b: number };
/** sRGB hex to the linear working colour space, as THREE.Color(hex) does. */
const srgbToLinear = (c: number) =>
  c < 0.04045
    ? c * 0.0773993808
    : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4);
export function linearColour(hex: number): RGB {
  hex = Math.floor(hex);
  return {
    r: srgbToLinear(((hex >> 16) & 255) / 255),
    g: srgbToLinear(((hex >> 8) & 255) / 255),
    b: srgbToLinear((hex & 255) / 255),
  };
}
export const palette = {
  grassDry: 0x7d8c45,
  grassLush: 0x4e7a2f,
  forest: 0x3f4d27,
  litter: 0x5a4a31,
  sand: 0xc9b78a,
  wetSand: 0x8f8462,
  rock: 0x77716a,
  rockDark: 0x55504c,
  snow: 0xe9eef0,
  ice: 0xb9dfeb,
  heat: 0xa4683f,
  bedShallow: 0xa89a70,
  bedDeep: 0x2f4b4a,
  waterShallow: 0x3f8f8f,
  waterDeep: 0x174866,
} as const;
const C = Object.fromEntries(
  Object.entries(palette).map(([k, v]) => [k, linearColour(v)]),
) as Record<keyof typeof palette, RGB>;
const copy = (c: RGB, s: RGB) => {
  c.r = s.r;
  c.g = s.g;
  c.b = s.b;
};
const lerp = (c: RGB, s: RGB, t: number) => {
  c.r += (s.r - c.r) * t;
  c.g += (s.g - c.g) * t;
  c.b += (s.b - c.b) * t;
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function hash3(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Area-weighted vertex normals over the first `triangles·3` indices, with
 * float32 accumulation and normalisation exactly as
 * BufferGeometry.computeVertexNormals() (three r181).
 */
function vertexNormals(
  position: Float32Array,
  index: Uint16Array,
  indices: number,
): Float32Array {
  const n = new Float32Array(position.length);
  for (let t = 0; t < indices; t += 3) {
    const vA = index[t] * 3,
      vB = index[t + 1] * 3,
      vC = index[t + 2] * 3;
    const ax = position[vA],
      ay = position[vA + 1],
      az = position[vA + 2];
    const bx = position[vB],
      by = position[vB + 1],
      bz = position[vB + 2];
    const cx = position[vC],
      cy = position[vC + 1],
      cz = position[vC + 2];
    // cb = C − B; ab = A − B; cb × ab
    const cbx = cx - bx,
      cby = cy - by,
      cbz = cz - bz;
    const abx = ax - bx,
      aby = ay - by,
      abz = az - bz;
    const x = cby * abz - cbz * aby,
      y = cbz * abx - cbx * abz,
      z = cbx * aby - cby * abx;
    n[vA] = n[vA] + x;
    n[vA + 1] = n[vA + 1] + y;
    n[vA + 2] = n[vA + 2] + z;
    n[vB] = n[vB] + x;
    n[vB + 1] = n[vB + 1] + y;
    n[vB + 2] = n[vB + 2] + z;
    n[vC] = n[vC] + x;
    n[vC + 1] = n[vC + 1] + y;
    n[vC + 2] = n[vC + 2] + z;
  }
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i],
      y = n[i + 1],
      z = n[i + 2];
    const s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    n[i] = x * s;
    n[i + 1] = y * s;
    n[i + 2] = z * s;
  }
  return n;
}

/**
 * Builds one terrain patch. `lap(stage)` is called after each stage for
 * optional profiling and has no effect on the output.
 */
export function buildPatch(
  ground: Relief,
  input: PatchInput,
  lap: (stage: string) => void = () => {},
  /** OPT.4: receives the grid's relief samples (no effect on the output). */
  keep?: (samples: ReliefSample[]) => void,
): PatchArrays {
  const { face, a0, a1, b0, b1, res, radius: R } = input;
  const row = res + 1;
  const count = row * row;
  const vertices = count + res * 4;
  const position = new Float32Array(vertices * 3);
  const color = new Float32Array(vertices * 3);
  const splatA = new Float32Array(vertices * 4);
  const splatB = new Float32Array(vertices * 2);
  const heights = new Float32Array(count);
  const samples: ReliefSample[] = [];
  for (let j = 0; j <= res; j++)
    for (let i = 0; i <= res; i++) {
      const a = a0 + ((a1 - a0) * i) / res,
        b = b0 + ((b1 - b0) * j) / res;
      const v = fromFace(face, a, b);
      const s = ground.sample(v);
      const k = j * row + i;
      samples.push(s);
      heights[k] = s.height;
      const r = 1 + s.height / R;
      position[k * 3] = v[0] * r;
      position[k * 3 + 1] = v[1] * r;
      position[k * 3 + 2] = v[2] * r;
    }
  lap("build.sample");
  keep?.(samples);
  const gridIndices = res * res * 6;
  const index = new Uint16Array(gridIndices + res * 4 * 6);
  let w = 0;
  for (let j = 0; j < res; j++)
    for (let i = 0; i < res; i++) {
      const a = j * row + i,
        b = a + 1,
        c = a + row,
        d = c + 1;
      // Alternate the diagonal to avoid directional banding.
      // Counter-clockwise seen from outside the planet (outward normals).
      if ((i + j) % 2) {
        index[w++] = a;
        index[w++] = d;
        index[w++] = b;
        index[w++] = a;
        index[w++] = c;
        index[w++] = d;
      } else {
        index[w++] = a;
        index[w++] = c;
        index[w++] = b;
        index[w++] = b;
        index[w++] = c;
        index[w++] = d;
      }
    }
  lap("build.index");
  // Skirts: a lowered copy of each border hides cracks between LODs.
  const skirt = skirtDepth(patchEdge(face, a0, a1, b0), R) / R;
  let next = count;
  const border: number[][] = [
    Array.from({ length: row }, (_, i) => i),
    Array.from({ length: row }, (_, i) => i * row + res),
    Array.from({ length: row }, (_, i) => res * row + res - i),
    Array.from({ length: row }, (_, i) => (res - i) * row),
  ];
  const skirtOf = new Map<number, number>();
  for (const side of border)
    for (let k = 0; k < side.length; k++) {
      const top = side[k];
      if (!skirtOf.has(top)) {
        const x = position[top * 3],
          y = position[top * 3 + 1],
          z = position[top * 3 + 2];
        const f = 1 - skirt / Math.sqrt(x * x + y * y + z * z);
        position[next * 3] = x * f;
        position[next * 3 + 1] = y * f;
        position[next * 3 + 2] = z * f;
        skirtOf.set(top, next++);
      }
    }
  lap("build.skirt");
  // Normals from the grid triangles only; skirts copy their top vertex.
  const normal = vertexNormals(position, index, gridIndices);
  lap("build.normals");
  for (const side of border)
    for (let k = 0; k + 1 < side.length; k++) {
      const a = side[k],
        b = side[k + 1],
        sa = skirtOf.get(a)!,
        sb = skirtOf.get(b)!;
      index[w++] = a;
      index[w++] = b;
      index[w++] = sa;
      index[w++] = b;
      index[w++] = sb;
      index[w++] = sa;
    }
  for (const [top, low] of skirtOf) {
    normal[low * 3] = normal[top * 3];
    normal[low * 3 + 1] = normal[top * 3 + 1];
    normal[low * 3 + 2] = normal[top * 3 + 2];
  }
  lap("build.skirtIndex");
  // Material colours from continuous fields and the rendered slope.
  // relief-3 only (samples carry `open`): sand belongs to sea coasts, not to
  // highland lakes and rivers, and alpine meadows stay green below the
  // snow line. Other reliefs multiply by exactly 1 (byte-identical).
  const inland = (s: ReliefSample) => (s.open === undefined ? 1 : 1 - smooth(0.15, 0.5, s.height));
  const thaw = (s: ReliefSample) => (s.open ? 1 - 0.8 * s.open : 1);
  const c: RGB = { r: 0, g: 0, b: 0 };
  for (let k = 0; k < count; k++) {
    const s = samples[k];
    const px = position[k * 3],
      py = position[k * 3 + 1],
      pz = position[k * 3 + 2];
    const inv = 1 / (Math.sqrt(px * px + py * py + pz * pz) || 1);
    const rx = px * inv,
      ry = py * inv,
      rz = pz * inv;
    const dot = normal[k * 3] * rx + normal[k * 3 + 1] * ry + normal[k * 3 + 2] * rz;
    const slope = (Math.acos(Math.min(1, Math.abs(dot))) * 180) / Math.PI;
    const g = hash3(px * 900, py * 900, pz * 900);
    if (s.height < 0) {
      copy(c, C.bedShallow);
      lerp(c, C.bedDeep, smooth(0.1, 2.2, -s.height));
    } else {
      copy(c, C.grassDry);
      lerp(c, C.grassLush, smooth(0.05, 0.5, s.moisture) * 0.8 + g * 0.2);
      lerp(c, C.forest, smooth(0.2, 0.8, s.forest) * 0.7);
      lerp(c, C.litter, smooth(0.5, 0.9, s.forest) * (0.25 + 0.3 * g));
      lerp(c, C.heat, smooth(0.15, 0.7, s.heat) * 0.7);
      const beach = (1 - smooth(0.12, 0.45, s.land)) * (1 - smooth(0.15, 0.6, s.mountain)) * inland(s);
      lerp(c, s.height < 0.08 ? C.wetSand : C.sand, beach);
      // relief-3: open highlands (plateaus, valleys, meadows) stay grassy at
      // height; steep ground is rock everywhere.
      const soft = s.open ? 1 - 0.85 * s.open : 1;
      const rocky = Math.max(smooth(26, 42, slope), smooth(0.35, 0.8, s.mountain) * smooth(1.0, 2.2, s.height) * soft);
      lerp(c, g > 0.5 ? C.rock : C.rockDark, rocky * (0.75 + 0.25 * g));
      lerp(c, s.cold > 0.75 ? C.ice : C.snow, smooth(0.25, 0.7, s.cold) * thaw(s));
    }
    const shade = 0.92 + 0.16 * g;
    color[k * 3] = c.r * shade;
    color[k * 3 + 1] = c.g * shade;
    color[k * 3 + 2] = c.b * shade;
    // Splat weights: grass, soil, rock, sand | snow, wet.
    const beach = s.height >= 0 ? (1 - smooth(0.12, 0.45, s.land)) * (1 - smooth(0.15, 0.6, s.mountain)) * inland(s) : 1;
    const soft = s.open ? 1 - 0.85 * s.open : 1;
    const rock = Math.max(smooth(24, 40, slope), smooth(0.35, 0.8, s.mountain) * smooth(1.0, 2.2, s.height) * soft);
    const snow = smooth(0.25, 0.7, s.cold) * thaw(s);
    const soil = (1 - rock) * Math.max(smooth(0.5, 0.9, s.forest) * 0.8, (1 - smooth(0.0, 0.35, s.moisture)) * 0.35, smooth(16, 28, slope) * 0.6);
    const grass = Math.max(0, 1 - beach - rock - snow * 0.8) * (1 - soil * 0.5);
    splatA[k * 4] = grass;
    splatA[k * 4 + 1] = soil;
    splatA[k * 4 + 2] = rock;
    splatA[k * 4 + 3] = s.height < 0 ? 0.6 : beach;
    splatB[k * 2] = snow;
    splatB[k * 2 + 1] = s.height < 0.12 ? 1 - smooth(-0.2, 0.12, s.height) : 0;
  }
  for (const [top, low] of skirtOf) {
    color.copyWithin(low * 3, top * 3, top * 3 + 3);
    splatA.copyWithin(low * 4, top * 4, top * 4 + 4);
    splatB.copyWithin(low * 2, top * 2, top * 2 + 2);
  }
  lap("build.material");
  // relief-3: water surfaces at the authoritative river and lake levels.
  if (ground.rule === "relief-3") {
    const water = surfaceWater(samples, heights, position, res, R);
    lap("build.water");
    return {
      position,
      normal,
      color,
      splatA,
      splatB,
      index,
      water,
      triangles: index.length / 3 + (water ? water.index.length / 3 : 0),
      samples: count,
    };
  }
  // Water surface at the authoritative water level (0 m) wherever the
  // ground comes close to it.
  const waterQuads: number[] = [];
  for (let j = 0; j < res; j++)
    for (let i = 0; i < res; i++) {
      const a = j * row + i;
      // Generous coverage: opaque land hides the excess, so the visible
      // shoreline is the true terrain/water intersection at every LOD.
      if (
        heights[a] < 0.6 ||
        heights[a + 1] < 0.6 ||
        heights[a + row] < 0.6 ||
        heights[a + row + 1] < 0.6
      )
        waterQuads.push(a);
    }
  let water: WaterArrays | undefined;
  if (waterQuads.length) {
    const wp = new Float32Array(count * 3),
      wc = new Float32Array(count * 3),
      info = new Float32Array(count * 3);
    for (let k = 0; k < count; k++) {
      const x = position[k * 3],
        y = position[k * 3 + 1],
        z = position[k * 3 + 2];
      const inv = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      wp[k * 3] = x * inv;
      wp[k * 3 + 1] = y * inv;
      wp[k * 3 + 2] = z * inv;
      copy(c, C.waterShallow);
      lerp(c, C.waterDeep, smooth(0.05, 2.5, -heights[k]));
      wc[k * 3] = c.r;
      wc[k * 3 + 1] = c.g;
      wc[k * 3 + 2] = c.b;
      // Hazard class from the authoritative cell kind and depth. One-hot
      // weights interpolate cleanly across a triangle.
      const kind = samples[k].kind;
      info[k * 3] = Math.max(0, -heights[k]);
      info[k * 3 + 1] = kind === "ford" ? 1 : 0;
      info[k * 3 + 2] = kind === "deep" ? 1 : 0;
    }
    const wi = new Uint16Array(waterQuads.length * 6);
    let q = 0;
    for (const a of waterQuads) {
      wi[q++] = a;
      wi[q++] = a + row;
      wi[q++] = a + 1;
      wi[q++] = a + 1;
      wi[q++] = a + row;
      wi[q++] = a + row + 1;
    }
    water = {
      position: wp,
      normal: vertexNormals(wp, wi, wi.length),
      color: wc,
      info,
      index: wi,
    };
  }
  lap("build.water");
  return {
    position,
    normal,
    color,
    splatA,
    splatB,
    index,
    water,
    triangles: index.length / 3 + (water ? water.index.length / 3 : 0),
    samples: count,
  };
}

/**
 * relief-3 water mesh: every grid vertex near water gets a vertex on the
 * nearest water surface (river or lake level, the sea at 0). Wet vertices
 * (shoreline field < 0) sit on the surface; dry ones are pulled 0.3 m under
 * the ground, so the opaque terrain cuts the true shoreline and banks at
 * every LOD. Steep level changes (rapids, waterfalls) become steep water
 * sheets with white water from the authoritative `fall` class.
 */
function surfaceWater(
  samples: ReliefSample[],
  heights: Float32Array,
  position: Float32Array,
  res: number,
  R: number,
): WaterArrays | undefined {
  const row = res + 1,
    count = row * row;
  const quads: number[] = [];
  const near = (k: number) => samples[k].land < 0.3 || heights[k] < (samples[k].water ?? 0) + 0.6;
  for (let j = 0; j < res; j++)
    for (let i = 0; i < res; i++) {
      const a = j * row + i;
      if (near(a) || near(a + 1) || near(a + row) || near(a + row + 1)) quads.push(a);
    }
  if (!quads.length) return undefined;
  const wp = new Float32Array(count * 3),
    wc = new Float32Array(count * 3),
    info = new Float32Array(count * 3);
  const c: RGB = { r: 0, g: 0, b: 0 };
  const foam = linearColour(0xe6eeee);
  for (let k = 0; k < count; k++) {
    const s = samples[k];
    const W = s.water ?? 0;
    const wet = s.land < 0;
    const h = wet ? W : Math.min(W, heights[k] - 0.3);
    // Direction of the terrain vertex (the first `count` vertices).
    const x = position[k * 3],
      y = position[k * 3 + 1],
      z = position[k * 3 + 2];
    const r = (1 + h / R) / (Math.sqrt(x * x + y * y + z * z) || 1);
    wp[k * 3] = x * r;
    wp[k * 3 + 1] = y * r;
    wp[k * 3 + 2] = z * r;
    const depth = wet ? Math.max(0, W - heights[k]) : 0;
    copy(c, C.waterShallow);
    lerp(c, C.waterDeep, smooth(0.05, 2.5, depth));
    lerp(c, foam, 0.85 * (s.fall ?? 0));
    wc[k * 3] = c.r;
    wc[k * 3 + 1] = c.g;
    wc[k * 3 + 2] = c.b;
    info[k * 3] = depth;
    info[k * 3 + 1] = s.kind === "ford" ? 1 : 0;
    info[k * 3 + 2] = s.kind === "deep" || (s.current ?? 0) > 0.8 ? 1 : 0;
  }
  const wi = new Uint16Array(quads.length * 6);
  let q = 0;
  for (const a of quads) {
    wi[q++] = a;
    wi[q++] = a + row;
    wi[q++] = a + 1;
    wi[q++] = a + 1;
    wi[q++] = a + row;
    wi[q++] = a + row + 1;
  }
  return { position: wp, normal: vertexNormals(wp, wi, wi.length), color: wc, info, index: wi };
}

/** Every ArrayBuffer of a patch, for zero-copy postMessage transfer. */
export function patchBuffers(p: PatchArrays): ArrayBuffer[] {
  const list = [p.position, p.normal, p.color, p.splatA, p.splatB, p.index];
  if (p.water)
    list.push(
      p.water.position,
      p.water.normal,
      p.water.color,
      p.water.info,
      p.water.index,
    );
  return list.map((a) => a.buffer as ArrayBuffer);
}
