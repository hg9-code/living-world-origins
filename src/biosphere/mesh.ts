// Presentation mesh for the ecology planet (Phase 12A.1R.2).
//
// A cube-sphere quadtree over continuous face coordinates. Every patch is a
// regular vertex grid whose heights come from the headless relief, so the
// ecology cells are never drawn as polygons. Neighbouring patches share the
// same continuous function; skirts hide T-junction gaps between LOD levels.
// Builds run from a prioritised queue under a per-call time budget; queued
// work for patches that are no longer wanted is dropped. Built geometry of
// hidden patches stays in a bounded LRU cache, then is disposed.
//
// Nothing here is authoritative: collision, traversal and NPC state come from
// the simulation and the headless relief/flora modules.
import * as T from 'three';
import { faces, type SphericalWorld, type V } from '../planet/geometry';
import { modelOf } from './authority';
import { flooded } from './geography';
import { sharedFlora, fromFace, type Placement } from './flora';
import type { Library } from './library';
import { size } from './terrain';
import { terrainProfiler as P, timed } from './terrain-profiler';
import type { Lod } from '../assets/catalog';

export type TileOptions = {
  /** Milliseconds of build work per select() call; Infinity builds synchronously. */
  budget?: number;
  /** Hidden built patches kept for reuse before disposal. */
  cache?: number;
  /** Grid cells per patch edge. */
  resolution?: number;
  library?: Library;
  /** Reduced vegetation for low-power profiles. */
  sparse?: boolean;
};

type Node = {
  face: (typeof faces)[number];
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  depth: number;
  centre: T.Vector3;
  edge: number;
  mesh: T.Mesh;
  water?: T.Mesh;
  props?: T.Group;
  built: string;
  propsKey: string;
  children?: Node[];
  wanted: '' | 'leaf' | 'split';
  used: number;
  triangles: number;
  /** Profiling only: request and build times, retained buffer bytes. */
  requestedAt?: number;
  builtAt?: number;
  bytes?: number;
};

const colour = (hex: number) => new T.Color(hex);
const C = {
  grassDry: colour(0x7d8c45),
  grassLush: colour(0x4e7a2f),
  forest: colour(0x3f4d27),
  litter: colour(0x5a4a31),
  sand: colour(0xc9b78a),
  wetSand: colour(0x8f8462),
  rock: colour(0x77716a),
  rockDark: colour(0x55504c),
  snow: colour(0xe9eef0),
  ice: colour(0xb9dfeb),
  heat: colour(0xa4683f),
  bedShallow: colour(0xa89a70),
  bedDeep: colour(0x2f4b4a),
  waterShallow: colour(0x3f8f8f),
  waterDeep: colour(0x174866),
};
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function hash3(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

// Shared noise for the terrain and water shaders: value noise on world-space
// metres (non-periodic, so no visible texture tiling at any scale).
const glslNoise = `
float lwHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float lwNoise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(lwHash(i), lwHash(i+vec3(1,0,0)), f.x), mix(lwHash(i+vec3(0,1,0)), lwHash(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(lwHash(i+vec3(0,0,1)), lwHash(i+vec3(1,0,1)), f.x), mix(lwHash(i+vec3(0,1,1)), lwHash(i+vec3(1,1,1)), f.x), f.y), f.z); }
// Rotated octaves hide the axis-aligned lattice of value noise.
const mat3 lwRot = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
float lwSmooth(vec3 x){ return 0.6 * lwNoise(x) + 0.4 * lwNoise(lwRot * x + 5.3); }
float lwFbm(vec3 x){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * lwNoise(x); x = lwRot * x * 2.03 + 1.7; a *= 0.5; } return s / 0.9375; }
`;

/**
 * Biome-aware procedural PBR terrain. Per-vertex splat weights (grass, soil,
 * rock, sand; snow, wet) come from the headless relief fields; the fragment
 * shader builds each layer's albedo, roughness and bump from non-periodic
 * world-space noise at several metre scales, blends layers by height (rock
 * shows through thin soil), and fades detail with distance to avoid shimmer.
 * The vertex colour remains the regional tint.
 */
function terrainMaterial(radius: number) {
  const m = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uRadius = { value: radius };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 splatA;\nattribute vec2 splatB;\nvarying vec4 vSplatA;\nvarying vec2 vSplatB;\nvarying vec3 vSurface;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSurface = position;\nvSplatA = splatA;\nvSplatB = splatB;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uRadius;
varying vec3 vSurface;
varying vec4 vSplatA;
varying vec2 vSplatB;
${glslNoise}
float lwBump; float lwRough;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 P = vSurface * uRadius;            // metres
float dist = length(vViewPosition) * uRadius;   // view units are planet radii
float nearFade = 1.0 - smoothstep(6.0, 60.0, dist);
float midFade = 1.0 - smoothstep(40.0, 400.0, dist);
float macro = lwFbm(P * 0.07);          // ~15 m variation breaks large repetition
float mid = lwFbm(P * 0.6);             // ~1.6 m clumps
float fine = mix(0.5, lwSmooth(P * 7.0), nearFade);   // ~15 cm detail
float blade = mix(0.5, lwSmooth(lwRot * P * 26.0), nearFade);
// Layer albedo (linear) with per-layer patterning.
vec3 grassC = mix(vec3(0.16, 0.24, 0.07), vec3(0.30, 0.36, 0.12), macro);
grassC *= 0.78 + 0.3 * mid + 0.25 * (blade - 0.5);
vec3 soilC = mix(vec3(0.20, 0.14, 0.08), vec3(0.30, 0.22, 0.13), mid) * (0.85 + 0.3 * fine);
vec3 up = normalize(vSurface);
float strata = 0.5 + 0.5 * sin(dot(P, up) * 3.1 + 3.0 * lwFbm(P * 0.35));
vec3 rockC = mix(vec3(0.19, 0.19, 0.19), vec3(0.29, 0.28, 0.27), 0.6 * macro + 0.25 * strata + 0.15 * mid) * (0.92 + 0.16 * fine);
vec3 sandC = mix(vec3(0.55, 0.47, 0.31), vec3(0.66, 0.58, 0.40), mid) * (0.9 + 0.2 * fine);
vec3 snowC = vec3(0.82, 0.86, 0.9) * (0.93 + 0.07 * mid);
// Soft height-aware blend: noise only modulates the splat weights, so layer
// contacts are irregular without hard-edged spots.
vec4 wA = vSplatA * vec4(0.85 + 0.3 * blade, 0.85 + 0.3 * macro, 0.85 + 0.3 * macro, 0.9 + 0.2 * mid);
float wN = vSplatB.x * (0.85 + 0.3 * macro);
float wSum = wA.x + wA.y + wA.z + wA.w + wN + 1e-4;
wA /= wSum; wN /= wSum;
vec3 albedo = grassC * wA.x + soilC * wA.y + rockC * wA.z + sandC * wA.w + snowC * wN;
// Wet ground near water darkens.
albedo *= 1.0 - 0.35 * vSplatB.y;
// Regional tint from the vertex colour keeps biome hues continuous.
vec3 tint = diffuseColor.rgb / max(0.001, dot(diffuseColor.rgb, vec3(0.333)));
diffuseColor.rgb = mix(albedo * 1.95 * mix(vec3(1.0), tint, 0.35), diffuseColor.rgb, 1.0 - midFade);
lwRough = clamp(0.92 * wA.x + 0.96 * wA.y + (0.62 + 0.25 * fine) * wA.z + 0.88 * wA.w + 0.45 * wN - 0.4 * vSplatB.y, 0.3, 1.0);
lwBump = (blade * wA.x * 0.5 + fine * wA.y * 0.6 + fine * wA.z * 0.9 + fine * wA.w * 0.3) * nearFade;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, lwRough, midFade);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec3 dpdx = dFdx(-vViewPosition), dpdy = dFdy(-vViewPosition);
  float bx = dFdx(lwBump), by = dFdy(lwBump);
  vec3 r1 = cross(dpdy, normal), r2 = cross(normal, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (bx * r1 + by * r2);
  normal = normalize(abs(det) * normal - grad * 0.025);
}`,
      );
  };
  return m;
}

/**
 * Water: the authoritative depth and hazard class per vertex decide the look.
 * Shallow wadeable water is clear over a visible bed; fords are lighter with
 * ripples and turn dark and fast when the authoritative flood clock floods
 * them; deep water is dark and opaque; dangerous currents show foam streaks.
 * Presentation only: navigation reads depth and kind from the relief.
 */
function waterMaterial() {
  const uniforms = { uTime: { value: 0 }, uFlood: { value: 0 } };
  const m = new T.MeshStandardMaterial({
    vertexColors: true,
    transparent: true,
    roughness: 0.08,
    metalness: 0.02,
    depthWrite: false,
    // Land within centimetres of sea level wins the depth test from orbit.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 4,
  });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 info;\nvarying vec3 vInfo;\nvarying vec3 vSurface;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInfo = info;\nvSurface = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime; uniform float uFlood;
varying vec3 vInfo; varying vec3 vSurface;
${glslNoise}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float depth = vInfo.x;                 // metres below the water level
float fordW = vInfo.y;                 // 1 on an authoritative ford
float currentW = vInfo.z;              // 1 on a deep river (strong current)
float flooded = fordW * uFlood;
float danger = max(currentW, flooded);
vec3 P = vSurface * 400.0;
float ripple = lwNoise(P * 0.8 + vec3(uTime * 0.6, 0.0, uTime * 0.4));
float streak = lwNoise(vec3(P.x * 0.6, P.y * 3.0 + uTime * 2.5, P.z * 0.6));
vec3 shallow = vec3(0.24, 0.52, 0.50);
vec3 fordC = vec3(0.36, 0.62, 0.58);
vec3 deep = vec3(0.04, 0.16, 0.28);
vec3 fast = vec3(0.10, 0.20, 0.24);
vec3 col = mix(shallow, deep, smoothstep(0.3, 2.5, depth));
col = mix(col, fordC, fordW * (1.0 - uFlood));
// Water deeper than wading depth (0.5 m) darkens: visibly not walkable.
col *= 1.0 - 0.25 * smoothstep(0.4, 0.6, depth) * (1.0 - fordW);
col = mix(col, fast, danger);
col += vec3(0.75) * danger * smoothstep(0.62, 0.9, streak);           // foam streaks
col += vec3(0.5) * (1.0 - smoothstep(0.0, 0.06, depth)) * ripple;      // shore foam
col *= 0.9 + 0.2 * ripple;
diffuseColor.rgb = col;
// Fade to clear at the waterline so a coarse grid never shows a stepped
// edge; opaque with depth and in dangerous currents.
diffuseColor.a = smoothstep(0.0, 0.3, depth) * mix(0.45, 0.94, smoothstep(0.3, 1.8, depth));
diffuseColor.a = max(diffuseColor.a, 0.9 * danger * smoothstep(0.0, 0.2, depth));`,
      );
  };
  return { material: m, uniforms };
}

/** Skirt depth in metres for a patch whose edge spans `edge` planet units. */
export const skirtDepth = (edge: number, radius: number) =>
  Math.max(0.6, edge * radius * 0.08);

export function terrainTiles(world: SphericalWorld, options: TileOptions = {}) {
  const budget = options.budget ?? Infinity;
  const cacheLimit = options.cache ?? 0;
  const resolution = options.resolution ?? 24;
  let library = options.library;
  const R = world.radius;
  // Cold start: builds (or reuses) the seed's geography, relief and flora.
  const flora = timed('init.reliefFlora', () =>
    sharedFlora(world.seed, R, modelOf(world).geography),
  );
  const ground = flora.relief;
  const group = new T.Group();
  const material = terrainMaterial(R);
  const water = waterMaterial();
  let clock = 0;
  const stats = {
    builds: 0,
    buildMs: 0,
    maxBuildMs: 0,
    cancelled: 0,
    evicted: 0,
    pending: 0,
    lastLatencyMs: 0,
  };
  let pendingKeys = new Set<Node>();
  const requested = new Map<Node, number>();

  function node(
    face: Node['face'],
    a0: number,
    a1: number,
    b0: number,
    b1: number,
    depth: number,
  ): Node {
    const centre = new T.Vector3(...fromFace(face, (a0 + a1) / 2, (b0 + b1) / 2));
    const corner = new T.Vector3(...fromFace(face, a0, b0));
    const mesh = new T.Mesh(new T.BufferGeometry(), material);
    mesh.receiveShadow = true;
    mesh.userData = { face, a0, a1, b0, b1, depth };
    return {
      face,
      a0,
      a1,
      b0,
      b1,
      depth,
      centre,
      edge: corner.distanceTo(new T.Vector3(...fromFace(face, a1, b0))),
      mesh,
      built: '',
      propsKey: '',
      wanted: '',
      used: 0,
      triangles: 0,
    };
  }

  function build(n: Node, res: number) {
    const started = performance.now();
    // Profiling laps (no effect when the profiler is disabled).
    const on = P.enabled;
    let lap = started;
    const lapMark = (stage: string) => {
      if (!on) return;
      const t = performance.now();
      P.record(stage, t - lap);
      lap = t;
    };
    const row = res + 1;
    const count = row * row;
    const positions = new Float32Array((count + res * 4 * 2) * 3);
    const colors = new Float32Array(positions.length);
    const splatA = new Float32Array((positions.length / 3) * 4);
    const splatB = new Float32Array((positions.length / 3) * 2);
    const heights = new Float32Array(count);
    const samples: ReturnType<typeof ground.sample>[] = [];
    for (let j = 0; j <= res; j++)
      for (let i = 0; i <= res; i++) {
        const a = n.a0 + ((n.a1 - n.a0) * i) / res,
          b = n.b0 + ((n.b1 - n.b0) * j) / res;
        const v = fromFace(n.face, a, b);
        const s = ground.sample(v);
        const k = j * row + i;
        samples.push(s);
        heights[k] = s.height;
        const r = 1 + s.height / R;
        positions.set([v[0] * r, v[1] * r, v[2] * r], k * 3);
      }
    lapMark('build.sample');
    if (on) P.count('samples', count);
    const index: number[] = [];
    for (let j = 0; j < res; j++)
      for (let i = 0; i < res; i++) {
        const a = j * row + i,
          b = a + 1,
          c = a + row,
          d = c + 1;
        // Alternate the diagonal to avoid directional banding.
        // Counter-clockwise seen from outside the planet (outward normals).
        if ((i + j) % 2) index.push(a, d, b, a, c, d);
        else index.push(a, c, b, b, c, d);
      }
    lapMark('build.index');
    // Skirts: a lowered copy of each border hides cracks between LODs.
    const skirt = skirtDepth(n.edge, R) / R;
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
          const p = new T.Vector3().fromArray(positions, top * 3);
          p.multiplyScalar(1 - skirt / p.length());
          p.toArray(positions, next * 3);
          skirtOf.set(top, next++);
        }
      }
    lapMark('build.skirt');
    const geometry = new T.BufferGeometry();
    geometry.setAttribute(
      'position',
      new T.BufferAttribute(positions.subarray(0, next * 3), 3),
    );
    geometry.setIndex(index);
    lapMark('build.geometry');
    geometry.computeVertexNormals();
    lapMark('build.normals');
    for (const side of border)
      for (let k = 0; k + 1 < side.length; k++) {
        const a = side[k],
          b = side[k + 1],
          sa = skirtOf.get(a)!,
          sb = skirtOf.get(b)!;
        index.push(a, b, sa, b, sb, sa);
      }
    geometry.setIndex(index);
    const normals = geometry.getAttribute('normal') as T.BufferAttribute;
    for (const [top, low] of skirtOf)
      normals.setXYZ(low, normals.getX(top), normals.getY(top), normals.getZ(top));
    lapMark('build.skirtIndex');
    // Material colours from continuous fields and the rendered slope.
    const radial = new T.Vector3(),
      nrm = new T.Vector3(),
      c = new T.Color();
    for (let k = 0; k < count; k++) {
      const s = samples[k];
      radial.fromArray(positions, k * 3).normalize();
      nrm.fromBufferAttribute(normals, k);
      const slope = (Math.acos(Math.min(1, Math.abs(nrm.dot(radial)))) * 180) / Math.PI;
      const g = hash3(positions[k * 3] * 900, positions[k * 3 + 1] * 900, positions[k * 3 + 2] * 900);
      if (s.height < 0) {
        c.copy(C.bedShallow).lerp(C.bedDeep, smooth(0.1, 2.2, -s.height));
      } else {
        c.copy(C.grassDry).lerp(C.grassLush, smooth(0.05, 0.5, s.moisture) * 0.8 + g * 0.2);
        c.lerp(C.forest, smooth(0.2, 0.8, s.forest) * 0.7);
        c.lerp(C.litter, smooth(0.5, 0.9, s.forest) * (0.25 + 0.3 * g));
        c.lerp(C.heat, smooth(0.15, 0.7, s.heat) * 0.7);
        const beach = (1 - smooth(0.12, 0.45, s.land)) * (1 - smooth(0.15, 0.6, s.mountain));
        c.lerp(s.height < 0.08 ? C.wetSand : C.sand, beach);
        const rocky = Math.max(smooth(26, 42, slope), smooth(0.35, 0.8, s.mountain) * smooth(1.0, 2.2, s.height));
        c.lerp(g > 0.5 ? C.rock : C.rockDark, rocky * (0.75 + 0.25 * g));
        c.lerp(s.cold > 0.75 ? C.ice : C.snow, smooth(0.25, 0.7, s.cold));
      }
      c.multiplyScalar(0.92 + 0.16 * g);
      c.toArray(colors, k * 3);
      // Splat weights: grass, soil, rock, sand | snow, wet.
      const beach = s.height >= 0 ? (1 - smooth(0.12, 0.45, s.land)) * (1 - smooth(0.15, 0.6, s.mountain)) : 1;
      const rock = Math.max(smooth(24, 40, slope), smooth(0.35, 0.8, s.mountain) * smooth(1.0, 2.2, s.height));
      const snow = smooth(0.25, 0.7, s.cold);
      const soil = (1 - rock) * Math.max(smooth(0.5, 0.9, s.forest) * 0.8, (1 - smooth(0.0, 0.35, s.moisture)) * 0.35, smooth(16, 28, slope) * 0.6);
      const grass = Math.max(0, 1 - beach - rock - snow * 0.8) * (1 - soil * 0.5);
      splatA.set([grass, soil, rock, s.height < 0 ? 0.6 : beach], k * 4);
      splatB.set([snow, s.height < 0.12 ? 1 - smooth(-0.2, 0.12, s.height) : 0], k * 2);
    }
    for (const [top, low] of skirtOf) {
      colors.copyWithin(low * 3, top * 3, top * 3 + 3);
      splatA.copyWithin(low * 4, top * 4, top * 4 + 4);
      splatB.copyWithin(low * 2, top * 2, top * 2 + 2);
    }
    lapMark('build.material');
    geometry.setAttribute('splatA', new T.BufferAttribute(splatA.subarray(0, next * 4), 4));
    geometry.setAttribute('splatB', new T.BufferAttribute(splatB.subarray(0, next * 2), 2));
    geometry.setAttribute('color', new T.BufferAttribute(colors.subarray(0, next * 3), 3));
    geometry.computeBoundingSphere();
    n.mesh.geometry.dispose();
    n.mesh.geometry = geometry;
    n.triangles = index.length / 3;
    lapMark('build.attributes');
    // Water surface at the authoritative water level (0 m) wherever the
    // ground comes close to it.
    releaseWater(n);
    const waterIndex: number[] = [];
    for (let j = 0; j < res; j++)
      for (let i = 0; i < res; i++) {
        const a = j * row + i;
        const q = [a, a + 1, a + row, a + row + 1];
        // Generous coverage: opaque land hides the excess, so the visible
        // shoreline is the true terrain/water intersection at every LOD.
        if (q.some((k) => heights[k] < 0.6))
          waterIndex.push(q[0], q[2], q[1], q[1], q[2], q[3]);
      }
    if (waterIndex.length) {
      const wp = new Float32Array(count * 3),
        wc = new Float32Array(count * 3),
        info = new Float32Array(count * 3);
      for (let k = 0; k < count; k++) {
        const p = new T.Vector3().fromArray(positions, k * 3).normalize();
        p.toArray(wp, k * 3);
        c.copy(C.waterShallow)
          .lerp(C.waterDeep, smooth(0.05, 2.5, -heights[k]))
          .toArray(wc, k * 3);
        // Hazard class from the authoritative cell kind and depth.
        const kind = samples[k].kind,
          depth = Math.max(0, -heights[k]);
        // One-hot weights interpolate cleanly across a triangle; a class
        // index would pass through the 'ford' value between 0 and 2.
        const ford = kind === 'ford' ? 1 : 0;
        const current = kind === 'deep' ? 1 : 0;
        info.set([depth, ford, current], k * 3);
      }
      const wg = new T.BufferGeometry();
      wg.setAttribute('position', new T.BufferAttribute(wp, 3));
      wg.setAttribute('color', new T.BufferAttribute(wc, 3));
      wg.setAttribute('info', new T.BufferAttribute(info, 3));
      wg.setIndex(waterIndex);
      wg.computeVertexNormals();
      n.water = new T.Mesh(wg, water.material);
      n.water.renderOrder = 1;
      n.mesh.add(n.water);
      n.triangles += waterIndex.length / 3;
    }
    lapMark('build.water');
    const ms = performance.now() - started;
    if (on) {
      P.record('build.total', ms);
      P.record('build.total.r' + res, ms);
      // Retained CPU-side bytes: typed arrays keep their whole backing
      // buffer even when only a subarray is attached to the geometry.
      const retained = new Set<ArrayBufferLike>();
      let uploaded = 0;
      for (const g of [n.mesh.geometry, n.water?.geometry])
        if (g) {
          for (const a of Object.values(g.attributes)) {
            const arr = (a as T.BufferAttribute).array as Float32Array;
            retained.add(arr.buffer);
            uploaded += arr.byteLength;
          }
          if (g.index) {
            retained.add((g.index.array as Uint16Array).buffer);
            uploaded += (g.index.array as Uint16Array).byteLength;
          }
        }
      let bytes = 0;
      for (const b of retained) bytes += b.byteLength;
      P.bytes(bytes - (n.bytes ?? 0));
      n.bytes = bytes;
      P.record('build.bytesRetained', bytes);
      P.record('build.bytesUploaded', uploaded);
      n.builtAt = performance.now();
    }
    stats.builds++;
    stats.buildMs += ms;
    stats.maxBuildMs = Math.max(stats.maxBuildMs, ms);
  }
  function releaseWater(n: Node) {
    if (!n.water) return;
    n.mesh.remove(n.water);
    n.water.geometry.dispose();
    n.water = undefined;
  }
  function releaseProps(n: Node) {
    if (!n.props) return;
    for (const item of n.props.children) (item as T.InstancedMesh).dispose();
    n.mesh.remove(n.props);
    n.props = undefined;
    n.propsKey = '';
  }
  function release(n: Node) {
    const t = P.enabled ? performance.now() : 0;
    releaseProps(n);
    releaseWater(n);
    if (n.mesh.parent) group.remove(n.mesh);
    n.mesh.geometry.dispose();
    n.mesh.geometry = new T.BufferGeometry();
    n.built = '';
    n.triangles = 0;
    if (P.enabled) {
      P.record('dispose', performance.now() - t);
      P.bytes(-(n.bytes ?? 0));
      n.bytes = 0;
    }
  }

  // ----------------------------------------------------------- props ----
  const sink: Partial<Record<Placement['asset'], number>> = {
    'cliff-01': 0.55,
    'boulder-01': 0.3,
    'talus-01': 0.25,
    'stone-01': 0.06,
    'log-01': 0.08,
  };
  const frame = new T.Matrix4(),
    ex = new T.Vector3(),
    ey = new T.Vector3(),
    ez = new T.Vector3();
  function propsFor(n: Node, limit: number, camera: T.Vector3) {
    if (!library || n.depth < Math.max(1, limit - 1)) return '';
    const distance = camera.distanceTo(n.centre) * R;
    const finest = n.depth === limit;
    const sparse = options.sparse;
    const layers =
      finest && distance < (sparse ? 7 : 18)
        ? ['tree', 'rock', 'wood', 'shrub', 'grass']
        : finest
          ? ['tree', 'rock', 'wood', 'shrub']
          : ['tree', 'rock'];
    const lod: Lod = !finest
      ? 'low'
      : distance < (sparse ? 5 : 10)
        ? sparse
          ? 'medium'
          : 'high'
        : sparse
          ? 'low'
          : 'medium';
    return layers.join(',') + ':' + lod;
  }
  function buildProps(n: Node, key: string) {
    releaseProps(n);
    n.propsKey = key;
    if (!key || !library) return;
    const [layerList, lod] = key.split(':') as [string, Lod];
    const t0 = P.enabled ? performance.now() : 0;
    const placements = flora.within(
      n.face,
      n.a0,
      n.a1,
      n.b0,
      n.b1,
      layerList.split(',') as Placement['layer'][],
    );
    const t1 = P.enabled ? performance.now() : 0;
    if (P.enabled) P.record('props.query', t1 - t0);
    const byAsset = new Map<string, Placement[]>();
    for (const p of placements) {
      const list = byAsset.get(p.asset) ?? [];
      list.push(p);
      byAsset.set(p.asset, list);
    }
    const props = new T.Group();
    for (const [asset, list] of byAsset) {
      const assetLod: Lod = asset.startsWith('grass') || asset === 'stone-01' ? 'low' : lod;
      for (const part of library.parts(asset as Placement['asset'], assetLod)) {
        const mesh = new T.InstancedMesh(part.geometry, part.material, list.length);
        for (const [i, p] of list.entries()) {
          const up = ey.set(...p.up);
          const ref = Math.abs(p.up[1]) > 0.9 ? ex.set(1, 0, 0) : ex.set(0, 1, 0);
          const e = new T.Vector3().crossVectors(ref, up).normalize();
          const north = new T.Vector3().crossVectors(up, e);
          const x = e.multiplyScalar(Math.cos(p.yaw)).addScaledVector(north, Math.sin(p.yaw));
          ez.crossVectors(x, up);
          const scale = p.scale / R;
          frame.makeBasis(
            x.clone().multiplyScalar(scale),
            up.clone().multiplyScalar(scale),
            ez.clone().multiplyScalar(scale),
          );
          const h = p.height - (sink[p.asset] ?? 0.04) * p.scale;
          frame.setPosition(up.clone().multiplyScalar(1 + h / R));
          mesh.setMatrixAt(i, frame);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.castShadow = !asset.startsWith('grass');
        mesh.receiveShadow = true;
        props.add(mesh);
      }
    }
    n.props = props;
    n.mesh.add(props);
    if (P.enabled) {
      P.record('props.instance', performance.now() - t1);
      P.count('props.instances', placements.length);
      P.count('props.builds');
    }
  }

  // -------------------------------------------------------- quadtree ----
  const roots = faces.map((f) => node(f, -1, 1, -1, 1, 0));
  for (const r of roots) {
    build(r, resolution);
    r.built = 'r' + resolution;
    group.add(r.mesh);
  }
  function wantSplit(n: Node, camera: T.Vector3, limit: number) {
    if (n.depth >= limit) return false;
    const d = camera.distanceTo(n.centre);
    return d < n.edge * 1.9;
  }
  function mark(n: Node, camera: T.Vector3, limit: number) {
    n.used = clock;
    if (wantSplit(n, camera, limit)) {
      n.wanted = 'split';
      if (!n.children) {
        const am = (n.a0 + n.a1) / 2,
          bm = (n.b0 + n.b1) / 2;
        n.children = [
          node(n.face, n.a0, am, n.b0, bm, n.depth + 1),
          node(n.face, am, n.a1, n.b0, bm, n.depth + 1),
          node(n.face, n.a0, am, bm, n.b1, n.depth + 1),
          node(n.face, am, n.a1, bm, n.b1, n.depth + 1),
        ];
      }
      for (const c of n.children) mark(c, camera, limit);
    } else {
      n.wanted = 'leaf';
      if (n.children) for (const c of n.children) unmark(c);
    }
  }
  function unmark(n: Node) {
    n.wanted = '';
    if (n.children) for (const c of n.children) unmark(c);
  }
  // Hole-free coverage: prefer wanted detail, fall back to any built
  // descendants (coarsening) or to the nearest built ancestor (refining).
  function cover(n: Node): Node[] | null {
    if (n.wanted === 'split' && n.children) {
      const parts = n.children.map(cover);
      if (parts.every((p) => p)) return (parts as Node[][]).flat();
      return n.built ? [n] : null;
    }
    if (n.built) return [n];
    if (n.children) {
      const parts = n.children.map(cover);
      if (parts.every((p) => p)) return (parts as Node[][]).flat();
    }
    return null;
  }
  function display(n: Node, out: Node[]) {
    out.push(...(cover(n) ?? [n]));
  }
  function collect(n: Node, out: Node[]) {
    out.push(n);
    n.children?.forEach((c) => collect(c, out));
  }
  function prune(n: Node) {
    if (!n.children) return;
    for (const c of n.children) prune(c);
    if (
      n.wanted !== 'split' &&
      n.children.every((c) => !c.built && !c.children)
    )
      n.children = undefined;
  }

  function select(camera: T.Vector3, tick = 0, hierarchy = 0) {
    const t0 = P.enabled ? performance.now() : 0;
    try {
      return selectInner(camera, tick, hierarchy);
    } finally {
      if (P.enabled) P.record('select.total', performance.now() - t0);
    }
  }
  function selectInner(camera: T.Vector3, tick: number, hierarchy: number) {
    // Presentation follows the authoritative flood clock of fords.
    water.uniforms.uFlood.value = flooded(tick) ? 1 : 0;
    water.uniforms.uTime.value = performance.now() / 1000;
    clock++;
    if (!hierarchy) {
      // Legacy single-level mode: the nearest root gets a denser grid.
      const direction = camera.clone().normalize();
      const nearest = roots.reduce((a, b) =>
        a.centre.dot(direction) > b.centre.dot(direction) ? a : b,
      );
      for (const r of roots) {
        const res = r === nearest && camera.length() < 1.65 ? resolution * 2 : resolution;
        if (r.built !== 'r' + res) {
          build(r, res);
          r.built = 'r' + res;
        }
        if (!r.mesh.parent) group.add(r.mesh);
      }
      return;
    }
    const planStart = P.enabled ? performance.now() : 0;
    for (const r of roots) mark(r, camera, hierarchy);
    const shown: Node[] = [];
    for (const r of roots) display(r, shown);
    // Jobs: wanted leaves without geometry, then props for shown leaves.
    const all: Node[] = [];
    for (const r of roots) collect(r, all);
    const jobs: { n: Node; kind: 'mesh' | 'props'; key: string; d: number }[] = [];
    for (const n of all)
      if (n.wanted === 'leaf' && !n.built)
        jobs.push({ n, kind: 'mesh', key: 'r' + resolution, d: camera.distanceTo(n.centre) });
    for (const n of shown) {
      const key = propsFor(n, hierarchy, camera);
      if (key !== n.propsKey)
        jobs.push({ n, kind: 'props', key, d: camera.distanceTo(n.centre) + 0.01 });
    }
    jobs.sort((a, b) => a.d - b.d);
    if (P.enabled) {
      P.record('select.plan', performance.now() - planStart);
      P.record('queue.jobs', jobs.length);
    }
    const nextPending = new Set(jobs.filter((j) => j.kind === 'mesh').map((j) => j.n));
    for (const old of pendingKeys)
      if (!nextPending.has(old)) {
        stats.cancelled++;
        requested.delete(old);
      }
    for (const n of nextPending) if (!requested.has(n)) requested.set(n, performance.now());
    const start = performance.now();
    let done = 0;
    for (const job of jobs) {
      if (done && performance.now() - start > budget) break;
      if (job.kind === 'mesh') {
        build(job.n, resolution);
        job.n.built = job.key;
        nextPending.delete(job.n);
        const asked = requested.get(job.n);
        if (asked !== undefined) stats.lastLatencyMs = performance.now() - asked;
        if (P.enabled && asked !== undefined) {
          // Queue wait plus build of this one patch (what lastLatencyMs
          // reports for the most recent build only).
          P.record('latency.requestToBuild', performance.now() - asked);
          job.n.requestedAt = asked;
        }
        requested.delete(job.n);
      } else if (job.n.built) buildProps(job.n, job.key);
      done++;
    }
    pendingKeys = nextPending;
    stats.pending = nextPending.size;
    // Re-evaluate what can be displayed after this call's builds.
    const visible: Node[] = [];
    for (const r of roots) display(r, visible);
    const set = new Set(visible.map((n) => n.mesh));
    for (const child of [...group.children]) if (!set.has(child as T.Mesh)) group.remove(child);
    for (const n of visible) {
      n.used = clock;
      if (!n.mesh.parent) {
        group.add(n.mesh);
        if (P.enabled && n.requestedAt !== undefined) {
          P.record('latency.buildToInsert', performance.now() - (n.builtAt ?? 0));
          P.inserted(n.requestedAt);
          n.requestedAt = undefined;
        }
      }
    }
    if (P.enabled) {
      P.record('queue.pending', stats.pending);
      P.record('select.jobsDone', done);
    }
    // Bounded cache: hidden built patches (never roots) are evicted by age.
    // Ancestors on the refinement path stay: they are the fallback cover.
    const hidden = all.filter(
      (n) =>
        n.depth > 0 &&
        n.built &&
        !set.has(n.mesh) &&
        n.wanted !== 'leaf' &&
        n.wanted !== 'split',
    );
    hidden.sort((a, b) => a.used - b.used);
    // Props of hidden patches are rebuilt on demand; keep only the geometry.
    for (const n of hidden) releaseProps(n);
    while (hidden.length > cacheLimit) {
      release(hidden.shift()!);
      stats.evicted++;
    }
    for (const r of roots) prune(r);
  }

  function nodes() {
    const all: Node[] = [];
    for (const r of roots) collect(r, all);
    return all;
  }
  return {
    group,
    select,
    cells: size * size * faces.length,
    setLibrary(next: Library) {
      library = next;
    },
    stats() {
      const all = nodes();
      const shown = group.children as T.Mesh[];
      let triangles = 0,
        instances = 0;
      for (const n of all)
        if (n.mesh.parent) {
          triangles += n.triangles;
          n.props?.children.forEach((m) => {
            const im = m as T.InstancedMesh;
            instances += im.count;
            triangles += ((im.geometry.index?.count ?? 0) / 3) * im.count;
          });
        }
      return {
        ...stats,
        shown: shown.length,
        built: all.filter((n) => n.built).length,
        // Evictable hidden geometry (bounded by `cache`).
        cached: all.filter((n) => n.built && !n.mesh.parent && !n.wanted)
          .length,
        // Hidden ancestors kept as hole-free fallback cover.
        pinned: all.filter((n) => n.built && !n.mesh.parent && n.wanted)
          .length,
        triangles,
        instances,
        avgBuildMs: stats.builds ? stats.buildMs / stats.builds : 0,
      };
    },
    /** Rendered ground height (metres) along a direction: for diagnostics. */
    heightAt: (v: V) => ground.sample(v).height,
    dispose() {
      for (const n of nodes()) release(n);
      material.dispose();
      water.material.dispose();
    },
  };
}
