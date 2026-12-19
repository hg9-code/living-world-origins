// Presentation mesh for the ecology planet (Phase 12A.1R.2).
//
// A cube-sphere quadtree over continuous face coordinates. Every patch is a
// regular vertex grid whose heights come from the headless relief, so the
// ecology cells are never drawn as polygons. Neighbouring patches share the
// same continuous function; skirts hide T-junction gaps between LOD levels.
// Patch geometry comes from the pure builder (patch-build.ts). With workers
// (OPT.2) it is generated off the main thread by a frame-independent,
// event-driven priority scheduler (patch-scheduler.ts) and committed to the
// scene under a per-frame budget; without workers the same queue is drained
// on the main thread under a per-call time budget. Queued work for patches
// that are no longer wanted is dropped; stale results are rejected. Built
// geometry of hidden patches stays in a bounded LRU cache, then is disposed.
// OPT.2R: prop instance matrices of shown patches go through the same queue
// (pure prop builder, prop-build.ts), so placement queries and transforms run
// in the workers too; the main thread only creates InstancedMeshes from the
// packed matrices (shared GLB geometry and materials) under the same commit
// budget. Old props stay visible until their replacement is committed.
//
// Nothing here is authoritative: collision, traversal and NPC state come from
// the simulation and the headless relief/flora modules.
import * as T from 'three';
import { faces, type SphericalWorld, type V } from '../planet/geometry';
import { modelOf } from './authority';
import { flooded } from './geography';
import { sharedFlora, fromFace, type Placement } from './flora';
import { buildProps as buildPropArrays, type PropArrays, type PropInput } from './prop-build';
import {
  buildPatch,
  patchEdge,
  skirtDepth,
  type PatchArrays,
  type PatchInput,
} from './patch-build';
import { PatchScheduler, type PatchJob, type Priority } from './patch-scheduler';
import type { Factory } from '../workers/pool';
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
  /**
   * Terrain worker pool (browser). Without it, or with count 0, patches are
   * built on the main thread under `budget` (the fallback path).
   */
  workers?: { count: number; factory: Factory; timeoutMs?: number };
  /** Worker mode: milliseconds of scene commits per select() (at least one). */
  commitBudget?: number;
  /** Worker mode: most patches committed per select(). */
  commitMax?: number;
  /** Worker mode: prefetch children of patches about to split (P3). */
  predict?: boolean;
};

type Node = {
  /** Stable patch identity: face, depth and lower corner. */
  key: string;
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
  predictedHit?: boolean;
};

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

export { skirtDepth };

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
    commits: 0,
    stale: 0,
    /** Shown patches still waiting for their current prop set (OPT.2R). */
    propsPending: 0,
  };
  const commitBudget = options.commitBudget ?? 4;
  const commitMax = options.commitMax ?? 32;
  const geographyId = modelOf(world).geography;
  // One queue for both paths: workers when available, else the main thread.
  const scheduler = new PatchScheduler({
    world: { seed: world.seed, geography: geographyId, radius: R },
    build: buildLocal,
    factory: options.workers?.factory,
    workers: options.workers?.count ?? 0,
    timeoutMs: options.workers?.timeoutMs,
    buildProps: buildPropsLocal,
    onFallback: (reason) =>
      console.warn('Terrain workers unavailable, building on the main thread:', reason),
  });
  const predict = options.predict ?? scheduler.mode === 'workers';
  const predictLimit = Math.min(16, cacheLimit);
  let predictedNow = new Set<Node>();

  function node(
    face: Node['face'],
    a0: number,
    a1: number,
    b0: number,
    b1: number,
    depth: number,
  ): Node {
    const centre = new T.Vector3(...fromFace(face, (a0 + a1) / 2, (b0 + b1) / 2));
    const mesh = new T.Mesh(new T.BufferGeometry(), material);
    mesh.receiveShadow = true;
    mesh.userData = { face, a0, a1, b0, b1, depth };
    return {
      key: face + ':' + depth + ':' + a0 + ':' + b0,
      face,
      a0,
      a1,
      b0,
      b1,
      depth,
      centre,
      edge: patchEdge(face, a0, a1, b0),
      mesh,
      built: '',
      propsKey: '',
      wanted: '',
      used: 0,
      triangles: 0,
    };
  }

  const inputOf = (n: Node, res: number): PatchInput => ({
    face: n.face,
    a0: n.a0,
    a1: n.a1,
    b0: n.b0,
    b1: n.b1,
    res,
    radius: R,
  });
  /** Main-thread build through the pure builder (fallback, roots, legacy). */
  /** Main-thread prop builder (fallback path): same pure builder. */
  function buildPropsLocal(input: PropInput): PropArrays {
    return buildPropArrays(
      flora,
      input,
      P.enabled ? (stage, ms) => P.record(stage, ms) : undefined,
    );
  }
  function buildLocal(input: PatchInput): PatchArrays {
    const started = performance.now();
    // Profiling laps (no effect when the profiler is disabled).
    const on = P.enabled;
    let lap = started;
    const arrays = buildPatch(
      ground,
      input,
      on
        ? (stage) => {
            const t = performance.now();
            P.record(stage, t - lap);
            lap = t;
          }
        : undefined,
    );
    const ms = performance.now() - started;
    if (on) {
      P.count('samples', arrays.samples);
      P.record('build.total', ms);
      P.record('build.total.r' + input.res, ms);
    }
    return arrays;
  }
  /**
   * Main-thread commit: wraps finished arrays in Three.js geometry (no
   * recomputation, no copies). GPU upload happens at the next render.
   */
  function apply(n: Node, p: PatchArrays, buildMs: number) {
    const t0 = P.enabled ? performance.now() : 0;
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(p.position, 3));
    geometry.setIndex(new T.BufferAttribute(p.index, 1));
    geometry.setAttribute('normal', new T.BufferAttribute(p.normal, 3));
    geometry.setAttribute('splatA', new T.BufferAttribute(p.splatA, 4));
    geometry.setAttribute('splatB', new T.BufferAttribute(p.splatB, 2));
    geometry.setAttribute('color', new T.BufferAttribute(p.color, 3));
    geometry.computeBoundingSphere();
    n.mesh.geometry.dispose();
    n.mesh.geometry = geometry;
    n.triangles = p.triangles;
    // Water surface at the authoritative water level (0 m) wherever the
    // ground comes close to it.
    releaseWater(n);
    if (p.water) {
      const wg = new T.BufferGeometry();
      wg.setAttribute('position', new T.BufferAttribute(p.water.position, 3));
      wg.setAttribute('color', new T.BufferAttribute(p.water.color, 3));
      wg.setAttribute('info', new T.BufferAttribute(p.water.info, 3));
      wg.setIndex(new T.BufferAttribute(p.water.index, 1));
      wg.setAttribute('normal', new T.BufferAttribute(p.water.normal, 3));
      n.water = new T.Mesh(wg, water.material);
      n.water.renderOrder = 1;
      n.mesh.add(n.water);
    }
    if (P.enabled) {
      P.record('commit.apply', performance.now() - t0);
      // Arrays are exactly sized: retained and uploaded bytes are equal.
      let bytes = 0;
      for (const g of [n.mesh.geometry, n.water?.geometry])
        if (g) {
          for (const a of Object.values(g.attributes))
            bytes += ((a as T.BufferAttribute).array as Float32Array).byteLength;
          bytes += (g.index!.array as Uint16Array).byteLength;
        }
      P.bytes(bytes - (n.bytes ?? 0));
      n.bytes = bytes;
      P.record('build.bytesRetained', bytes);
      P.record('build.bytesUploaded', bytes);
      n.builtAt = performance.now();
    }
    stats.builds++;
    stats.buildMs += buildMs;
    stats.maxBuildMs = Math.max(stats.maxBuildMs, buildMs);
  }
  function buildNow(n: Node, res: number) {
    const t = performance.now();
    const arrays = buildLocal(inputOf(n, res));
    apply(n, arrays, performance.now() - t);
    n.built = 'r' + res;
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
  function propInput(n: Node, key: string): PropInput {
    const [layerList, lod] = key.split(':') as [string, Lod];
    return {
      face: n.face,
      a0: n.a0,
      a1: n.a1,
      b0: n.b0,
      b1: n.b1,
      layers: layerList.split(',') as Placement['layer'][],
      lod,
      radius: R,
    };
  }
  /**
   * Main-thread half of props: one InstancedMesh per GLB part over shared
   * library geometry and materials, matrices copied from the packed arrays.
   */
  function commitProps(n: Node, key: string, built: PropArrays) {
    const t0 = P.enabled ? performance.now() : 0;
    releaseProps(n);
    n.propsKey = key;
    if (!library) return;
    const props = new T.Group();
    for (const g of built.groups) {
      const matrices = built.matrices.subarray(g.offset * 16, (g.offset + g.count) * 16);
      for (const part of library.parts(g.asset, g.lod)) {
        const mesh = new T.InstancedMesh(part.geometry, part.material, g.count);
        (mesh.instanceMatrix.array as Float32Array).set(matrices);
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.castShadow = !g.asset.startsWith('grass');
        mesh.receiveShadow = true;
        props.add(mesh);
      }
    }
    n.props = props;
    n.mesh.add(props);
    if (P.enabled) {
      P.record('props.commit', performance.now() - t0);
      P.count('props.instances', built.instances);
      P.count('props.builds');
    }
  }

  // -------------------------------------------------------- quadtree ----
  const roots = faces.map((f) => node(f, -1, 1, -1, 1, 0));
  // Roots are built synchronously: they are the hole-free fallback cover.
  for (const r of roots) {
    buildNow(r, resolution);
    group.add(r.mesh);
  }
  function wantSplit(n: Node, camera: T.Vector3, limit: number) {
    if (n.depth >= limit) return false;
    const d = camera.distanceTo(n.centre);
    return d < n.edge * 1.9;
  }
  function split(n: Node) {
    const am = (n.a0 + n.a1) / 2,
      bm = (n.b0 + n.b1) / 2;
    return [
      node(n.face, n.a0, am, n.b0, bm, n.depth + 1),
      node(n.face, am, n.a1, n.b0, bm, n.depth + 1),
      node(n.face, n.a0, am, bm, n.b1, n.depth + 1),
      node(n.face, am, n.a1, bm, n.b1, n.depth + 1),
    ];
  }
  /**
   * Scheduling class of a wanted leaf. P0: a sibling is already built (or
   * finished), so this patch is what keeps the refined group invisible
   * (cover() inserts siblings atomically). P1: near the camera. P2: other
   * visible detail. (P3, prediction, is assigned by the caller.)
   */
  function priorityOf(n: Node, parent: Map<Node, Node>, d: number): Priority {
    const p = parent.get(n);
    if (
      p?.wanted === 'split' &&
      p.children!.some((c) => c !== n && (c.built || scheduler.isReady(c.key)))
    )
      return 0;
    return d < n.edge * 2 ? 1 : 2;
  }
  function mark(n: Node, camera: T.Vector3, limit: number) {
    n.used = clock;
    if (wantSplit(n, camera, limit)) {
      n.wanted = 'split';
      n.children ??= split(n);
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
  function collect(n: Node, out: Node[], parent?: Map<Node, Node>) {
    out.push(n);
    n.children?.forEach((c) => {
      parent?.set(c, n);
      collect(c, out, parent);
    });
  }
  function prune(n: Node) {
    if (!n.children) return;
    for (const c of n.children) prune(c);
    if (
      n.wanted !== 'split' &&
      n.children.every(
        (c) => !c.built && !c.children && !scheduler.isPending(c.key),
      )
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
        if (r.built !== 'r' + res) buildNow(r, res);
        if (!r.mesh.parent) group.add(r.mesh);
      }
      return;
    }
    const planStart = P.enabled ? performance.now() : 0;
    for (const r of roots) mark(r, camera, hierarchy);
    // P3 prediction (worker mode): children of leaves close to splitting
    // are generated ahead of need while workers would otherwise idle.
    // Bounded: at most `predictLimit` patches, nearest parents first; built
    // predictions are kept (not evicted) while they stay predicted.
    const predicted = (predictedNow = new Set<Node>());
    if (predict && scheduler.mode === 'workers') {
      const near: { n: Node; d: number }[] = [];
      const visit = (n: Node) => {
        if (n.wanted === 'split') return n.children?.forEach(visit);
        if (n.wanted !== 'leaf' || n.depth >= hierarchy) return;
        const d = camera.distanceTo(n.centre);
        if (d < n.edge * 1.9 * 1.35) near.push({ n, d });
      };
      roots.forEach(visit);
      near.sort((a, b) => a.d - b.d);
      for (const { n } of near) {
        if (predicted.size + 4 > predictLimit) break;
        n.children ??= split(n);
        for (const c of n.children) {
          predicted.add(c);
          c.used = clock;
        }
      }
    }
    const shown: Node[] = [];
    for (const r of roots) display(r, shown);
    // Jobs: wanted leaves without geometry, then props for shown leaves.
    const all: Node[] = [];
    const parent = new Map<Node, Node>();
    for (const r of roots) collect(r, all, parent);
    const byKey = new Map(all.map((n) => [n.key, n]));
    const meshJobs: PatchJob[] = [];
    const pendingNodes = new Set<Node>();
    for (const n of all)
      if (n.wanted === 'leaf' && !n.built) {
        const d = camera.distanceTo(n.centre);
        meshJobs.push({ key: n.key, input: inputOf(n, resolution), priority: priorityOf(n, parent, d), distance: d });
        pendingNodes.add(n);
      }
    for (const n of predicted)
      if (!n.built && !pendingNodes.has(n))
        meshJobs.push({ key: n.key, input: inputOf(n, resolution), priority: 3, distance: camera.distanceTo(n.centre) });
    // Props of shown patches join the same queue (P2 near, P3 far): terrain
    // refinement (P0/P1) always ranks first. The old props stay shown until
    // the new set is committed.
    const propJobs = new Map<string, { n: Node; key: string }>();
    for (const n of shown) {
      const key = propsFor(n, hierarchy, camera);
      if (key === n.propsKey || !n.built) continue;
      if (!key) {
        releaseProps(n);
        continue;
      }
      const d = camera.distanceTo(n.centre) + 0.01;
      const jobKey = 'props:' + n.key + '|' + key;
      propJobs.set(jobKey, { n, key });
      meshJobs.push({
        key: jobKey,
        kind: 'props',
        input: propInput(n, key),
        priority: d < n.edge * 2 ? 2 : 3,
        distance: d,
      });
    }
    if (P.enabled) {
      P.record('select.plan', performance.now() - planStart);
      P.record('queue.jobs', meshJobs.length);
      P.record('queue.propJobs', propJobs.size);
    }
    // Hand the wanted set to the scheduler: drops obsolete queued work,
    // re-prioritises, and (worker mode) dispatches to idle workers at once.
    stats.cancelled += scheduler.update(meshJobs);
    const start = performance.now();
    // Main-thread mode builds under the frame budget (fallback path).
    let done = scheduler.drain(budget, start, 0);
    // Commit finished patches, P0 first. Worker results are paced by a
    // separate commit budget; main-thread builds were already budgeted.
    const commitStart = performance.now();
    let commits = 0;
    for (const r of scheduler.ready()) {
      if (
        scheduler.mode === 'workers' &&
        commits &&
        (commits >= commitMax || performance.now() - commitStart > commitBudget)
      )
        break;
      if (r.kind === 'props') {
        // Ownership: the patch is still shown, built, and wants this set.
        const job = propJobs.get(r.key);
        if (!job || !job.n.built || !r.props) {
          scheduler.reject(r.key);
          stats.stale++;
          continue;
        }
        scheduler.take(r.key);
        const now = performance.now();
        commitProps(job.n, job.key, r.props);
        commits++;
        stats.commits++;
        if (P.enabled) {
          if (r.via === 'worker') P.record('props.worker', r.buildMs);
          P.record('props.queueWait', r.dispatchedAt - r.requestedAt);
          P.record('props.commitWait', now - r.receivedAt);
          P.record('props.latency', performance.now() - r.requestedAt);
        }
        continue;
      }
      const n = byKey.get(r.key);
      // Ownership: the patch must still exist, be unbuilt and use this grid.
      if (!n || n.built || r.arrays.samples !== (resolution + 1) ** 2) {
        scheduler.reject(r.key);
        stats.stale++;
        continue;
      }
      scheduler.take(r.key);
      const now = performance.now();
      apply(n, r.arrays, r.buildMs);
      n.built = 'r' + resolution;
      n.used = clock;
      pendingNodes.delete(n);
      commits++;
      stats.commits++;
      stats.lastLatencyMs = now - r.requestedAt;
      if (P.enabled) {
        if (r.via === 'worker') {
          P.record('worker.build', r.buildMs);
          P.record('queue.wait', r.dispatchedAt - r.requestedAt);
          P.record('worker.roundTrip', r.receivedAt - r.dispatchedAt);
          P.record('worker.overhead', Math.max(0, r.receivedAt - r.dispatchedAt - r.buildMs));
          P.record('commit.wait', now - r.receivedAt);
          P.count('worker.results');
        } else P.record('queue.wait', r.dispatchedAt - r.requestedAt);
        P.record('latency.requestToBuild', r.receivedAt - r.requestedAt);
        P.count('priority.p' + r.priority);
        n.builtAt = r.receivedAt;
        // A prefetched patch was not needed yet: its later insertion is a
        // prediction hit, not request latency.
        if (r.priority === 3) n.predictedHit = true;
        else n.requestedAt = r.requestedAt;
      }
    }
    if (P.enabled) {
      P.record('commit.frame', performance.now() - commitStart);
      P.record('commit.count', commits);
      P.record('commit.deferred', scheduler.readyCount);
    }
    stats.pending = pendingNodes.size;
    let propsPending = 0;
    for (const { n, key } of propJobs.values()) if (n.propsKey !== key) propsPending++;
    stats.propsPending = propsPending;
    // Re-evaluate what can be displayed after this call's commits.
    const visible: Node[] = [];
    for (const r of roots) display(r, visible);
    const set = new Set(visible.map((n) => n.mesh));
    for (const child of [...group.children]) if (!set.has(child as T.Mesh)) group.remove(child);
    for (const n of visible) {
      n.used = clock;
      if (!n.mesh.parent) {
        group.add(n.mesh);
        if (P.enabled && n.predictedHit) {
          P.count('predict.used');
          n.predictedHit = false;
        }
        if (P.enabled && n.requestedAt !== undefined) {
          const now = performance.now();
          P.record('latency.buildToInsert', now - (n.builtAt ?? 0));
          // Sibling wait: the group is inserted when its last member is built.
          const siblings = parent.get(n)?.children;
          if (siblings) {
            const ready = Math.max(...siblings.map((c) => c.builtAt ?? 0));
            P.record('latency.buildToSiblingReady', ready - (n.builtAt ?? ready));
            P.record('latency.siblingReadyToInsert', now - ready);
          }
          P.inserted(n.requestedAt);
          n.requestedAt = undefined;
        }
      }
    }
    if (P.enabled) {
      P.record('queue.pending', stats.pending);
      P.record('select.jobsDone', done + commits);
      P.record('scheduler.queued', scheduler.queued);
      P.record('scheduler.inflight', scheduler.inflight);
    }
    // Bounded cache: hidden built patches (never roots) are evicted by age.
    // Ancestors on the refinement path stay: they are the fallback cover.
    const hidden = all.filter(
      (n) =>
        n.depth > 0 &&
        n.built &&
        !set.has(n.mesh) &&
        !predicted.has(n) &&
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
    /** Shared terrain and water materials (shader warm-up). */
    materials: { terrain: material as T.Material, water: water.material as T.Material },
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
        cached: all.filter(
          (n) => n.built && !n.mesh.parent && !n.wanted && !predictedNow.has(n),
        ).length,
        // Prefetched (P3) patches kept while predicted (≤ min(16, cache)).
        predicted: all.filter((n) => n.built && predictedNow.has(n)).length,
        // Hidden ancestors kept as hole-free fallback cover.
        pinned: all.filter((n) => n.built && !n.mesh.parent && n.wanted)
          .length,
        triangles,
        instances,
        avgBuildMs: stats.builds ? stats.buildMs / stats.builds : 0,
        // Patch generation (OPT.2): where patches are built and queue state.
        streaming: {
          mode: scheduler.mode,
          fallbackReason: scheduler.fallbackReason,
          workers: scheduler.workers,
          workersReady: scheduler.workersReady,
          utilization: scheduler.utilization(),
          queued: scheduler.queued,
          inflight: scheduler.inflight,
          ready: scheduler.readyCount,
          epoch: scheduler.epoch,
          ...scheduler.stats,
        },
      };
    },
    /** Rendered ground height (metres) along a direction: for diagnostics. */
    heightAt: (v: V) => ground.sample(v).height,
    dispose() {
      scheduler.dispose();
      for (const n of nodes()) release(n);
      material.dispose();
      water.material.dispose();
    },
  };
}
