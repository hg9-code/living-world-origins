import * as T from 'three';

export const stream = (z: number) => 3 + 4 * Math.sin(z * 0.16);
export const inWater = (x: number, z: number) => Math.abs(x - stream(z)) < 2.2;

export function glade() {
  const scene = new T.Scene();
  scene.background = new T.Color(0xffefd0);
  scene.fog = new T.FogExp2(0xffefd0, 0.021);
  const sun = new T.DirectionalLight(0xffe6bc, 2.1);
  sun.position.set(-20, 30, -12);
  scene.add(sun, new T.HemisphereLight(0xfffaff, 0x899970, 1.8));

  let seed = 12345678;
  const random = () =>
    (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  const pick = (colors: number[]) =>
    colors[Math.floor(random() * colors.length)];
  const material = new T.MeshLambertMaterial({ flatShading: true });
  const cone = new T.ConeGeometry(1, 1, 8);
  const stone = new T.DodecahedronGeometry(1);
  const box = new T.BoxGeometry();
  const disk = new T.CircleGeometry(1, 12).rotateX(-Math.PI / 2);
  const groups = new Map<T.BufferGeometry, Array<[T.Matrix4, T.Color]>>();
  const part = (
    geo: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    angle = 0,
  ) => {
    const matrix = new T.Matrix4()
      .makeRotationY(angle)
      .scale(new T.Vector3(w, h, d))
      .setPosition(x, y, z);
    if (!groups.has(geo)) groups.set(geo, []);
    groups.get(geo)!.push([matrix, new T.Color(color)]);
  };
  part(box, 0xa9bf58, 0, -0.5, 0, 180, 1, 180);
  for (let i = 0; i < 42; i++) {
    const a = i * 2.4,
      r = 63 + random() * 14;
    part(
      cone,
      0x496673,
      Math.sin(a) * r,
      0,
      Math.cos(a) * r,
      24,
      25 + random() * 50,
      22,
      a,
    );
  }
  // Continuous strips follow the same river centreline as the wading check.
  for (const [width, y, color] of [
    [3, 0.012, 0xe4c17e],
    [2.2, 0.03, 0x42b7bc],
  ]) {
    const vertices: number[] = [];
    for (let i = -80; i < 80; i++) {
      const a = stream(i),
        b = stream(i + 1);
      vertices.push(
        a - width,
        y,
        i,
        b - width,
        y,
        i + 1,
        a + width,
        y,
        i,
        a + width,
        y,
        i,
        b - width,
        y,
        i + 1,
        b + width,
        y,
        i + 1,
      );
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    geo.computeVertexNormals();
    scene.add(new T.Mesh(geo, new T.MeshLambertMaterial({ color })));
  }
  for (let i = 0; i < 420; i++) {
    const z = random() * 100 - 50;
    part(
      disk,
      0xb0f2df,
      stream(z) + random() * 4 - 2,
      0.04,
      z,
      0.05 + random() * 0.45,
      1,
      0.022,
    );
  }
  for (let i = 0; i < 950; i++) {
    const x = random() * 108 - 54,
      z = random() * 108 - 54;
    if (Math.abs(x - stream(z)) < 4 || Math.hypot(x, z - 5) < 10) continue;
    const s = 0.55 + random() * 0.95;
    part(
      disk,
      0x719044,
      x + s * 0.65,
      0.01,
      z + s * 0.3,
      2.3 * s,
      1,
      1.35 * s,
      -0.45,
    );
    part(box, 0x644230, x, 1.5 * s, z, 0.38 * s, 3 * s, 0.38 * s);
    const green = pick([0x195348, 0x206559, 0x377c48, 0x568b3d]);
    for (let k = 0; k < 3; k++) {
      const w = (1.75 - k * 0.32) * s;
      part(cone, green, x, (2.5 + 1.24 * k) * s, z, w, 3.3 * s, w, k);
    }
  }
  for (let i = 0; i < 420; i++) {
    const z = random() * 84 - 42,
      x =
        i < 160
          ? stream(z) + (random() < 0.5 ? -1 : 1) * (2.1 + random())
          : random() * 84 - 42;
    const s = 0.08 + random() ** 3 * 0.71;
    part(
      stone,
      pick([0x807d72, 0xa29d87, 0x656e68]),
      x,
      0.05,
      z,
      s,
      s * 0.86,
      s * 0.82,
      z,
    );
  }
  for (let i = 0; i < 5200; i++) {
    const x = random() * 76 - 38,
      z = random() * 76 - 38;
    if (Math.abs(x - stream(z)) < 3) continue;
    const h = 0.12 + random() * 0.26;
    part(
      cone,
      pick([0x829e39, 0x689535, 0xc0cd54]),
      x,
      h / 2,
      z,
      0.085,
      h,
      0.085,
    );
    if (i % 5 === 0)
      part(
        stone,
        pick([0xfffaf0, 0xffbb17, 0xf67b46]),
        x,
        h,
        z,
        0.09,
        0.07,
        0.09,
      );
  }
  for (const [geo, items] of groups) {
    const mesh = new T.InstancedMesh(geo, material, items.length);
    items.forEach(([matrix, color], i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, color);
    });
    scene.add(mesh);
  }

  return explorer(scene);
}

export function explorer(scene: T.Scene) {
  const disk = new T.CircleGeometry(1, 12).rotateX(-Math.PI / 2);
  const player = new T.Group();
  scene.add(player);
  function piece(
    geo: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
  ) {
    const mesh = new T.Mesh(geo, new T.MeshLambertMaterial({ color }));
    mesh.position.set(x, y, z);
    player.add(mesh);
    return mesh;
  }
  const legs = [-0.13, 0.13].map((x) =>
    piece(new T.BoxGeometry(0.19, 0.62, 0.23), 0x293d43, x, 0.32, 0),
  );
  piece(new T.CapsuleGeometry(0.32, 0.33, 3, 8), 0xcd4621, 0, 0.92, 0);
  piece(new T.SphereGeometry(0.27, 12, 8), 0xa66443, 0, 1.48, 0);
  piece(new T.CylinderGeometry(0.42, 0.43, 0.06, 14), 0xffbd51, 0, 1.59, 0);
  piece(new T.CylinderGeometry(0.21, 0.29, 0.2, 14), 0xe79a32, 0, 1.7, 0);
  piece(new T.BoxGeometry(0.47, 0.52, 0.24), 0x563325, 0, 0.96, 0.29);
  piece(new T.BoxGeometry(0.51, 0.16, 0.26), 0x93603c, 0, 1.13, 0.29);
  const shadow = piece(disk, 0x657337, 0, 0.02, 0);
  shadow.scale.set(0.51, 1, 0.4);
  return { scene, player, legs, shadow };
}
