export type V = [number, number, number];
export type Pose = { up: V; forward: V };
export const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V, b: V): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const mix = (a: V, s: number, b: V, t: number): V => [
  a[0] * s + b[0] * t,
  a[1] * s + b[1] * t,
  a[2] * s + b[2] * t,
];
export function normal(v: V): V {
  const d = Math.hypot(...v);
  if (!Number.isFinite(d) || d < 1e-14) throw Error('Undefined direction');
  return [v[0] / d, v[1] / d, v[2] / d];
}
export const tangent = (n: V, v: V) => normal(mix(v, 1, n, -dot(v, n)));
export const gravity = (p: V): V => normal([-p[0], -p[1], -p[2]]);
const rad = Math.PI / 180;
export const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
export class SphericalWorld {
  constructor(
    readonly radius = 32,
    readonly seed = 73,
  ) {
    if (
      !Number.isFinite(radius) ||
      radius < 10 ||
      radius > 1e7 ||
      !Number.isSafeInteger(seed) ||
      seed < 0 ||
      seed > 0xffffffff
    )
      throw Error('Planet bounds');
  }
  at(lat: number, lon: number, alt = 0): V {
    if (
      Math.abs(lat) > 90 ||
      alt <= -this.radius ||
      ![lat, lon, alt].every(Number.isFinite)
    )
      throw Error('Coordinates');
    const y = lat * rad,
      x = wrap(lon) * rad,
      d = this.radius + alt;
    return [
      d * Math.cos(y) * Math.cos(x),
      d * Math.sin(y),
      d * Math.cos(y) * Math.sin(x),
    ];
  }
  coords(p: V) {
    const [x, y, z] = normal(p);
    return {
      latitude: Math.atan2(y, Math.hypot(x, z)) / rad,
      longitude: Math.hypot(x, z) < 1e-14 ? 0 : wrap(Math.atan2(z, x) / rad),
      altitude: Math.hypot(...p) - this.radius,
    };
  }
  distance(a: V, b: V) {
    const x = normal(a),
      y = normal(b);
    return this.radius * Math.atan2(Math.hypot(...cross(x, y)), dot(x, y));
  }
  // Rotate the radial/tangent pair together, including at the poles.
  travel(p: Pose, d: number): Pose {
    const n = normal(p.up),
      f = tangent(n, p.forward),
      a = d / this.radius,
      c = Math.cos(a),
      s = Math.sin(a);
    const up = normal(mix(n, c, f, s));
    return { up, forward: tangent(up, mix(f, c, n, -s)) };
  }
  terrain(v: V) {
    const [x, y, z] = normal(v),
      k = (this.seed % 97) * 0.13;
    const ridge =
      Math.sin(5 * x + k) * Math.cos(4 * z - k) +
      0.45 * Math.sin(9 * y + 4 * x) +
      0.22 * Math.cos(17 * z + 9 * y);
    const river = Math.abs(y - 0.15 * Math.sin(8 * z + k) - 0.18);
    const lake = 1 - dot([x, y, z], normal([0.7, 0.3, -0.6]));
    const h = Math.min(ridge + 0.28, river * 13 - 0.12, lake * 24 - 0.18);
    const climate =
      Math.abs(y) > 0.79
        ? 'polar'
        : Math.abs(y) < 0.3
          ? 'tropical'
          : 'temperate';
    const biome =
      h < 0
        ? ridge < -0.28
          ? 'ocean'
          : lake < 0.008
            ? 'lake'
            : 'river'
        : h > 1
          ? 'mountain'
          : climate === 'polar'
            ? 'tundra'
            : h < 0.18
              ? 'valley'
              : Math.sin(7 * x + 5 * y + k) > 0
                ? 'forest'
                : 'grassland';
    return {
      climate,
      biome,
      height: Math.max(0, h) * this.radius * 0.019,
      water: h < 0,
    };
  }
  surface(v: V, rough = true): V {
    const u = normal(v);
    return mix(u, this.radius + (rough ? this.terrain(u).height : 0), u, 0);
  }
  // Estimate the elevated mesh basis in two orthogonal surface directions.
  ground(p: Pose): Pose {
    const slope = (forward: V) => {
      const sample = (sign: number) =>
        this.surface(
          this.travel({ ...p, forward }, sign * this.radius * 1e-5).up,
        );
      return normal(mix(sample(1), 1, sample(-1), -1));
    };
    const forward = slope(p.forward),
      right = slope(cross(p.up, p.forward));
    return { up: normal(cross(forward, right)), forward };
  }
  // Select only among waypoints already supplied by the caller.
  waypoint(
    p: Pose,
    known: V[],
    biome: ReturnType<SphericalWorld['terrain']>['biome'],
  ) {
    return known
      .filter((v) => this.terrain(v).biome === biome)
      .sort((a, b) => this.distance(p.up, a) - this.distance(p.up, b))[0];
  }
  // Local steering for a supplied waypoint only. Never called by Q1.
  navigate(
    p: Pose,
    destination: V,
    step: number,
    dry = true,
    avoidMountains = true,
  ) {
    if (!Number.isFinite(step) || step <= 0) throw Error('Invalid step');
    const target = normal(destination),
      left = this.distance(p.up, target);
    if (left < 1e-9) return p;
    const dir =
      Math.abs(dot(p.up, target)) > 1 - 1e-13
        ? p.forward
        : tangent(p.up, target);
    for (const angle of [0, 0.5, -0.5, 1, -1, 1.5, -1.5]) {
      const forward = mix(
        dir,
        Math.cos(angle),
        cross(p.up, dir),
        Math.sin(angle),
      );
      const next = this.travel({ ...p, forward }, Math.min(left, step)),
        t = this.terrain(next.up);
      if (!((dry && t.water) || (avoidMountains && t.biome === 'mountain')))
        return next;
    }
    return p;
  }
}
export const faces = ['E', 'W', 'N', 'S', 'F', 'B'] as const;
export type Face = (typeof faces)[number];
export const axes: Record<Face, V> = {
  E: [1, 0, 0],
  W: [-1, 0, 0],
  N: [0, 1, 0],
  S: [0, -1, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
};
export function region(n: V): Face {
  return faces.reduce((best, f) =>
    dot(axes[f], n) > dot(axes[best], n) ? f : best,
  );
}
export const neighbours = (f: Face) =>
  faces.filter((g) => dot(axes[f], axes[g]) === 0);
export function orbit(radius = 32, count = 240, tolerance = 1e-8) {
  const w = new SphericalWorld(radius),
    start: Pose = { up: [1, 0, 0], forward: [0, 0, 1] };
  let p = start;
  const visited = new Set<Face>();
  for (let i = 0; i < count; i++) {
    p = w.travel(p, (2 * Math.PI * radius) / count);
    visited.add(region(p.up));
  }
  const error = w.distance(start.up, p.up);
  return {
    error,
    visited,
    passed:
      error <= tolerance &&
      visited.size === 4 &&
      dot(start.forward, p.forward) > 1 - 1e-10,
  };
}
