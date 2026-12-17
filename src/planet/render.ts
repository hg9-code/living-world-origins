import * as T from 'three';
import { SphericalWorld, normal, type V } from './geometry';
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
) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(42, 1, 0.005, 60);
  const globe = new T.IcosahedronGeometry(1, 28),
    positions = globe.getAttribute('position'),
    colors: number[] = [];
  const terrain = (n: V) => vec(w.surface(n)).divideScalar(w.radius);
  for (let i = 0; i < positions.count; i++) {
    const v = normal([positions.getX(i), positions.getY(i), positions.getZ(i)]);
    const p = terrain(v),
      t = w.terrain(v);
    positions.setXYZ(i, p.x, p.y, p.z);
    colors.push(...new T.Color(palette[t.biome]).toArray());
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
  scene.add(new T.HemisphereLight(0xfff8e0, 0xaccfe8, 1.65));
  const sun = new T.DirectionalLight(0xffefcf, 2.1);
  sun.position.set(4, 4, 2);
  scene.add(sun);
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
  const light = new T.MeshBasicMaterial({ color: 0xffbf55 });
  function model(id: string) {
    const animal = id.startsWith('Deer'),
      g = new T.Group();
    const mat =
      id === 'Nova'
        ? light
        : new T.MeshBasicMaterial({ color: animal ? 0xd78952 : 0xfff6df });
    const part = (
      x: number,
      y: number,
      z: number,
      a: number,
      b: number,
      c: number,
    ) => {
      const mesh = new T.Mesh(new T.BoxGeometry(a, b, c), mat);
      mesh.position.set(x, y, z);
      g.add(mesh);
    };
    part(0, 0.026, 0, 0.017, 0.024, animal ? 0.038 : 0.011);
    part(0, 0.047, animal ? -0.019 : 0, 0.015, 0.015, 0.015);
    for (const x of [-1, 1]) {
      part(x * 0.005, 0.009, 0, 0.006, 0.018, 0.007);
      part(
        x * (animal ? 0.005 : 0.012),
        animal ? 0.009 : 0.027,
        animal ? -0.015 : 0,
        0.006,
        0.018,
        0.006,
      );
    }
    scene.add(g);
    actors.set(id, g);
    return g;
  }
  function draw(time: number) {
    if (last && time > last) fps = fps * 0.9 + 100 / (time - last);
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
      selected(),
      views()[0]?.tick,
      views()[0]?.actors.length,
    ].join();
    if (key === lastFrame) {
      requestAnimationFrame(draw);
      return;
    }
    lastFrame = key;
    if (width !== canvas.width || height !== canvas.height) {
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
        g.position.copy(terrain(a.up));
        const basis =
          a.id === 'Nova' || a.id.startsWith('Scout') ? a : w.ground(a);
        g.quaternion.copy(frameOf(basis.up, basis.forward));
        if (a.id === name && r.tick !== stamp) {
          stamp = r.tick;
          path.push(g.position.clone().multiplyScalar(1.007));
          if (path.length > 242) path.shift();
          trail.geometry.dispose();
          trail.geometry = new T.BufferGeometry().setFromPoints(path);
          trail.visible = path.length > 1;
        }
      }
    const g = actors.get(name);
    if (follow && g?.visible) {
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
    follow: () => (follow = !follow),
    fps: () => Math.round(fps),
  };
}
