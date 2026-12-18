import { characterBody, physicalTerrain } from '../biosphere/body';
import { terrainTiles } from '../biosphere/mesh';
import { HabitatGlobe } from '../biosphere/globe';
import { locate, terrain as classify } from '../biosphere/terrain';
import { actors as humanoids, forest, quality } from './art';
import * as T from 'three';
import { SphericalWorld, normal, tangent, type V } from './geometry';
import type { View } from './simulation';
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
) {
  const profile = new URLSearchParams(location.search).get('quality') ?? 'AUTO';
  const q = quality(profile, matchMedia('(pointer:coarse)').matches);
  const human = humanoids(q);
  const times: number[] = [];
  let pixels = q.pixels;
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(42, 1, 0.005, 60);
  const globe = new T.IcosahedronGeometry(1, q.detail),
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
  const tiles = embodied ? terrainTiles(w) : undefined;
  if (tiles) {
    scene.children[0].visible = false;
    scene.add(tiles.group);
  }
  scene.add(new T.HemisphereLight(0xfff8e0, 0xaccfe8, 1.65));
  const sun = new T.DirectionalLight(0xffefcf, 2.1);
  sun.position.set(4, 4, 2);
  scene.add(sun, forest(w, q));
  scene.fog = new T.FogExp2(0x173345, 0.065);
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
  scene.add(
    new T.Points(sky, new T.PointsMaterial({ color: 0xb1dad8, size: 0.035 })),
  );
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
  const scale = (factor: number) =>
    (zoom = T.MathUtils.clamp(zoom * factor, 0.41, 2));
  canvas.onwheel = (e) => {
    e.preventDefault();
    scale(Math.exp(e.deltaY * 0.001));
  };
  const deerShape = new T.SphereGeometry(0.5, 7, 6);
  const hide = new T.MeshStandardMaterial({ color: 0xc78151 });
  function model(id: string) {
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
  function draw(time: number) {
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
    if (key === lastFrame) {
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
          g.quaternion.copy(
            frameOf(ground.normal, tangent(ground.normal, body.forward)),
          );
          if (!a.id.startsWith('Deer-'))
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
      }
    const g = actors.get(name);
    shadow.visible = false;
    if (embodied) {
      const firstPerson = cameraMode === 'first';
      if (g?.visible && ['region', 'follow', 'first'].includes(cameraMode)) {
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
      camera.position.lerp(cameraGoal, 0.14);
      look.lerp(lookGoal, 0.14);
      if (camera.position.length() < 1.002) camera.position.setLength(1.002);
      camera.lookAt(look);
      tiles?.select(camera.position, all[0]?.tick);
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
    renderer.render(scene, camera);
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  return {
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
    fps: () => Math.round(fps),
  };
}
