import { terrainProfiler } from '../biosphere/terrain-profiler';
import { exploreGround } from '../biosphere/explorer-camera';
import { characterBody, physicalTerrain } from '../biosphere/body';
import { lodDepth, terrainTiles } from '../biosphere/mesh';
import { terrainWorker } from '../workers/browser';
import type { Library } from '../biosphere/library';
import { warmShaders, type WarmupMode, type WarmupResult } from './shader-warmup';
import { HabitatGlobe } from '../biosphere/globe';
import { cell, locate, point, terrain as classify } from '../biosphere/terrain';
import { actors as humanoids, forest, profileName, quality } from './art';
import * as T from 'three';
import { SphericalWorld, normal, tangent, type V } from './geometry';
import type { View } from './simulation';
import { ModelWorld } from '../biosphere/authority';
import { sourceById } from '../survival/resources';
import { cargoCatalog, vesselProfile, type HullPoint, type VesselType } from '../transport/catalog';
const palette: Record<string, number> = {
  mountain: 0xd9cab3,
  forest: 0x1d654d,
  grassland: 0x88af54,
  river: 0x52bbd0,
  lake: 0x42a6c5,
  ocean: 0x19587c,
  valley: 0xbed77e,
  tundra: 0xe6eee4,
};
const vec = (v: V) => new T.Vector3(...v);
export function frameOf(up: V, forward: V) {
  const y = vec(up),
    z = vec(forward).negate(),
    x = y.clone().cross(z).normalize();
  return new T.Quaternion().setFromRotationMatrix(
    new T.Matrix4().makeBasis(x, y, z),
  );
}
export function render(
  canvas: HTMLCanvasElement,
  w: SphericalWorld,
  views: () => View[],
  selected: () => string,
  embodied = false,
  exploration = false,
  library?: Library,
) {
  const profile = profileName(new URLSearchParams(location.search).get('quality')) ?? 'AUTO';
  const q = quality(profile, matchMedia('(pointer:coarse)').matches);
  const human = humanoids(q);
  const times: number[] = [];
  let pixels = q.pixels;
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(42, 1, 0.005, 60);
  const globe = new T.IcosahedronGeometry(1, exploration ? 0 : q.detail),
    positions = globe.getAttribute('position'),
    colors: number[] = [];
  const terrain = (n: V) => vec(w.surface(n)).divideScalar(w.radius);
  for (let i = 0; i < positions.count; i++) {
    const v = normal([positions.getX(i), positions.getY(i), positions.getZ(i)]);
    const p = terrain(v),
      t = w.terrain(v);
    positions.setXYZ(i, p.x, p.y, p.z);
    colors.push(
      ...new T.Color(palette[t.biome])
        .multiplyScalar(
          0.86 +
            (t.height / w.radius) * 11 +
            0.07 * Math.sin(v[2] * 65 + v[1] * 39),
        )
        .toArray(),
    );
  }
  globe.computeVertexNormals();
  globe.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  scene.add(
    new T.Mesh(
      globe,
      new T.MeshStandardMaterial({
        vertexColors: true,
        flatShading: true,
        roughness: 1,
      }),
    ),
  );
  const lowProfile = profile === 'LOW_MOBILE' || profile === 'MID_MOBILE';
  // Terrain patch workers (OPT.2): conservative by default (1 on mobile
  // profiles, else up to 2, leaving cores for rendering); ?terrainWorkers=N
  // overrides (0 = main-thread fallback). Without Worker support the
  // scheduler falls back to the main thread and reports why.
  const workerParam = new URLSearchParams(location.search).get('terrainWorkers');
  const terrainWorkers =
    workerParam !== null && /^[0-8]$/.test(workerParam)
      ? Number(workerParam)
      : lowProfile
        ? 1
        : Math.min(2, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  const predictParam = new URLSearchParams(location.search).get('terrainPredict');
  // OPT.3 geomorphing and edge stitching A/B: ?geomorph=0 restores the
  // pre-OPT.3 instant patch swaps (render geometry only either way).
  const geomorphParam = new URLSearchParams(location.search).get('geomorph');
  // OPT.4: radius-aware quadtree depth (?lodDepth=N overrides for A/B).
  const depthParam = new URLSearchParams(location.search).get('lodDepth');
  const lodLevels =
    depthParam !== null && /^[1-9]$/.test(depthParam)
      ? Number(depthParam)
      : lodDepth(w.radius, lowProfile ? 'low' : 'high');
  const tiles = embodied
    ? terrainTiles(
        w,
        exploration
          ? {
              budget: lowProfile ? 5 : 8,
              // OPT.4: deeper hierarchies on larger planets keep a few more
              // hidden patches per extra level (bounded).
              cache: (lowProfile ? 24 : 64) + 16 * (lodLevels - (lowProfile ? 3 : 4)),
              resolution: lowProfile ? 16 : 24,
              library,
              sparse: lowProfile,
              workers: { count: terrainWorkers, factory: terrainWorker },
              // P3 prediction A/B (OPT.2R evaluation): ?terrainPredict=0|1.
              predict: predictParam === '0' ? false : predictParam === '1' ? true : undefined,
              geomorph: geomorphParam !== '0',
              mergeFactor: geomorphParam === '0' ? 1 : undefined,
            }
          : {},
      )
    : undefined;
  if (tiles) {
    scene.children[0].visible = false;
    scene.add(tiles.group);
  }
  scene.add(new T.HemisphereLight(0xfff8e0, 0xaccfe8, 1.65));
  const sun = new T.DirectionalLight(0xffefcf, 2.1);
  sun.position.set(4, 4, 2);
  scene.add(sun);
  if (!exploration) scene.add(forest(w, q));
  scene.fog = new T.FogExp2(0x173345, 0.065);
  const space = new T.Color(0x06161f),
    skyColour = new T.Color(0x9cc3dc),
    haze = new T.Color(0xb7cfd9);
  scene.children[0].receiveShadow = true;
  renderer.shadowMap.enabled = !!q.shadow;
  sun.castShadow = !!q.shadow;
  sun.shadow.mapSize.set(q.shadow, q.shadow);
  Object.assign(sun.shadow.camera, {
    left: -1.1,
    right: 1.1,
    top: 1.1,
    bottom: -1.1,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.002;
  scene.add(sun.target);
  const air = new T.Mesh(
    new T.SphereGeometry(1.045, 48, 32),
    new T.MeshBasicMaterial({
      color: 0x59ddea,
      transparent: true,
      opacity: 0.16,
      side: T.BackSide,
      depthWrite: false,
    }),
  );
  scene.add(air);
  let overlayMesh: T.Mesh<T.SphereGeometry, T.MeshBasicMaterial> | undefined;
  renderer.setPixelRatio(pixels);
  canvas.style.touchAction = 'none';
  const sky = new T.BufferGeometry(),
    dots = [];
  for (let i = 1; i < 950; i++)
    dots.push(
      ...new T.Vector3(Math.sin(i * 31), Math.cos(i * 13.8), Math.sin(i * 0.65))
        .normalize()
        .multiplyScalar(23)
        .toArray(),
    );
  sky.setAttribute('position', new T.Float32BufferAttribute(dots, 3));
  const stars = new T.Points(
    sky,
    new T.PointsMaterial({ color: 0xb1dad8, size: 0.035, transparent: true }),
  );
  scene.add(stars);
  scene.background = new T.Color(0x06161f);
  const actors = new Map<string, T.Group>(),
    path: T.Vector3[] = [];
  const trail = new T.Line(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: 0xffd06a }),
  );
  scene.add(trail);
  let lastFrame = '';
  let yaw = 0.42,
    pitch = 0.26,
    zoom = 1,
    follow = false,
    cameraMode = 'planet',
    previous = '',
    stamp = -1,
    last = 0,
    fps = 0;
  canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId);
  canvas.onpointermove = (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) {
      yaw -= e.movementX * 0.01;
      pitch = T.MathUtils.clamp(pitch + e.movementY * 0.01, -1.45, 1.45);
    }
  };
  const keys = new Set<string>();
  const explorationKeys = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE', 'KeyQ'];
  if (exploration) {
    window.addEventListener('keydown', (event) => {
      if (
        explorationKeys.includes(event.code) &&
        !['SELECT', 'INPUT', 'BUTTON'].includes(
          (event.target as HTMLElement)?.tagName,
        )
      ) {
        event.preventDefault();
        keys.add(event.code);
      }
    });
    window.addEventListener('keyup', (event) => keys.delete(event.code));
    window.addEventListener('blur', () => keys.clear());
  }
  let flight = new T.Vector3(),
    groundPose: import('./geometry').Pose | undefined;
  let landmark: [number, number] | undefined;
  let previousMode = '',
    oldYaw = yaw;
  let frameDelta = 0;
  const scale = (factor: number) =>
    (zoom = T.MathUtils.clamp(zoom * factor, exploration ? 0.325 : 0.41, 2));
  canvas.onwheel = (e) => {
    e.preventDefault();
    scale(Math.exp(e.deltaY * 0.001));
  };
  const deerShape = new T.SphereGeometry(0.5, 7, 6);
  const hide = new T.MeshStandardMaterial({ color: 0xc78151 });
  const mixers = new Map<string, T.AnimationMixer>();
  function skinned(id: string) {
    const h = library!.humanoid();
    const g = new T.Group();
    // Catalog humanoids face +Z with feet at the origin; the render frame
    // looks down -Z, so turn the model and scale metres to planet units.
    h.root.rotation.y = Math.PI;
    h.root.scale.setScalar(1.75 / h.height / w.radius);
    g.add(h.root);
    g.userData.glb = true;
    mixers.set(id, h.mixer);
    let current: T.AnimationAction | undefined,
      currentName = '',
      held = '';
    const play = (name: string, timeScale = 1) => {
      if (name === currentName) return;
      const clip = h.clips.get(name) ?? h.clips.get('IDLE')!;
      const next = h.mixer.clipAction(clip);
      next.reset().play();
      next.timeScale = timeScale;
      if (current) current.crossFadeTo(next, 0.25, false);
      current = next;
      currentName = name;
    };
    // Riding a vessel (M2R): the vessel presentation holds a clip
    // (STEP_OVER while boarding or leaving, SEATED aboard) over the actor's
    // own action until it lets go ('').
    g.userData.hold = (name: string) => {
      held = name;
      if (name) play(name);
    };
    g.userData.animate = (action: string) => {
      if (held) return;
      const name =
        action === 'move'
          ? 'WALK'
          : action === 'retreat'
            ? 'RUN'
            : action === 'left' || action === 'right'
              ? 'WALK'
              : action === 'rest'
                ? 'REST'
                : action === 'consume' || action === 'drink'
                  ? 'CROUCH'
                  : action === 'interact' || action === 'look'
                    ? 'LOOK_AROUND'
                    : 'IDLE';
      play(name, action === 'left' || action === 'right' ? 0.6 : 1);
    };
    scene.add(g);
    actors.set(id, g);
    return g;
  }
  /**
   * Skinned creature for a deer actor or a wildlife entity: catalog models
   * face +Z with feet at the origin, metres → planet units. Presentation
   * only: the pose comes from the authoritative state each tick.
   */
  const tints: Record<string, number> = {
    finch: 0xb07a4a,
    chough: 0x2a2a30,
    gull: 0xf2f2ee,
  };
  function creature(key: string, id: 'bird-01' | 'deer-01' | 'ibex-01' | 'hare-01', species = '') {
    const c = library!.creature(id, tints[species]);
    const g = new T.Group();
    c.root.rotation.y = Math.PI;
    // Species size (body length, m) over the model length.
    const size: Record<string, number> = { finch: 0.16, chough: 0.38, gull: 0.45, hare: 0.55, ibex: 1.4 };
    const length = c.dimensions[2];
    c.root.scale.setScalar((size[species] ? size[species] / length : 1) / w.radius);
    g.add(c.root);
    g.userData.glb = true;
    g.userData.dispose = c.dispose;
    mixers.set(key, c.mixer);
    let current: T.AnimationAction | undefined,
      currentName = '';
    g.userData.play = (name: string, speed = 1) => {
      if (name !== currentName) {
        const clip = c.clips.get(name) ?? c.clips.values().next().value!;
        const next = c.mixer.clipAction(clip);
        next.reset().play();
        if (current) current.crossFadeTo(next, 0.3, false);
        current = next;
        currentName = name;
      }
      if (current) current.timeScale = speed;
    };
    return g;
  }
  // Wildlife (natural4): skinned creatures posed from each tick's
  // authoritative state, interpolated between ticks for presentation only.
  const wild = new Map<
    string,
    { g: T.Group; tick: number; old: T.Vector3; now: T.Vector3; oldQ: T.Quaternion; nowQ: T.Quaternion; changed: number }
  >();
  const wildModel: Record<string, 'bird-01' | 'ibex-01' | 'hare-01'> = {
    finch: 'bird-01',
    chough: 'bird-01',
    gull: 'bird-01',
    ibex: 'ibex-01',
    hare: 'hare-01',
  };
  function drawWildlife(all: View[], time: number) {
    const seen = new Set<string>();
    for (const r of all)
      for (const x of r.wildlife ?? []) {
        seen.add(x.id);
        let e = wild.get(x.id);
        const radial = vec(x.up);
        const now = radial.clone().multiplyScalar(1 + x.alt / w.radius);
        const bird = wildModel[x.species] === 'bird-01';
        // Orientation: walkers stand along local gravity; birds pitch with
        // their climb and stay upright when perched.
        let q = frameOf(x.up, x.forward);
        if (bird && x.speed > 0.1) {
          const pitch = Math.atan2(x.climb, Math.max(0.5, x.speed));
          const side = vec(x.up).cross(vec(x.forward).negate()).normalize();
          q = new T.Quaternion().setFromAxisAngle(side, pitch).multiply(q);
        }
        if (!e) {
          const g = creature('wild:' + x.id, wildModel[x.species], x.species);
          scene.add(g);
          e = { g, tick: r.tick, old: now.clone(), now, oldQ: q.clone(), nowQ: q, changed: time };
          wild.set(x.id, e);
        } else if (e.tick !== r.tick) {
          e.old.copy(e.g.position);
          e.oldQ.copy(e.g.quaternion);
          e.now = now;
          e.nowQ = q;
          e.tick = r.tick;
          e.changed = time;
        }
        // One tick lasts the host interval; ease over 0.9 s.
        const k = Math.min(1, (time - e.changed) / 900);
        e.g.position.copy(e.old).lerp(e.now, k);
        e.g.quaternion.copy(e.oldQ).slerp(e.nowQ, k);
        e.g.visible = true;
        const s = x.state;
        e.g.userData.play(
          bird
            ? s === 'takeoff' || s === 'flap'
              ? 'FLAP'
              : s === 'glide' || s === 'soar'
                ? 'GLIDE'
                : s === 'land'
                  ? 'LAND'
                  : s === 'graze'
                    ? 'PECK'
                    : 'PERCH'
            : s === 'walk'
              ? 'WALK'
              : s === 'graze'
                ? 'GRAZE'
                : s === 'rest'
                  ? 'REST'
                  : 'IDLE',
          bird && s === 'takeoff' ? 1.4 : x.species === 'finch' && s === 'flap' ? 1.6 : 1,
        );
      }
    for (const [id, e] of wild)
      if (!seen.has(id)) {
        scene.remove(e.g);
        mixers.delete('wild:' + id);
        e.g.userData.dispose?.();
        wild.delete(id);
      }
  }
  // Vessels (M2): hull GLBs posed from each tick's authoritative transform
  // (water surface, loaded draft and heel from the view), interpolated
  // between ticks for presentation only; passengers, animals and cargo are
  // drawn at the hull's seats, pens and cargo slots.
  type Hull = {
    g: T.Group;
    lod: string;
    tick: number;
    old: T.Vector3;
    now: T.Vector3;
    oldQ: T.Quaternion;
    nowQ: T.Quaternion;
    changed: number;
    load: T.Group;
    loadKey: string;
  };
  const hulls = new Map<string, Hull>();
  const marks = new T.Group();
  scene.add(marks);
  const aboard = new Map<string, { hull: string; point: HullPoint }>();
  const riders = new Map<string, T.Group>();
  const visualOf = (type: string) => (cargoCatalog.items[type]?.visual ?? 'crate-01') as Parameters<Library['parts']>[0];
  /** Hull-frame point (m) to the hull group's local frame (planet units). */
  const local = (h: HullPoint) => new T.Vector3(h[0], h[1], -h[2]).divideScalar(w.radius);
  function staticModel(id: Parameters<Library['parts']>[0], lod: 'high' | 'medium' | 'low') {
    const m = new T.Group();
    for (const part of library!.parts(id, lod)) {
      const mesh = new T.Mesh(part.geometry, part.material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      m.add(mesh);
    }
    // Catalog models face +Z: turn to the render frame (forward = -Z).
    m.rotation.y = Math.PI;
    m.scale.setScalar(1 / w.radius);
    return m;
  }
  function drawVessels(all: View[], time: number) {
    const seen = new Set<string>();
    aboard.clear();
    for (const r of all)
      for (const v of r.vessels ?? []) {
        seen.add(v.id);
        const p = vesselProfile(v.type as VesselType);
        // Screen-size LOD by camera distance (presentation only).
        const radial = vec(v.up);
        const sink = (v.draft - p.baseDraft) / w.radius;
        const now = radial.clone().multiplyScalar(1 + v.alt / w.radius - sink);
        const metres = camera.position.distanceTo(now) * w.radius;
        const lod = metres < 60 ? 'high' : metres < 250 ? 'medium' : 'low';
        const heel = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), -v.heel);
        const q = frameOf(v.up, v.forward).multiply(heel);
        let e = hulls.get(v.id);
        if (!e || e.lod !== lod) {
          if (e) {
            disposeLoad(e.load);
            scene.remove(e.g);
          }
          const g = new T.Group();
          g.add(staticModel(p.asset as Parameters<Library['parts']>[0], lod));
          const load = new T.Group();
          g.add(load);
          scene.add(g);
          e = e
            ? { ...e, g, lod, load, loadKey: '' }
            : { g, lod, tick: r.tick, old: now.clone(), now, oldQ: q.clone(), nowQ: q, changed: time, load, loadKey: '' };
          e.g.position.copy(e.now);
          e.g.quaternion.copy(e.nowQ);
          hulls.set(v.id, e);
        } else if (e.tick !== r.tick) {
          e.old.copy(e.g.position);
          e.oldQ.copy(e.g.quaternion);
          e.now = now;
          e.nowQ = q;
          e.tick = r.tick;
          e.changed = time;
        }
        const k = Math.min(1, (time - e.changed) / 900);
        e.g.position.copy(e.old).lerp(e.now, k);
        e.g.quaternion.copy(e.oldQ).slerp(e.nowQ, k);
        // Cargo (M2R): quantity-aware stacks, one instanced mesh per model
        // part; never more models than the authoritative quantities give
        // nor than a slot holds.
        const key = v.cargo.map((c) => c.type + c.slot + ':' + c.qty).join(',') + lod;
        if (key !== e.loadKey) {
          disposeLoad(e.load);
          for (const [visual, matrices] of cargoLayout(p, v.cargo)) {
            for (const part of library!.parts(visual, lod === 'high' ? 'high' : 'low')) {
              const mesh = new T.InstancedMesh(part.geometry, part.material, matrices.length);
              matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
              mesh.castShadow = true;
              mesh.receiveShadow = true;
              mesh.userData.visual = visual;
              e.load.add(mesh);
            }
          }
          e.loadKey = key;
        }
        for (const x of v.passengers) aboard.set(x.id, { hull: v.id, point: p.seats[x.seat] });
        for (const x of v.animals) aboard.set('animal:' + x.id, { hull: v.id, point: p.pens[x.pen] });
        // Animals ride in their pens (their records travel with the hull).
        for (const x of v.animals) {
          let g = riders.get(x.id);
          if (!g) {
            const id = x.kind === 'hare' ? 'hare-01' : x.kind === 'ibex' ? 'ibex-01' : 'deer-01';
            g = creature('rider:' + x.id, id, x.kind);
            if (x.kind === 'deer') g.children[0].scale.setScalar(1 / w.radius);
            g.userData.play('REST');
            riders.set(x.id, g);
          }
          if (g.parent !== e.g) e.g.add(g);
          g.position.copy(local(p.pens[x.pen]));
          g.quaternion.identity();
          g.scale.setScalar(1);
        }
      }
    for (const [id, e] of hulls)
      if (!seen.has(id)) {
        disposeLoad(e.load);
        scene.remove(e.g);
        hulls.delete(id);
      }
    for (const [id, g] of riders)
      if (!aboard.has('animal:' + id)) {
        g.parent?.remove(g);
        mixers.delete('rider:' + id);
        g.userData.dispose?.();
        riders.delete(id);
      }
    // Passengers sit at their seats (their authoritative pose is the hull's).
    // Boarding and leaving are presentation transitions only: 0.7 s from
    // where the actor was drawn to the seat (or back to its authoritative
    // landing), with a small step-over arc; the authority already moved it.
    const seatOf = (id: string, a: { hull: string; point: HullPoint }) => {
      const e = hulls.get(a.hull)!;
      return { at: local(a.point).applyQuaternion(e.g.quaternion).add(e.g.position), q: e.g.quaternion.clone() };
    };
    for (const [id, a] of aboard) {
      if (id.startsWith('animal:')) continue;
      const g = actors.get(id);
      if (!g || !hulls.has(a.hull)) continue;
      const seat = seatOf(id, a);
      let r = rides.get(id);
      if (!r || r.mode === 'leave') {
        r = { mode: 'board', t0: time, from: g.position.clone(), fromQ: g.quaternion.clone(), last: seat.at.clone(), lastQ: seat.q.clone() };
        rides.set(id, r);
        g.userData.hold?.('STEP_OVER');
      }
      const k = Math.min(1, (time - r.t0) / rideMs);
      if (r.mode === 'board' && k >= 1) {
        r.mode = 'seated';
        g.userData.hold?.('SEATED');
      }
      if (r.mode === 'board') step(g, r.from, seat.at, r.fromQ, seat.q, k);
      else {
        g.position.copy(seat.at);
        g.quaternion.copy(seat.q);
      }
      r.last.copy(seat.at);
      r.lastQ.copy(seat.q);
    }
    for (const [id, r] of rides) {
      if (aboard.has(id)) continue;
      const g = actors.get(id);
      if (!g) {
        rides.delete(id);
        continue;
      }
      if (r.mode !== 'leave') {
        r.mode = 'leave';
        r.t0 = time;
        r.from = r.last.clone();
        r.fromQ = r.lastQ.clone();
        g.userData.hold?.('STEP_OVER');
      }
      const k = Math.min(1, (time - r.t0) / rideMs);
      // g.position / quaternion hold the actor's authoritative landing pose.
      if (k < 1) step(g, r.from, g.position.clone(), r.fromQ, g.quaternion.clone(), k);
      else {
        rides.delete(id);
        g.userData.hold?.('');
      }
    }
  }
  let rideMs = 700;
  type Ride = { mode: 'board' | 'seated' | 'leave'; t0: number; from: T.Vector3; fromQ: T.Quaternion; last: T.Vector3; lastQ: T.Quaternion };
  const rides = new Map<string, Ride>();
  /** An eased step from → to with a 0.3 m arc (presentation only). */
  function step(g: T.Object3D, from: T.Vector3, to: T.Vector3, fromQ: T.Quaternion, toQ: T.Quaternion, k: number) {
    const e = k * k * (3 - 2 * k);
    g.position.copy(from).lerp(to, e);
    g.position.addScaledVector(g.position.clone().normalize(), (0.3 * Math.sin(Math.PI * k)) / w.radius);
    g.quaternion.copy(fromQ).slerp(toQ, e);
  }
  /**
   * Cargo models per visual (hull-group matrices): one model per
   * `visualKg` of an entry (at least one), stacked two wide and up to
   * `levels` high at its slot; a full slot shows no more. Presentation
   * only: the quantities are the authority's.
   */
  const visualKg: Record<string, number> = { 'crate-01': 10, 'sack-01': 15, 'basket-01': 4, 'log-01': 22, 'branch-01': 8, 'stone-01': 9 };
  function cargoLayout(p: ReturnType<typeof vesselProfile>, cargo: { type: string; qty: number; slot: number; kg: number }[]) {
    const out = new Map<Parameters<Library['parts']>[0], T.Matrix4[]>();
    const turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI);
    // Long models (logs, branches: length along the model's x) lie fore and aft.
    const along = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);
    const entries = [...cargo]
      .sort((a, b) => a.slot - b.slot || a.type.localeCompare(b.type))
      .map((c) => {
        const visual = visualOf(c.type);
        const unit = cargoCatalog.items[c.type]?.kg ?? 1;
        return { c, visual, want: Math.max(1, Math.ceil((c.qty * unit) / (visualKg[visual] ?? 10))), got: 0 };
      });
    // A slot holds six places (three across, two high); every entry shows
    // at least one model, then the rest fill in by quantity.
    const used = new Map<number, number>();
    const take = (slot: number) => {
      const k = used.get(slot) ?? 0;
      if (k >= 6) return -1;
      used.set(slot, k + 1);
      return k;
    };
    const place = (e: (typeof entries)[number], k: number) => {
      const at = p.cargoSlots[e.c.slot];
      const log = e.visual === 'log-01';
      const across = ((k % 3) - 1) * (log ? 0.2 : 0.22);
      const level = Math.floor(k / 3) * (log ? 0.2 : 0.3);
      const scale = (log ? 0.5 : 0.75) / w.radius;
      const list = out.get(e.visual) ?? [];
      const long = log || e.visual === 'branch-01';
      list.push(new T.Matrix4().compose(local([at[0] + across, at[1] + level, at[2]]), long ? along : turn, new T.Vector3(scale, scale, scale)));
      out.set(e.visual, list);
      e.got++;
    };
    for (const e of entries) {
      const k = take(e.c.slot);
      if (k >= 0) place(e, k);
    }
    for (let more = true; more; ) {
      more = false;
      for (const e of entries) {
        if (e.got >= e.want || e.got === 0) continue;
        const k = take(e.c.slot);
        if (k < 0) continue;
        place(e, k);
        more = true;
      }
    }
    return out;
  }
  /**
   * Ground stores (cargo piles ashore, M2R): the same quantity-aware
   * instanced layout as a hull's cargo, four places around the pile's
   * point on the authoritative ground. Presentation only.
   */
  const piles = new Map<string, { g: T.Group; key: string }>();
  const pileSlots: HullPoint[] = [
    [0, 0, 0],
    [0.7, 0, 0],
    [-0.7, 0, 0],
    [0, 0, 0.7],
  ];
  // natural8 (S2): harvested-bare berry bushes lose their fruit on screen.
  // The view carries [placement id, units] for depleted sources only.
  let foodKey = '';
  let bareShown = 0;
  function drawFood(all: View[]) {
    const food = all.flatMap((r) => r.food ?? []);
    const key = food.filter(([, u]) => u === 0).map(([id]) => id).join(',');
    if (key === foodKey) return;
    foodKey = key;
    const bare = food
      .filter(([, u]) => u === 0)
      .map(([id]) => (w instanceof ModelWorld ? sourceById(w, id) : undefined))
      .filter((x) => x && x.kind === 'berry-bush')
      .map((x) => x!.position);
    bareShown = bare.length;
    tiles!.setBare(bare);
  }
  function drawStores(all: View[]) {
    const seen = new Set<string>();
    for (const r of all)
      for (const st of r.stores ?? []) {
        seen.add(st.id);
        const key = st.items.map((x) => x.type + ':' + x.qty).join(',');
        let e = piles.get(st.id);
        if (!e) {
          e = { g: new T.Group(), key: '' };
          scene.add(e.g);
          piles.set(st.id, e);
        }
        e.g.position.copy(terrain(st.up));
        e.g.quaternion.copy(frameOf(st.up, tangent(st.up, Math.abs(st.up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])));
        if (key === e.key) continue;
        disposeLoad(e.g);
        const cargo = st.items.map((x, i) => ({ type: x.type, qty: x.qty, slot: i % pileSlots.length, kg: 0 }));
        for (const [visual, matrices] of cargoLayout({ cargoSlots: pileSlots } as unknown as ReturnType<typeof vesselProfile>, cargo))
          for (const part of library!.parts(visual, 'high')) {
            const mesh = new T.InstancedMesh(part.geometry, part.material, matrices.length);
            matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.userData.visual = visual;
            e.g.add(mesh);
          }
        e.key = key;
      }
    for (const [id, e] of piles)
      if (!seen.has(id)) {
        disposeLoad(e.g);
        scene.remove(e.g);
        piles.delete(id);
      }
  }
  function disposeLoad(load: T.Group) {
    for (const m of load.children) (m as T.InstancedMesh).dispose?.();
    load.clear();
  }
  /** Vessel presentation poses (evidence tooling). */
  const vesselPoses = () =>
    [...hulls.entries()].map(([id, e]) => ({
      id,
      lod: e.lod,
      position: e.g.position.toArray(),
      cargo: e.load.children.length,
      cargoModels: Object.fromEntries((e.load.children as T.InstancedMesh[]).filter((m, i, all) => all.findIndex((x) => x.userData.visual === m.userData.visual) === i).map((m) => [m.userData.visual, m.count])),
      riders: [...rides.entries()].filter(([, r]) => r.mode !== 'leave').map(([id, r]) => ({ id, mode: r.mode })),
    }));
  /** Wildlife presentation poses (evidence tooling). */
  const wildPoses = () =>
    [...wild.entries()].map(([id, e]) => ({ id, position: e.g.position.toArray(), visible: e.g.visible }));
  function model(id: string) {
    if (!id.startsWith('Deer') && library && exploration) return skinned(id);
    if (id.startsWith('Deer') && library && exploration) {
      const g = creature(id, 'deer-01');
      g.userData.animate = (action: string) =>
        g.userData.play(
          action === 'move' || action === 'left' || action === 'right'
            ? 'WALK'
            : action === 'retreat'
              ? 'RUN'
              : action === 'consume' || action === 'drink'
                ? 'GRAZE'
                : action === 'rest'
                  ? 'REST'
                  : 'IDLE',
        );
      scene.add(g);
      actors.set(id, g);
      return g;
    }
    if (!id.startsWith('Deer')) {
      const g = human(id);
      scene.add(g);
      actors.set(id, g);
      return g;
    }
    const g = new T.Group();
    const part = (
      x: number,
      y: number,
      z: number,
      a: number,
      b: number,
      c: number,
    ) => {
      const mesh = new T.Mesh(deerShape, hide);
      mesh.scale.set(a, b, c);
      mesh.castShadow = true;
      mesh.position.set(x, y, z);
      g.add(mesh);
    };
    part(0, 0.026, 0, 0.017, 0.021, 0.038);
    part(0, 0.036, -0.014, 0.011, 0.024, 0.011);
    part(0, 0.046, -0.019, 0.013, 0.012, 0.019);
    for (const x of [-1, 1]) {
      part(x * 0.005, 0.052, -0.015, 0.004, 0.01, 0.005);
      for (const z of [-1, 1])
        part(x * 0.005, 0.012, z * 0.011, 0.004, 0.025, 0.005);
    }
    // Parts are authored in planet units of the 32 m legacy world: keep the
    // deer's size in metres on any radius.
    g.scale.setScalar(32 / w.radius);
    scene.add(g);
    actors.set(id, g);
    return g;
  }
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.014, 18),
    new T.MeshBasicMaterial({
      color: 0x13231a,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  shadow.geometry.rotateX(-Math.PI / 2);
  shadow.scale.z = 0.66;
  scene.add(shadow);
  const ray = new T.Raycaster();
  const previousPoses = new Map<
    string,
    { tick: number; old: T.Vector3; now: T.Vector3; changed: number }
  >();
  const cameraGoal = new T.Vector3(),
    lookGoal = new T.Vector3(),
    look = new T.Vector3();
  let contact = '';
  /** Ground-camera eye height (m); evidence views may raise it. */
  let eye = 1.65;
  let frameStart = 0;
  let firstFrame = true;
  function draw(time: number) {
    if (firstFrame) {
      firstFrame = false;
      performance.mark('origins:first-frame');
    }
    if (last && time > last) fps = fps * 0.9 + 100 / (time - last);
    if (last) {
      times.push(time - last);
      if (times.length > 120) times.shift();
    }
    if (
      profile === 'AUTO' &&
      times.length === 60 &&
      times.reduce((a, b) => a + b) / 60 > 33
    ) {
      pixels = 0.65;
      renderer.setPixelRatio(pixels);
    }
    frameDelta = Math.min(0.1, (time - (last || time)) / 1000);
    last = time;
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    const key = [
      width,
      height,
      yaw,
      pitch,
      zoom,
      follow,
      cameraMode,
      embodied ? Math.floor(time / 16) : 0,
      selected(),
      follow ? Math.floor(time / 100) : 0,
      views()[0]?.tick,
      views()[0]?.actors.length,
    ].join();
    if (key === lastFrame && !mixers.size) {
      requestAnimationFrame(draw);
      return;
    }
    lastFrame = key;
    if (
      Math.floor(width * pixels) !== canvas.width ||
      Math.floor(height * pixels) !== canvas.height
    ) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      // Screen-space LOD: split at the same projected patch size (CSS px).
      tiles?.setView({ height, fov: camera.fov });
    }
    const name = selected(),
      all = views();
    if (name !== previous || stamp + 1 < (all[0]?.tick ?? 0)) {
      path.length = 0;
      stamp = -1;
      previous = name;
      trail.visible = false;
    }
    actors.forEach((g) => (g.visible = false));
    for (const r of all)
      for (const a of r.actors) {
        const g = actors.get(a.id) ?? model(a.id);
        g.visible = true;
        g.userData.animate?.(
          a.action,
          a.distance,
          time,
          !(w instanceof HabitatGlobe) &&
            (a.id === 'Nova' || a.id.startsWith('Scout')),
          w instanceof HabitatGlobe
            ? classify(locate(a.up), r.tick)
            : undefined,
        );
        g.position.copy(terrain(a.up));
        const basis =
          a.id === 'Nova' || a.id.startsWith('Scout') ? a : w.ground(a);
        g.quaternion.copy(frameOf(basis.up, basis.forward));
        if (embodied) {
          const body = characterBody(w, a, r.tick);
          const next = vec(body.position).divideScalar(w.radius);
          let pose = previousPoses.get(a.id);
          if (!pose || pose.tick !== r.tick) {
            pose = {
              tick: r.tick,
              old: pose?.now ?? next,
              now: next,
              changed: time,
            };
            previousPoses.set(a.id, pose);
          }
          const direction = g.position
            .copy(pose.old)
            .lerp(pose.now, Math.min(1, (time - pose.changed) / 160))
            .normalize()
            .toArray();
          const ground = physicalTerrain(w, direction, r.tick);
          g.position.copy(vec(ground.position)).divideScalar(w.radius);
          if (g.userData.glb) {
            // Humanoids stand along local gravity, not the slope normal.
            const radial = g.position.clone().normalize().toArray();
            g.quaternion.copy(frameOf(radial, tangent(radial, body.forward)));
          } else
            g.quaternion.copy(
              frameOf(ground.normal, tangent(ground.normal, body.forward)),
            );
          if (!a.id.startsWith('Deer-') && !g.userData.glb)
            g.scale.setScalar(body.height / (w.radius * 0.055));
        }
        if (a.id === name && r.tick !== stamp) {
          stamp = r.tick;
          path.push(g.position.clone().multiplyScalar(1.007));
          if (path.length > 242) path.shift();
          trail.geometry.dispose();
          trail.geometry = new T.BufferGeometry().setFromPoints(path);
          trail.visible = path.length > 1;
        }
      }
    for (const [id, model] of actors)
      if (!model.visible && id.startsWith('Deer-')) {
        scene.remove(model);
        actors.delete(id);
        previousPoses.delete(id);
        mixers.delete(id);
        model.userData.dispose?.();
      }
    if (library && exploration) drawWildlife(all, time);
    if (library && exploration) drawVessels(all, time);
    if (library && exploration) drawStores(all);
    if (tiles && exploration) drawFood(all);
    // Camera target: an NPC, or (M2R.1 observers) a wild animal or a vessel.
    const g = actors.get(name) ?? wild.get(name)?.g ?? hulls.get(name)?.g;
    shadow.visible = false;
    if (embodied) {
      const firstPerson = cameraMode === 'first';
      if (exploration && ['free', 'ground'].includes(cameraMode)) {
        const tick = all[0]?.tick ?? 0;
        const axis = (plus: string, minus: string) =>
          Number(keys.has(plus)) - Number(keys.has(minus));
        if (previousMode !== cameraMode) {
          flight.copy(camera.position);
          const origin =
            landmark && cameraMode === 'ground'
              ? vec(point(cell(...landmark), 0.39, -0.36))
              : (g?.position ?? camera.position);
          const up = origin.lengthSq()
            ? origin.clone().normalize().toArray()
            : ([1, 0, 0] as V);
          groundPose = {
            up,
            forward: tangent(
              up,
              landmark
                ? point(cell(...landmark), landmark[0] < 0 ? -1 : 1, -0.36)
                : Math.abs(up[1]) > 0.9
                  ? [1, 0, 0]
                  : [0, 1, 0],
            ),
          };
          oldYaw = yaw;
        }
        if (cameraMode === 'ground' && groundPose) {
          const radial = vec(groundPose.up);
          groundPose.forward = vec(groundPose.forward)
            .applyAxisAngle(radial, yaw - oldYaw)
            .toArray();
          oldYaw = yaw;
          groundPose = exploreGround(
            w,
            groundPose,
            axis('KeyW', 'KeyS') * frameDelta * 2,
            axis('KeyA', 'KeyD') * frameDelta * 2,
            tick,
          );
          const ground = physicalTerrain(w, groundPose.up, tick);
          camera.up.copy(vec(groundPose.up));
          cameraGoal
            .copy(vec(ground.position))
            .divideScalar(w.radius)
            .addScaledVector(camera.up, eye / w.radius);
          lookGoal
            .copy(cameraGoal)
            .addScaledVector(vec(groundPose.forward), 0.12)
            .addScaledVector(camera.up, -pitch * 0.12);
        } else {
          const up = flight.clone().normalize();
          const forward = new T.Vector3(
            -Math.cos(yaw) * Math.cos(pitch),
            -Math.sin(pitch),
            -Math.sin(yaw) * Math.cos(pitch),
          );
          const right = forward.clone().cross(up).normalize();
          const speed =
            (0.06 + Math.max(0, flight.length() - 1) * 0.6) * frameDelta;
          flight
            .addScaledVector(forward, axis('KeyW', 'KeyS') * speed)
            .addScaledVector(right, axis('KeyD', 'KeyA') * speed)
            .addScaledVector(up, axis('KeyE', 'KeyQ') * speed);
          const floor = physicalTerrain(
            w,
            flight.clone().normalize().toArray(),
            tick,
          ).height;
          flight.setLength(
            Math.max(
              1 + (floor + 0.35) / w.radius,
              Math.min(14, flight.length()),
            ),
          );
          camera.up.copy(up);
          cameraGoal.copy(flight);
          lookGoal.copy(flight).add(forward);
        }
      } else if (
        g?.visible &&
        ['region', 'follow', 'first'].includes(cameraMode)
      ) {
        const up = new T.Vector3(0, 1, 0).applyQuaternion(g.quaternion);
        const back = new T.Vector3(0, 0, 1).applyQuaternion(g.quaternion);
        camera.up.copy(up);
        cameraGoal
          .copy(g.position)
          .addScaledVector(
            up,
            firstPerson
              ? 0.05
              : cameraMode === 'region'
                ? 0.56 * zoom
                : 0.12 * zoom,
          )
          .addScaledVector(
            back,
            firstPerson
              ? -0.018
              : cameraMode === 'region'
                ? 0.24 * zoom
                : 0.23 * zoom,
          );
        lookGoal
          .copy(g.position)
          .addScaledVector(up, firstPerson ? 0.05 : 0.03)
          .addScaledVector(back, firstPerson ? -0.4 : 0);
        if (firstPerson) g.visible = false;
      } else {
        const d =
          cameraMode === 'free'
            ? Math.max(1.15, 3 * zoom)
            : exploration
              ? Math.max(1.06, 3.2 * zoom)
              : Math.max(1.8, 3.2 * zoom) / Math.min(1, camera.aspect);
        cameraGoal.set(
          Math.cos(yaw) * Math.cos(pitch) * d,
          Math.sin(pitch) * d,
          Math.sin(yaw) * Math.cos(pitch) * d,
        );
        camera.up.set(0, 1, 0);
        lookGoal.set(0, 0, 0);
      }
      if (!camera.position.lengthSq()) camera.position.copy(cameraGoal);
      const ease = exploration ? 1 - Math.exp(-frameDelta * 5) : 0.14;
      camera.position.lerp(cameraGoal, ease);
      look.lerp(lookGoal, ease);
      const clearance =
        exploration && camera.position.lengthSq()
          ? 1 +
            (physicalTerrain(
              w,
              camera.position.clone().normalize().toArray(),
              all[0]?.tick ?? 0,
            ).height +
              0.25) /
              w.radius
          : 1.002;
      if (camera.position.length() < clearance)
        camera.position.setLength(clearance);
      camera.lookAt(look);
      previousMode = cameraMode;
      if (exploration) {
        // Near plane in metres: 2.6 cm at R = 32 (as before), at most 10 cm
        // on larger planets (OPT.4; was 0.0008 radii = 41 cm at R = 512).
        const near =
          camera.position.length() < 1.25 ? Math.min(0.0008, 0.1 / w.radius) : 0.005;
        if (camera.near !== near) {
          camera.near = near;
          camera.updateProjectionMatrix();
        }
      }
      const selectStart = terrainProfiler.enabled ? performance.now() : 0;
      tiles?.select(
        camera.position,
        all[0]?.tick,
        exploration ? lodLevels : 0,
      );
      if (terrainProfiler.enabled)
        terrainProfiler.record('frame.select', performance.now() - selectStart);
      if (exploration) {
        for (const mixer of mixers.values()) mixer.update(frameDelta);
        // Atmospheric perspective: sky and haze near the ground, space above.
        const altitude = (camera.position.length() - 1) * w.radius;
        const t = T.MathUtils.smoothstep(altitude, 2, 26);
        (scene.background as T.Color).copy(skyColour).lerp(space, t);
        const fog = scene.fog as T.FogExp2;
        fog.color.copy(haze).lerp(new T.Color(0x173345), t);
        fog.density = T.MathUtils.lerp(1.6, 0.065, t);
        (stars.material as T.PointsMaterial).opacity = t;
        // The atmosphere shell is only meaningful from outside it.
        air.visible = altitude > 6;
        if (q.shadow) {
          // Keep a tight shadow frustum around what the camera looks at.
          const span = T.MathUtils.lerp(0.35, 1.1, t);
          const focus = look.clone();
          sun.target.position.copy(focus);
          sun.position.copy(focus).add(new T.Vector3(4, 4, 2).setLength(2));
          Object.assign(sun.shadow.camera, {
            left: -span,
            right: span,
            top: span,
            bottom: -span,
            near: 0.01,
            far: 5,
          });
          sun.shadow.camera.updateProjectionMatrix();
        }
      }
    } else if (follow && g?.visible) {
      const key = name + ':' + stamp;
      if (contact !== key) {
        contact = key;
        ray.set(
          g.position.clone().multiplyScalar(1.1),
          g.position.clone().normalize().negate(),
        );
        const hit = ray.intersectObject(scene.children[0], false)[0];
        if (hit?.face) {
          shadow.position
            .copy(hit.point)
            .addScaledVector(hit.face.normal, 0.0002);
          shadow.quaternion.setFromUnitVectors(
            new T.Vector3(0, 1, 0),
            hit.face.normal,
          );
        } else shadow.position.copy(g.position);
      }
      shadow.visible = true;
      g.position.copy(shadow.position);

      const up = new T.Vector3(0, 1, 0).applyQuaternion(g.quaternion),
        back = new T.Vector3(0, 0, 1).applyQuaternion(g.quaternion);
      camera.up.copy(up);
      camera.position
        .copy(g.position)
        .addScaledVector(up, 0.17 * zoom)
        .addScaledVector(back, 0.31 * zoom);
      camera.lookAt(g.position.clone().addScaledVector(up, 0.035));
    } else {
      const d = Math.max(1.13, (3.15 * zoom) / Math.min(1, camera.aspect));
      camera.position.set(
        Math.cos(yaw) * Math.cos(pitch) * d,
        Math.sin(pitch) * d,
        Math.sin(yaw) * Math.cos(pitch) * d,
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(0, 0, 0);
    }
    if (terrainProfiler.enabled) {
      // CPU time of the render call. It includes synchronous driver work
      // (geometry upload, shader compilation) but is not a GPU timing.
      const before = renderer.info.memory.geometries,
        programs = renderer.info.programs?.length ?? 0,
        t = performance.now();
      renderer.render(scene, camera);
      const ms = performance.now() - t;
      terrainProfiler.record('frame.render', ms);
      const uploaded = renderer.info.memory.geometries - before;
      if (uploaded > 0) {
        terrainProfiler.record('frame.renderWithNewGeometry', ms);
        terrainProfiler.count('frame.newGeometries', uploaded);
      } else terrainProfiler.record('frame.renderNoNewGeometry', ms);
      if ((renderer.info.programs?.length ?? 0) > programs) {
        terrainProfiler.record('frame.renderWithNewProgram', ms);
        terrainProfiler.count('frame.newPrograms', (renderer.info.programs?.length ?? 0) - programs);
      }
      terrainProfiler.frameRendered();
      // Unclamped interval between rendered frames (frameDelta is capped
      // at 100 ms for animation and must not be used for profiling).
      if (frameStart > 0) terrainProfiler.record('frame.interval', time - frameStart);
      frameStart = time;
    } else renderer.render(scene, camera);
    requestAnimationFrame(draw);
  }
  // Shader preparation (OPT.2R) before the first visible frame of the
  // exploration scene; ?warmup=async|sync|off (A/B measurement).
  const warmParam = new URLSearchParams(location.search).get('warmup');
  const warmMode: WarmupMode =
    warmParam === 'off' || warmParam === 'sync' || warmParam === 'async'
      ? warmParam
      : exploration && tiles
        ? 'async'
        : 'off';
  let warmup: WarmupResult | undefined;
  if (warmMode !== 'off' && tiles) {
    performance.mark('origins:warmup-start');
    warmShaders(renderer, scene, camera, { library, terrain: tiles.materials }, warmMode)
      .then(
        (r) => {
          warmup = r;
          performance.measure('origins:warmup', 'origins:warmup-start');
          if (terrainProfiler.enabled) {
            terrainProfiler.record('shader.warmup', r.ms);
            terrainProfiler.record('shader.warmupBlocking', r.blockingMs);
          }
        },
        (e) => console.warn('Shader warm-up failed; compiling on first use:', e),
      )
      .finally(() => requestAnimationFrame(draw));
  } else requestAnimationFrame(draw);
  return {
    /** Shader warm-up result (undefined until done or when disabled). */
    warmup: () => warmup ?? { mode: warmMode },
    scale,
    view: (mode: string) => {
      cameraMode = mode;
    },
    follow: () => (follow = !follow),
    interval: q.interval,
    metrics: () =>
      profile +
      ' · ' +
      pixels.toFixed(2) +
      '× · ' +
      renderer.info.render.calls +
      ' draws · RAF p50/p95 ' +
      [0.5, 0.95]
        .map((k) =>
          (
            [...times].sort((a, b) => a - b)[Math.floor(times.length * k)] ?? 0
          ).toFixed(1),
        )
        .join('/') +
      ' ms',
    landmark: (target: [number, number] | undefined) => {
      landmark = target;
      previousMode = '';
      cameraMode = 'ground';
    },
    position: () => camera.position.toArray(),
    detail: () => tiles?.group.children.length ?? 0,
    terrain: () => tiles?.stats(),
    /** Development profiling: summary of the terrain profiler and renderer. */
    profile: () => ({
      ...terrainProfiler.summary(),
      renderer: {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs?.length ?? 0,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        gl: (() => {
          const gl = renderer.getContext();
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          return {
            renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
            vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
            version: gl.getParameter(gl.VERSION),
            timerQuery: !!gl.getExtension('EXT_disjoint_timer_query_webgl2'),
          };
        })(),
      },
    }),
    profileReset: () => terrainProfiler.reset(),
    /** Rendered direction of an actor (presentation, for evidence tooling). */
    /** Wildlife presentation poses (evidence tooling). */
    wildlife: () => wildPoses(),
    /** natural8: berry bushes drawn bare (from the public food view). */
    food: () => ({ bare: bareShown, hiddenFruitInstances: tiles?.hiddenFruit() ?? 0 }),
    /** Vessel presentation poses (evidence tooling). */
    vessels: () => vesselPoses(),
    /** Boarding / landing transition length (ms; evidence tooling slows it to capture it). */
    rideMs: (ms: number) => (rideMs = Math.max(100, Math.min(10000, ms))),
    /**
     * Evidence overlay (M2R): rings at landing, berth and cargo
     * reservations (authoritative records passed in by the page; drawn
     * for the observer only, never part of any NPC observation).
     */
    marks: (list: { at: V; radius: number; kind: string }[]) => {
      for (const m of marks.children) (m as T.Mesh).geometry.dispose();
      marks.clear();
      const colour: Record<string, number> = { berth: 0x3fa7ff, landing: 0xffc23d, cargo: 0x6fe07a };
      for (const r of list) {
        const ring = new T.Mesh(new T.RingGeometry((r.radius - 0.08) / w.radius, r.radius / w.radius, 48), new T.MeshBasicMaterial({ color: colour[r.kind] ?? 0xffffff, side: T.DoubleSide, transparent: true, opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -4 }));
        const ground = Math.max(1, terrain(r.at).length());
        ring.position.copy(vec(r.at).multiplyScalar(ground + 0.15 / w.radius));
        ring.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), vec(r.at).normalize());
        ring.renderOrder = 10;
        marks.add(ring);
      }
      return marks.children.length;
    },
    actorUp: (id: string) => actors.get(id)?.position.clone().normalize().toArray(),
    /** Repeatable ground viewpoint for visual evidence (presentation only). */
    stand: (up: V, forward: V, lookPitch = 0.1, height = 1.65) => {
      eye = height;
      cameraMode = 'ground';
      previousMode = 'ground';
      landmark = undefined;
      const u = normal(up);
      groundPose = { up: u, forward: tangent(u, forward) };
      oldYaw = yaw;
      pitch = lookPitch;
    },
    /** Repeatable orbital viewpoint for visual evidence (presentation only). */
    orbit: (nextYaw: number, nextPitch: number, nextZoom: number) => {
      yaw = nextYaw;
      pitch = nextPitch;
      zoom = nextZoom;
      cameraMode = 'planet';
    },
    /**
     * Debug overlay (OPT.4R): an equirect RGBA image (row 0 = north) drawn
     * over the globe from orbit, or none. Presentation only.
     */
    overlay: (img?: { width: number; height: number; pixels: Uint8ClampedArray }) => {
      if (overlayMesh) {
        scene.remove(overlayMesh);
        overlayMesh.geometry.dispose();
        overlayMesh.material.map?.dispose();
        overlayMesh.material.dispose();
        overlayMesh = undefined;
      }
      if (!img) return;
      // DataTexture rows start at v = 0 (south): store the rows reversed.
      const rows = new Uint8Array(img.pixels.length),
        stride = img.width * 4;
      for (let j = 0; j < img.height; j++)
        rows.set(img.pixels.subarray(j * stride, (j + 1) * stride), (img.height - 1 - j) * stride);
      const map = new T.DataTexture(rows, img.width, img.height, T.RGBAFormat);
      map.colorSpace = T.SRGBColorSpace;
      map.magFilter = T.LinearFilter;
      map.minFilter = T.LinearFilter;
      map.needsUpdate = true;
      overlayMesh = new T.Mesh(
        new T.SphereGeometry(1.004, 192, 96),
        new T.MeshBasicMaterial({ map, transparent: true, depthTest: false, depthWrite: false }),
      );
      overlayMesh.renderOrder = 10;
      scene.add(overlayMesh);
    },
    triangles: () => renderer.info.render.triangles,
    memory: () => ({ ...renderer.info.memory }),
    fps: () => Math.round(fps),
    fpsExact: () => fps,
  };
}
