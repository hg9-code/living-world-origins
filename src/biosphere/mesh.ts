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
import { sharedFlora, fromFace, type Placement } from './flora';
import type { Library } from './library';
import { size } from './terrain';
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

/** Terrain material: vertex colours plus a fine world-space albedo grain. */
function terrainMaterial() {
  const m = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0,
  });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurface;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSurface = position;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vSurface;
float lwHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float lwNoise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(lwHash(i), lwHash(i+vec3(1,0,0)), f.x), mix(lwHash(i+vec3(0,1,0)), lwHash(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(lwHash(i+vec3(0,0,1)), lwHash(i+vec3(1,0,1)), f.x), mix(lwHash(i+vec3(0,1,1)), lwHash(i+vec3(1,1,1)), f.x), f.y), f.z); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float grain = lwNoise(vSurface * 90.0) * 0.55 + lwNoise(vSurface * 420.0) * 0.3 + lwNoise(vSurface * 1600.0) * 0.15;
diffuseColor.rgb *= 0.8 + 0.4 * grain;`,
      );
  };
  return m;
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
  const flora = sharedFlora(world.seed, R);
  const ground = flora.relief;
  const group = new T.Group();
  const material = terrainMaterial();
  const waterMaterial = new T.MeshStandardMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.8,
    roughness: 0.1,
    metalness: 0.05,
    depthWrite: false,
  });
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
    const row = res + 1;
    const count = row * row;
    const positions = new Float32Array((count + res * 4 * 2) * 3);
    const colors = new Float32Array(positions.length);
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
    const geometry = new T.BufferGeometry();
    geometry.setAttribute(
      'position',
      new T.BufferAttribute(positions.subarray(0, next * 3), 3),
    );
    geometry.setIndex(index);
    geometry.computeVertexNormals();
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
    }
    for (const [top, low] of skirtOf) colors.copyWithin(low * 3, top * 3, top * 3 + 3);
    geometry.setAttribute('color', new T.BufferAttribute(colors.subarray(0, next * 3), 3));
    geometry.computeBoundingSphere();
    n.mesh.geometry.dispose();
    n.mesh.geometry = geometry;
    n.triangles = index.length / 3;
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
        wc = new Float32Array(count * 3);
      for (let k = 0; k < count; k++) {
        const p = new T.Vector3().fromArray(positions, k * 3).normalize();
        p.toArray(wp, k * 3);
        c.copy(C.waterShallow)
          .lerp(C.waterDeep, smooth(0.05, 2.5, -heights[k]))
          .toArray(wc, k * 3);
      }
      const wg = new T.BufferGeometry();
      wg.setAttribute('position', new T.BufferAttribute(wp, 3));
      wg.setAttribute('color', new T.BufferAttribute(wc, 3));
      wg.setIndex(waterIndex);
      wg.computeVertexNormals();
      n.water = new T.Mesh(wg, waterMaterial);
      n.water.renderOrder = 1;
      n.mesh.add(n.water);
      n.triangles += waterIndex.length / 3;
    }
    const ms = performance.now() - started;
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
    releaseProps(n);
    releaseWater(n);
    if (n.mesh.parent) group.remove(n.mesh);
    n.mesh.geometry.dispose();
    n.mesh.geometry = new T.BufferGeometry();
    n.built = '';
    n.triangles = 0;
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
    const placements = flora.within(
      n.face,
      n.a0,
      n.a1,
      n.b0,
      n.b1,
      layerList.split(',') as Placement['layer'][],
    );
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

  function select(camera: T.Vector3, _tick = 0, hierarchy = 0) {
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
      if (!n.mesh.parent) group.add(n.mesh);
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
      waterMaterial.dispose();
    },
  };
}
