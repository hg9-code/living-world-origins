import * as T from 'three';
import type { Choice } from '../rl/policy';
import { SphericalWorld, type V } from './geometry';
export const profiles = {
  LOW_MOBILE: {
    detail: 18,
    trees: 320,
    pixels: 0.72,
    shadow: 0,
    segments: 5,
    interval: 300,
  },
  MID_MOBILE: {
    detail: 26,
    trees: 800,
    pixels: 0.9,
    shadow: 0,
    segments: 7,
    interval: 220,
  },
  DESKTOP_INTEGRATED: {
    detail: 38,
    trees: 2200,
    pixels: 1,
    shadow: 0,
    segments: 9,
    interval: 150,
  },
  DESKTOP_HIGH: {
    detail: 60,
    trees: 5400,
    pixels: 1.4,
    shadow: 1024,
    segments: 12,
    interval: 150,
  },
};
export type Quality = (typeof profiles)[keyof typeof profiles];
/** M2R.1 LAN demo names for the existing profiles (rendering only). */
export const profileAliases: Record<string, keyof typeof profiles> = {
  DESKTOP_MEDIUM: 'DESKTOP_INTEGRATED',
  MOBILE_LOW: 'LOW_MOBILE',
};
export const profileName = (name: string | null) => (name && profileAliases[name]) || name;
export function quality(name: string | null, small: boolean) {
  name = profileName(name);
  return name && Object.hasOwn(profiles, name)
    ? profiles[name as keyof typeof profiles]
    : small
      ? profiles.MID_MOBILE
      : profiles.DESKTOP_INTEGRATED;
}
export function activity(action: Choice, fast: boolean) {
  switch (action) {
    case 'move':
      return fast ? 'run' : 'walk';
    case 'retreat':
      return 'walk';
    case 'left':
    case 'right':
      return 'turn';
    case 'consume':
      return 'eat';
    case 'drink':
      return 'drink';
    case 'interact':
      return 'observe';
    case 'rest':
      return 'rest';
    default:
      return 'idle';
  }
}
export function actors(q: Quality) {
  const sphere = new T.SphereGeometry(1, q.segments, q.segments);
  const materials = new Map<number, T.MeshStandardMaterial>();
  return (id: string) => {
    const g = new T.Group(),
      body = new T.Group();
    g.add(body);
    const skin = 0xbc7953,
      cloth = id === 'Nova' ? 0xffb335 : 0x58d6cb,
      dark = 0x293533;
    function part(
      parent: T.Group,
      color: number,
      x: number,
      y: number,
      z: number,
      a: number,
      b: number,
      c: number,
    ) {
      if (!materials.has(color))
        materials.set(color, new T.MeshStandardMaterial({ color }));
      const mesh = new T.Mesh(sphere, materials.get(color));
      mesh.scale.set(a, b, c);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      mesh.castShadow = true;
      return mesh;
    }
    part(body, cloth, 0, 0.033, 0, 0.0078, 0.012, 0.005);
    const head = part(body, skin, 0, 0.049, 0, 0.0048, 0.0057, 0.0049);
    part(body, cloth, 0, 0.04, 0, 0.01, 0.0045, 0.005);
    part(body, dark, 0, 0.024, 0, 0.0075, 0.004, 0.005);
    if (q.segments > 5) {
      part(body, 0x39271f, 0, 0.052, 0.001, 0.005, 0.0035, 0.005);
      part(body, skin, 0, 0.049, -0.0046, 0.001, 0.001, 0.0013);
      part(body, 0x724629, 0, 0.035, 0.005, 0.005, 0.007, 0.0026);
      part(body, 0xb57b46, 0, 0.036, 0.007, 0.0048, 0.0022, 0.0012);
    }
    function limb(x: number, y: number, arm: boolean) {
      const joint = new T.Group();
      joint.position.set(x, y, 0);
      body.add(joint);
      const r = arm ? 0.0023 : 0.003;
      const lower = new T.Group();
      if (q.segments === 5)
        part(joint, arm ? skin : dark, 0, -0.011, 0, r, 0.012, r);
      else {
        part(
          joint,
          arm ? cloth : dark,
          0,
          -0.005,
          0,
          r * 1.14,
          0.007,
          r * 1.15,
        );
        joint.add(lower);
        lower.position.y = -0.011;
        part(lower, arm ? skin : dark, 0, -0.005, 0, r * 0.91, 0.0068, r);
        part(
          lower,
          arm ? skin : 0x452a18,
          0,
          -0.011,
          -0.001,
          r,
          0.002,
          r * 1.35,
        );
      }
      return { joint, lower };
    }
    const arms = [limb(-0.009, 0.041, true), limb(0.009, 0.041, true)];
    const legs = [limb(-0.004, 0.024, false), limb(0.004, 0.024, false)];
    g.userData.animate = (
      a: Choice,
      d: number,
      t: number,
      fast: boolean,
      footing?: string,
    ) => {
      const state = activity(a, fast);
      const wave =
        state === 'walk' || state === 'run'
          ? Math.sin(d * (footing ? 4 : 105)) *
            (fast
              ? 0.84
              : footing === 'ford' || footing === 'pass'
                ? 0.76
                : 0.56)
          : 0;
      body.position.y =
        state === 'rest' ? -0.018 : 0.022 * (Math.cos(wave) - 1);
      head.position.y = 0.049 + 0.0004 * Math.sin(t * 0.003);
      body.rotation.y = state === 'turn' ? (a === 'left' ? 0.28 : -0.28) : 0;
      for (let i = 0; i < 2; i++) {
        legs[i].joint.rotation.x =
          state === 'rest' ? 1.35 : wave * (i ? 1 : -1);
        legs[i].lower.rotation.x = -Math.max(0, legs[i].joint.rotation.x) * 0.8;
        arms[i].lower.rotation.x =
          state === 'drink' || state === 'eat' ? 1.9 : fast ? 0.65 : 0.25;
        arms[i].joint.rotation.x =
          state === 'drink'
            ? 0.85
            : state === 'eat'
              ? 0.62
              : state === 'observe'
                ? 1.15
                : -legs[i].joint.rotation.x * 0.8;
      }
    };
    return g;
  };
}
export function forest(w: SphericalWorld, q: Quality) {
  const trees = new T.InstancedMesh(
    new T.LatheGeometry(
      [
        [0, -0.009],
        [0.001, -0.009],
        [0.001, -0.005],
        [0.005, -0.005],
        [0.002, 0],
        [0.004, 0],
        [0.001, 0.005],
        [0.003, 0.005],
        [0, 0.012],
      ].map(([x, y]) => new T.Vector2(x, y)),
      5,
    ),
    new T.MeshStandardMaterial({ color: 0x317656, flatShading: true }),
    q.trees,
  );
  const tree = new T.Object3D(),
    axis = new T.Vector3(0, 1, 0);
  let n = 0;
  for (let i = 0; i < q.trees; i++) {
    const y = 1 - (2 * (i + 0.5)) / q.trees,
      r = Math.sqrt(1 - y * y),
      a = i * 2.399963 + w.seed;
    const v: V = [r * Math.cos(a), y, r * Math.sin(a)];
    if (w.terrain(v).biome !== 'forest') continue;
    tree.position.set(...w.surface(v)).multiplyScalar(1.005 / w.radius);
    tree.quaternion.setFromUnitVectors(axis, new T.Vector3(...v));
    tree.scale.setScalar(0.85 + 0.3 * Math.sin(i));
    tree.updateMatrix();
    trees.setColorAt(
      n,
      new T.Color().setScalar(0.85 + 0.32 * Math.sin(i * 37)),
    );
    trees.setMatrixAt(n++, tree.matrix);
  }
  trees.count = n;
  trees.castShadow = true;
  return trees;
}
