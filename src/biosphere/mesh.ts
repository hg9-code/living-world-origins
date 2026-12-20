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
import { floraOf, modelOf } from './authority';
import { flooded } from './geography';
import { floraRuleOf, fromFace, faceCoordinates, type Placement } from './flora';
import { buildMorph, nestedIndex } from './patch-morph';
import { buildMaterial } from './patch-material';
import type { ReliefSample } from './relief';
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
  /**
   * OPT.3 geomorphing and edge stitching (render geometry only; default on).
   * Off: patches swap instantly, as before OPT.3.
   */
  geomorph?: boolean;
  /** Duration of one refine or merge morph. */
  morphMs?: number;
  /**
   * Split when a patch edge projects to more than `splitPx` pixels; stay
   * split until it falls below splitPx / mergeFactor (hysteresis).
   */
  splitPx?: number;
  mergeFactor?: number;
  /** Clock for morph animation (tests). */
  now?: () => number;
};
/**
 * Radius-aware quadtree depth (OPT.4): ground vertex spacing stays about
 * 0.13 m (high) / 0.4 m (low tier) at R = 32 and about 0.26 m / 1 m on the
 * larger presets, instead of growing with the radius at a fixed depth 4
 * (R = 512: 2.1 m). Each extra level adds a bounded ring of patches.
 */
export function lodDepth(radius: number, tier: 'high' | 'low' = 'high') {
  const table: Record<number, [number, number]> = { 32: [4, 3], 128: [5, 4], 512: [7, 5] };
  const row = table[radius] ?? [Math.max(4, Math.round(4 + Math.log2(radius / 32) * 0.75)), 3];
  return tier === 'high' ? row[0] : row[1];
}
/** Projection scale of the reference view: 800 px tall, 42° vertical fov. */
export const referenceScale = 800 / (2 * Math.tan((42 * Math.PI) / 360));
export type LodView = { height: number; fov: number };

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
  /** Fruit parts of edible bushes with their built matrices (S2 depleted-state display). */
  fruit?: { mesh: T.InstancedMesh; matrices: Float32Array }[];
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
  /** OPT.3: 0 own shape … 1 parent shape (render only). */
  morph: number;
  /** Per-side odd-vertex factor (b0, a1, b1, a0); see patch-morph.ts. */
  side: [number, number, number, number];
  /** Own material while morphing or stitched (shares the GL program). */
  own?: T.MeshStandardMaterial;
  up?: Node;
  /** OPT.4: face coordinates just across each side (static per patch). */
  probe?: { face: (typeof faces)[number]; a: number; b: number }[];
  /** OPT.4: last distance-only decision of mark() (incremental balance). */
  nat?: '' | 'leaf' | 'split';
  /** OPT.4: shown neighbour across each side, valid for shown set `nbGen`. */
  nb?: (Node | null)[];
  nbGen?: number;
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
type MorphState = { uMorph: { value: number }; uSide: { value: T.Vector4 } };
const morphState = (): MorphState => ({
  uMorph: { value: 0 },
  uSide: { value: new T.Vector4() },
});
function terrainMaterial(radius: number, state: MorphState = morphState()) {
  const m = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uRadius = { value: radius };
    // OPT.3 geomorph: per-material morph factor and coarser-neighbour sides
    // (a shared MeshStandardMaterial only uploads uniforms on a material
    // switch, so patches in different morph states use different materials
    // that share one GL program).
    shader.uniforms.uMorph = state.uMorph;
    shader.uniforms.uSide = state.uSide;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 splatA;\nattribute vec2 splatB;\nattribute vec4 morph;\nattribute vec3 morphNormal;\nattribute vec3 morphColor;\nattribute vec4 morphSplatA;\nattribute vec2 morphSplatB;\nuniform float uMorph;\nuniform vec4 uSide;\nvarying vec4 vSplatA;\nvarying vec2 vSplatB;\nvarying vec3 vSurface;',
      )
      .replace(
        '#include <color_vertex>',
        // Odd border vertices follow their side's factor (1 next to a coarser
        // neighbour: they lie on its edge; a morphing same-level neighbour:
        // both sides use the larger factor, so the shared edge matches).
        // OPT.4: colour and splats morph with the same factor.
        'int lwBits = int(morph.w + 0.5);\nfloat lwMorph = uMorph;\nif (lwBits != 0) lwMorph = max(lwMorph, (lwBits & 1) != 0 ? uSide.x : (lwBits & 2) != 0 ? uSide.y : (lwBits & 4) != 0 ? uSide.z : uSide.w);\n#include <color_vertex>\n#ifdef USE_COLOR\nvColor = mix(color, morphColor, lwMorph);\n#endif',
      )
      .replace(
        '#include <beginnormal_vertex>',
        'vec3 objectNormal = lwMorph > 0.0 ? normalize(mix(normal, morphNormal, lwMorph)) : normal;',
      )
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = lwMorph > 0.0 ? mix(position, morph.xyz, lwMorph) : position;\nvSurface = transformed;\nvSplatA = mix(splatA, morphSplatA, lwMorph);\nvSplatB = mix(splatB, morphSplatB, lwMorph);',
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
  m.customProgramCacheKey = () => 'lw-terrain-opt4';
  m.userData.morphState = state;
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
  const flora = timed('init.reliefFlora', () => floraOf(world));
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
    /** OPT.3: shown patches morphing / stitched to a coarser neighbour. */
    morphing: 0,
    stitched: 0,
    refineMorphs: 0,
    mergeMorphs: 0,
  };
  const commitBudget = options.commitBudget ?? 4;
  const commitMax = options.commitMax ?? 32;
  const geographyId = modelOf(world).geography;
  // One queue for both paths: workers when available, else the main thread.
  const rules = modelOf(world);
  const scheduler = new PatchScheduler({
    world: {
      seed: world.seed,
      geography: geographyId,
      terrain: rules.terrain,
      collision:
        floraRuleOf(rules.collision),
      radius: R,
    },
    render: (options.geomorph ?? true) ? 'geomorph' : 'full',
    build: buildLocal,
    factory: options.workers?.factory,
    workers: options.workers?.count ?? 0,
    timeoutMs: options.workers?.timeoutMs,
    buildProps: buildPropsLocal,
    onFallback: (reason) =>
      console.warn('Terrain workers unavailable, building on the main thread:', reason),
  });
  const predict = options.predict ?? scheduler.mode === 'workers';
  // OPT.3 LOD: screen-space split threshold with merge hysteresis.
  const geomorph = options.geomorph ?? true;
  const morphMs = Math.max(1, options.morphMs ?? 350);
  const mergeFactor = Math.max(1, options.mergeFactor ?? 1.25);
  // Distance factor at the reference view: split when d < edge * splitFactor
  // (1.9 ≙ ~548 px for the reference 800 px / 42° view, as before OPT.3).
  const splitFactor = options.splitPx ? referenceScale / options.splitPx : 1.9;
  let viewScale = 1;
  const now = options.now ?? (() => performance.now());
  let lastMorphAt = -1;
  /** Merging patches and their morph rate (levels still to collapse). */
  const mergingNow = new Map<Node, number>();
  const mergeChain = new Set<Node>();
  const mergeNeeds = new Set<Node>();
  const mergeTargets = new Set<Node>();
  /** Shown parents whose children are ready: settle 3× faster. */
  const settling = new Set<Node>();
  const clearMerge = () => {
    mergingNow.clear();
    mergeChain.clear();
    mergeNeeds.clear();
    mergeTargets.clear();
    settling.clear();
    settleLevels.clear();
  };
  const rootOf = new Map<string, Node>();
  const nested = new Map<number, Uint16Array>();
  // OPT.4 incremental LOD state. `wantedDirty`: a distance decision changed
  // since the last 2:1 balance; `forced`: the splits that balance added, in
  // order, replayed while nothing changed. `shownGen` advances whenever the
  // displayed set changes; cached neighbours are valid for one generation.
  let wantedDirty = true;
  let forced: Node[] = [];
  let shownGen = 0;
  /** Settling parents with the levels still to step below them. */
  const settleLevels = new Map<Node, number>();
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
      morph: 0,
      side: [0, 0, 0, 0],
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
    let samples: ReliefSample[] = [];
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
      (s) => (samples = s),
    );
    if (geomorph) {
      const m0 = on ? performance.now() : 0;
      arrays.geomorph = buildMorph(ground, input, arrays);
      if (on) P.record('build.morph', performance.now() - m0);
      const t1 = on ? performance.now() : 0;
      arrays.material = buildMaterial(ground, input, samples);
      if (on) P.record('build.materialLevel', performance.now() - t1);
    }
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
    // Geomorph: the nested-phase render index (one shared array per grid
    // size; each geometry still gets its own GPU buffer).
    let index = p.index;
    if (geomorph && p.geomorph) {
      const res = Math.round(Math.sqrt(p.samples)) - 1;
      let shared = nested.get(res);
      if (!shared) nested.set(res, (shared = nestedIndex(res, p.index)));
      index = shared;
    }
    geometry.setIndex(new T.BufferAttribute(index, 1));
    // OPT.3: seam-continuous shading normals and parent-surface targets.
    // OPT.4: level-independent packed material with parent targets. With
    // geomorph off, the builder's own arrays (targets = own values).
    const g = geomorph && p.geomorph ? p.geomorph : identityMorph(p);
    geometry.setAttribute('normal', new T.BufferAttribute(g.shadeNormal, 3));
    geometry.setAttribute('morph', new T.BufferAttribute(g.morph, 4));
    geometry.setAttribute('morphNormal', new T.BufferAttribute(g.morphNormal, 3));
    const m = geomorph && p.material;
    if (m) {
      geometry.setAttribute('color', new T.BufferAttribute(m.color, 3, true));
      geometry.setAttribute('splatA', new T.BufferAttribute(m.splatA, 4, true));
      geometry.setAttribute('splatB', new T.BufferAttribute(m.splatB, 2, true));
      geometry.setAttribute('morphColor', new T.BufferAttribute(m.morphColor, 3, true));
      geometry.setAttribute('morphSplatA', new T.BufferAttribute(m.morphSplatA, 4, true));
      geometry.setAttribute('morphSplatB', new T.BufferAttribute(m.morphSplatB, 2, true));
    } else {
      geometry.setAttribute('color', new T.BufferAttribute(p.color, 3));
      geometry.setAttribute('splatA', new T.BufferAttribute(p.splatA, 4));
      geometry.setAttribute('splatB', new T.BufferAttribute(p.splatB, 2));
      geometry.setAttribute('morphColor', geometry.getAttribute('color'));
      geometry.setAttribute('morphSplatA', geometry.getAttribute('splatA'));
      geometry.setAttribute('morphSplatB', geometry.getAttribute('splatB'));
    }
    geometry.computeBoundingSphere();
    // Cover the parent shape too (the morphed surface lies between both):
    // the morph target never leaves the parent's triangles, which lie within
    // a quarter edge of this patch's own surface.
    if (geomorph && n.depth > 0) geometry.boundingSphere!.radius += n.edge * 0.25;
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
          // Shared arrays (identity material targets) count once.
          const arrays = new Set(Object.values(g.attributes).map((a) => (a as T.BufferAttribute).array));
          for (const a of arrays) bytes += (a as Float32Array).byteLength;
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
  /** Geomorph disabled: own shape everywhere, builder normals (pre-OPT.3). */
  function identityMorph(p: PatchArrays) {
    const n = p.position.length / 3;
    const morph = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      morph[i * 4] = p.position[i * 3];
      morph[i * 4 + 1] = p.position[i * 3 + 1];
      morph[i * 4 + 2] = p.position[i * 3 + 2];
    }
    return { shadeNormal: p.normal, morph, morphNormal: p.normal };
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
    n.fruit = undefined;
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
    n.morph = 0;
    n.mesh.material = material;
    n.own?.dispose();
    n.own = undefined;
    if (P.enabled) {
      P.record('dispose', performance.now() - t);
      P.bytes(-(n.bytes ?? 0));
      n.bytes = 0;
    }
  }

  // ----------------------------------------------------------- props ----
  // Alpine vegetation exists only under trunks-4 (M1); older worlds keep
  // their exact prop requests.
  const alpineLayer = floraRuleOf(rules.collision) === 'trunks-4' ? ['alpine'] : [];
  function propsFor(n: Node, limit: number, camera: T.Vector3) {
    if (!library || n.depth < Math.max(1, limit - 1)) return '';
    const distance = camera.distanceTo(n.centre) * R;
    const finest = n.depth === limit;
    const sparse = options.sparse;
    const layers =
      finest && distance < (sparse ? 7 : 18)
        ? ['tree', 'rock', 'wood', 'shrub', 'grass', ...alpineLayer]
        : finest
          ? ['tree', 'rock', 'wood', 'shrub', ...alpineLayer]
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
  /**
   * Natural8 (S2): positions (unit vectors) of edible bushes the host
   * reports as harvested bare. Presentation only: the fruit part of those
   * instances is drawn with a zero matrix; quantities, collisions and LOD
   * selection are untouched, and a rebuilt patch applies the same state.
   */
  let bare: number[][] = [];
  function hideFruit(mesh: T.InstancedMesh, built: Float32Array) {
    const out = mesh.instanceMatrix.array as Float32Array;
    out.set(built);
    if (!bare.length) return;
    for (let i = 0; i < mesh.count; i++) {
      const o = i * 16,
        x = built[o + 12],
        y = built[o + 13],
        z = built[o + 14],
        l = Math.hypot(x, y, z);
      for (const b of bare)
        if (Math.abs(x / l - b[0]) < 2e-6 && Math.abs(y / l - b[1]) < 2e-6 && Math.abs(z / l - b[2]) < 2e-6) {
          out.fill(0, o, o + 15);
          out[o + 15] = 1;
          break;
        }
    }
  }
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
        if (g.asset === 'berry-01' && part.material.name === 'Fruit') {
          (n.fruit ??= []).push({ mesh, matrices });
          hideFruit(mesh, matrices);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        // Grass, flowers and cushion plants are too low to cast useful shadows.
        mesh.castShadow = !/^(grass|flower|cushion)/.test(g.asset);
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
  for (const r of roots) rootOf.set(r.face, r);
  // Roots are built synchronously: they are the hole-free fallback cover.
  for (const r of roots) {
    buildNow(r, resolution);
    group.add(r.mesh);
  }
  /**
   * Split test on projected size: a patch splits when its edge would span
   * more than `splitPx` pixels and, once split, stays split until it spans
   * less than splitPx / mergeFactor (hysteresis: no split/merge oscillation
   * when the camera hovers at a threshold).
   */
  const splitDistance = (n: Node) => n.edge * splitFactor * viewScale;
  function wantSplit(n: Node, camera: T.Vector3, limit: number) {
    if (n.depth >= limit) return false;
    const d = camera.distanceTo(n.centre);
    return d < splitDistance(n) * (n.wanted === 'split' ? mergeFactor : 1);
  }
  function split(n: Node) {
    const am = (n.a0 + n.a1) / 2,
      bm = (n.b0 + n.b1) / 2;
    const children = [
      node(n.face, n.a0, am, n.b0, bm, n.depth + 1),
      node(n.face, am, n.a1, n.b0, bm, n.depth + 1),
      node(n.face, n.a0, am, bm, n.b1, n.depth + 1),
      node(n.face, am, n.a1, bm, n.b1, n.depth + 1),
    ];
    for (const c of children) c.up = n;
    return children;
  }
  /**
   * Scheduling class of a wanted leaf. P0: a sibling is already built (or
   * finished), so this patch is what keeps the refined group invisible
   * (cover() inserts siblings atomically). P1: near the camera. P2: other
   * visible detail. (P3, prediction, is assigned by the caller.)
   */
  function priorityOf(n: Node, parent: Map<Node, Node>, d: number): Priority {
    const p = parent.get(n);
    // OPT.4 stepped refinement: a leaf two or more levels below what is
    // shown cannot be inserted before the levels above it are, so the
    // intermediate parents (P0/P1, below) are built first.
    if (geomorph && gapBelowShown(n) > 1) return 2;
    if (
      p?.wanted === 'split' &&
      p.children!.some((c) => c !== n && (c.built || scheduler.isReady(c.key)))
    )
      return 0;
    return d < n.edge * 2 ? 1 : 2;
  }
  function mark(n: Node, camera: T.Vector3, limit: number) {
    n.used = clock;
    const want = wantSplit(n, camera, limit) ? 'split' : 'leaf';
    if (n.nat !== want) {
      n.nat = want;
      wantedDirty = true;
    }
    if (want === 'split') {
      n.wanted = 'split';
      n.children ??= split(n);
      for (const c of n.children) mark(c, camera, limit);
    } else {
      n.wanted = 'leaf';
      if (n.children) for (const c of n.children) unmark(c);
    }
  }
  /**
   * 2:1 balance of the wanted tree (OPT.3): neighbouring wanted leaves
   * differ by at most one level, so every coarser-neighbour side can be
   * stitched exactly by the one-level edge morph (no T-junction crack, no
   * stitch change when a stitched patch refines). Forces the coarser leaf
   * to split; repeats until stable (bounded by the depth limit).
   */
  function balance(limit: number) {
    // OPT.4: nothing moved across a split threshold since the last balance,
    // so its result is the same: replay the recorded forced splits instead
    // of searching every leaf's neighbours again.
    if (!wantedDirty) {
      for (const nb of forced) forceSplit(nb);
      return;
    }
    wantedDirty = false;
    forced = [];
    const leaves: Node[] = [];
    const visit = (n: Node) => {
      if (n.wanted === 'split' && n.children) n.children.forEach(visit);
      else if (n.wanted === 'leaf' && n.depth >= 2) leaves.push(n);
    };
    roots.forEach(visit);
    // Worklist: a forced split only adds leaves one level coarser than the
    // leaf that forced it, so only the new children need a new check.
    for (let i = 0; i < leaves.length; i++) {
      const n = leaves[i];
      if (n.wanted !== 'leaf') continue;
      const probe = probeOf(n);
      for (let k = 0; k < 4; k++) {
        const nb = descend(probe[k], wantedSplit);
        if (!nb || nb.wanted !== 'leaf' || nb.depth >= n.depth - 1) continue;
        forceSplit(nb);
        forced.push(nb);
        // Its children are new leaves: their own coarser neighbours (the
        // only new violations a split can cause) are checked in turn.
        for (const c of nb.children!) if (c.depth >= 2) leaves.push(c);
      }
    }
  }
  function forceSplit(nb: Node) {
    nb.wanted = 'split';
    nb.children ??= split(nb);
    for (const c of nb.children) {
      c.wanted = 'leaf';
      c.used = clock;
    }
  }
  const wantedSplit = (r: Node) => r.wanted === 'split';
  /**
   * Deepest node containing face point `p`, descending from its root while
   * `go(node)` holds (OPT.4: probe coordinates are cached per patch, so no
   * trigonometry per lookup).
   */
  function descend(
    p: { face: (typeof faces)[number]; a: number; b: number },
    go: (r: Node) => boolean,
  ): Node | null {
    let r = rootOf.get(p.face);
    while (r && go(r)) {
      if (!r.children) return null;
      const am = (r.a0 + r.a1) / 2,
        bm = (r.b0 + r.b1) / 2;
      r = r.children[(p.a < am ? 0 : 1) + (p.b < bm ? 0 : 2)];
    }
    return r ?? null;
  }
  function probeOf(n: Node) {
    return (n.probe ??= probesOf(n).map(([a, b]) => faceCoordinates(fromFace(n.face, a, b))));
  }
  /** Face-plane points just across each side (b0, a1, b1, a0). */
  function probesOf(n: Node): [number, number][] {
    const e = (n.a1 - n.a0) * 0.25,
      am = (n.a0 + n.a1) / 2,
      bm = (n.b0 + n.b1) / 2;
    return [
      [am, n.b0 - e],
      [n.a1 + e, bm],
      [am, n.b1 + e],
      [n.a0 - e, bm],
    ];
  }
  function unmark(n: Node) {
    if (n.nat) {
      n.nat = '';
      wantedDirty = true;
    }
    n.wanted = '';
    if (n.children) for (const c of n.children) unmark(c);
  }
  // Hole-free coverage: prefer wanted detail, fall back to any built
  // descendants (coarsening) or to the nearest built ancestor (refining).
  function cover(n: Node): Node[] | null {
    if (n.wanted === 'split' && n.children) {
      if (geomorph && !n.mesh.parent && shownAbove(n)) {
        // Geomorphed refinement steps through every level: children morph
        // from their parent's shape, so the parent must be what is shown
        // when they are inserted. Build it first (P1) if it was skipped.
        if (!n.built) {
          mergeNeeds.add(n);
          return null;
        }
        // OPT.4: every unbuilt level below will be stepped through too;
        // request them now (P1) instead of one level at a time.
        prefetchLevels(n);
        return [n];
      }
      const parts = n.children.map(cover);
      if (parts.every((p) => p)) {
        // A shown parent still settling from its own parent's shape, or
        // still stitched to a neighbour (which 2:1 balance is refining),
        // finishes first (faster while children wait), so the children
        // start exactly from the shape on screen.
        if (geomorph && n.mesh.parent && (n.morph > 0 || n.side.some((x) => x > 0))) {
          settling.add(n);
          settleLevels.set(n, levelsBelow(n));
          return [n];
        }
        return (parts as Node[][]).flat();
      }
      return n.built ? [n] : null;
    }
    if (n.built) {
      if (geomorph && n.children) {
        const finer = coarsen(n);
        if (finer) return finer;
      }
      return [n];
    }
    if (n.children) {
      const parts = n.children.map(cover);
      if (parts.every((p) => p)) return (parts as Node[][]).flat();
    }
    return null;
  }
  /**
   * Geomorphed coarsening: while finer patches under a now-wanted leaf `n`
   * are still shown, they stay shown and morph towards their parent's
   * shape; a sibling group is replaced by its parent once all four have
   * finished (morph 1), so deeper groups merge level by level up to `n`.
   * Missing intermediate parents are requested (`mergeNeeds`) and their
   * groups hold until built. Returns null when `n` can replace them now,
   * or when the finer patches no longer cover `n` (then `n` shows at once).
   */
  function coarsen(n: Node): Node[] | null {
    const under = (c: Node): Node[] | null => {
      if (c.mesh.parent) return [c];
      if (!c.children) return null;
      const parts = c.children.map(under);
      if (!parts.every((p) => p)) return null;
      const flat = (parts as Node[][]).flat();
      if (c.built && flat.every((x) => x.up === c && x.morph >= 1)) return [c];
      mergeChain.add(c);
      if (!c.built) mergeNeeds.add(c);
      return flat;
    };
    const parts = n.children!.map(under);
    if (!parts.every((p) => p)) return null;
    const shownBelow = (parts as Node[][]).flat();
    if (shownBelow.every((c) => c.up === n && c.morph >= 1)) return null;
    mergeTargets.add(n);
    const set = new Set(shownBelow);
    // Several levels to collapse (fast zoom-out): each merges faster, so the
    // whole collapse takes about morphMs · ln(levels), not morphMs · levels.
    const levels = Math.max(...shownBelow.map((c) => c.depth - n.depth));
    for (const c of shownBelow)
      if (c.up!.built && c.up!.children!.every((s) => set.has(s))) mergingNow.set(c, levels);
    return shownBelow;
  }
  /** Levels between `n` and its nearest shown ancestor (0: none shown). */
  function gapBelowShown(n: Node) {
    let g = 1;
    for (let a = n.up; a; a = a.up, g++) if (a.mesh.parent) return g;
    return 0;
  }
  /** Unbuilt wanted parents below `n` (all of them will be shown in turn). */
  function prefetchLevels(n: Node) {
    for (const c of n.children ?? [])
      if (c.wanted === 'split') {
        if (!c.built) mergeNeeds.add(c);
        prefetchLevels(c);
      }
  }
  /** Wanted levels still to step through below a shown parent. */
  function levelsBelow(n: Node): number {
    let d = 0;
    for (const c of n.children ?? [])
      if (c.wanted === 'split') d = Math.max(d, 1 + levelsBelow(c));
    return d;
  }
  /** Is an ancestor of `n` shown (as of the last frame)? */
  function shownAbove(n: Node) {
    for (let a = n.up; a; a = a.up) if (a.mesh.parent) return true;
    return false;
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
    if (geomorph) {
      const b0 = P.enabled ? performance.now() : 0;
      balance(hierarchy);
      if (P.enabled) P.record('lod.balance', performance.now() - b0);
    }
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
        if (d < splitDistance(n) * 1.35) near.push({ n, d });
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
    clearMerge();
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
    // Intermediate parents a geomorphed refinement or coarsening steps
    // through: the next one to show first (P0), deeper ones after (P1).
    for (const n of mergeNeeds)
      if (!pendingNodes.has(n)) {
        const d = camera.distanceTo(n.centre);
        const next = n.up?.mesh.parent ? 0 : 1;
        meshJobs.push({ key: n.key, input: inputOf(n, resolution), priority: next, distance: d });
        pendingNodes.add(n);
      }
    for (const n of predicted)
      if (!n.built && !pendingNodes.has(n))
        meshJobs.push({ key: n.key, input: inputOf(n, resolution), priority: 3, distance: camera.distanceTo(n.centre) });
    // Props of shown patches join the same queue (P2 near, P3 far): terrain
    // refinement (P0/P1) always ranks first. The old props stay shown until
    // the new set is committed.
    const propJobs = new Map<string, { n: Node; key: string }>();
    // OPT.3: a coarsening's target (and the parents it steps through) get
    // their props ahead of the swap, so vegetation has no gap.
    // OPT.4: built leaves waiting for their parent to settle get their props
    // too, so vegetation is ready when they are inserted.
    const waiting = geomorph ? all.filter((n) => n.wanted === 'leaf' && n.built && !n.mesh.parent) : [];
    for (const n of new Set([...shown, ...mergeTargets, ...mergeChain, ...waiting])) {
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
    clearMerge();
    for (const r of roots) display(r, visible);
    const set = new Set(visible.map((n) => n.mesh));
    const before = new Set(group.children);
    for (const child of [...group.children])
      if (!set.has(child as T.Mesh)) {
        group.remove(child);
        shownGen++;
      }
    for (const n of visible) {
      n.used = clock;
      if (!n.mesh.parent) {
        group.add(n.mesh);
        shownGen++;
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
    if (geomorph) morphStep(visible, before);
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
        !mergeChain.has(n) &&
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

  /**
   * Advances render-only morph factors and per-side stitching for the shown
   * patches. Patches inserted over a shown ancestor start at their parent's
   * shape (1) and settle to their own (0); merging groups move to 1.
   */
  function morphStep(visible: Node[], before: Set<T.Object3D>) {
    const t0 = P.enabled ? performance.now() : 0;
    const t = now();
    const dt = lastMorphAt < 0 ? 0 : Math.max(0, t - lastMorphAt);
    lastMorphAt = t;
    const step = dt / morphMs;
    const fresh = new Set<Node>();
    let morphing = 0,
      stitched = 0;
    for (const n of visible) {
      if (!before.has(n.mesh)) {
        let a = n.up,
          over = false;
        while (a && !over) {
          over = before.has(a.mesh);
          a = a.up;
        }
        n.morph = over ? 1 : 0;
        // Refined: morph 1 dominates every side. Coarsened: the merged
        // children showed this patch's own shape, so stitching starts at 0
        // and eases in below.
        n.side = [0, 0, 0, 0];
        fresh.add(n);
        if (over) stats.refineMorphs++;
        continue;
      }
      const rate = mergingNow.get(n) ?? 0;
      if (rate && n.morph < 1 && n.morph + step * rate >= 1) stats.mergeMorphs++;
      // A parent whose children wait settles 3× faster, 4× with further
      // levels to step through below it (OPT.4). 4× is the same per-frame
      // bound as a multi-level merge: no shape change larger than 4·dt/morphMs.
      const settle = settling.has(n) ? 3 + Math.min(1, settleLevels.get(n) ?? 0) : 1;
      n.morph = rate ? Math.min(1, n.morph + step * rate) : Math.max(0, n.morph - step * settle);
    }
    const shownNow = (n: Node) => n.mesh.parent === group;
    const notShown = (r: Node) => !shownNow(r);
    for (const n of visible) {
      if (n.depth > 0) {
        // OPT.4: shown neighbours only change when the shown set does.
        if (n.nbGen !== shownGen || !n.nb) {
          const probe = probeOf(n);
          n.nb = [0, 1, 2, 3].map((k) => descend(probe[k], notShown));
          n.nbGen = shownGen;
        }
        for (let k = 0; k < 4; k++) {
          const nb = n.nb[k];
          const target = !nb ? 0 : nb.depth < n.depth ? 1 : nb.depth === n.depth ? nb.morph : 0;
          // Sides follow their target smoothly (no step at a patch swap);
          // a refined patch (morph 1) takes it at once, it is hidden by
          // the morph anyway.
          const was = n.side[k];
          n.side[k] =
            n.morph >= 1 && fresh.has(n)
              ? target
              : target > was
                ? Math.min(target, was + step * 3)
                : Math.max(target, was - step * 3);
        }
      }
      const active = n.morph > 0 || n.side.some((x) => x > 0);
      if (active) {
        n.own ??= terrainMaterial(R);
        const st = n.own.userData.morphState as ReturnType<typeof morphState>;
        st.uMorph.value = n.morph;
        const u = st.uSide.value;
        if (u.x !== n.side[0] || u.y !== n.side[1] || u.z !== n.side[2] || u.w !== n.side[3])
          u.set(n.side[0], n.side[1], n.side[2], n.side[3]);
        if (n.mesh.material !== n.own) n.mesh.material = n.own;
        if (n.morph > 0) morphing++;
        if (n.side.some((x) => x >= 1)) stitched++;
      } else if (n.mesh.material !== material) n.mesh.material = material;
      // Props sit on authoritative heights: show them once the shape is.
      // Props sit on authoritative heights: on a refined patch they appear
      // once it is mostly its own shape; a merging patch keeps them until
      // its parent (with its props, requested ahead) replaces it.
      if (n.props) n.props.visible = mergingNow.has(n) || n.morph <= 0.5;
    }
    stats.morphing = morphing;
    stats.stitched = stitched;
    if (P.enabled) P.record('lod.morph', performance.now() - t0);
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
    /** Fruit instances currently drawn hidden (zero matrix) on shown patches. */
    hiddenFruit() {
      let n = 0;
      for (const node of nodes())
        if (node.mesh.parent)
          for (const f of node.fruit ?? []) {
            const m = f.mesh.instanceMatrix.array as Float32Array;
            for (let i = 0; i < f.mesh.count; i++) if (m[i * 16] === 0 && m[i * 16 + 5] === 0 && m[i * 16 + 10] === 0) n++;
          }
      return n;
    },
    /** Bare edible bushes (unit positions) from the public world view; render only. */
    setBare(points: readonly (readonly number[])[]) {
      bare = points.map((v) => [...v]);
      let hidden = 0;
      for (const n of nodes())
        for (const f of n.fruit ?? []) {
          hideFruit(f.mesh, f.matrices);
          f.mesh.instanceMatrix.needsUpdate = true;
          hidden++;
        }
      return hidden;
    },
    /**
     * Screen-space LOD: scales split distances to the viewport so a patch
     * splits at the same projected size on any screen (clamped 0.75–1.5×
     * the reference 800 px / 42° view to keep patch counts bounded).
     */
    setView(view: LodView) {
      const scale = view.height / (2 * Math.tan((view.fov * Math.PI) / 360));
      viewScale = Math.min(1.5, Math.max(0.75, scale / referenceScale));
    },
    /** Shown patches with their render-only LOD state (diagnostics, tests). */
    lod() {
      return (group.children as T.Mesh[]).map((m) => {
        const n = nodes().find((x) => x.mesh === m)!;
        return { key: n.key, depth: n.depth, morph: n.morph, side: [...n.side] };
      });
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
