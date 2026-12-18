import {
  axes,
  cross,
  dot,
  faces,
  mix,
  normal,
  region,
  type V,
  type Face,
} from '../planet/geometry';
export const size = 33,
  half = 16;
export const cell = (x: number, y: number, f: Face = 'E') =>
  faces.indexOf(f) * size * size + (y + half) * size + x + half;
export function decode(n: number) {
  return {
    f: faces[Math.floor(n / (size * size))],
    x: (n % size) - half,
    y: (Math.floor(n / size) % size) - half,
  };
}
export function basis(f: Face) {
  const up = axes[f],
    north: V = Math.abs(up[1]) ? [1, 0, 0] : [0, 1, 0];
  return { up, north, east: cross(up, north) };
}
export function point(n: number, dx = 0, dy = 0) {
  const { x, y, f } = decode(n),
    { up, north, east } = basis(f);
  return normal(mix(mix(up, size / 2, east, x + dx), 1, north, y + dy));
}
export function locate(v: V) {
  const f = region(v),
    { up, north, east } = basis(f);
  const pos = (d: V) =>
    Math.max(
      -half,
      Math.min(half, Math.round(((dot(v, d) / dot(v, up)) * size) / 2)),
    );
  return cell(pos(east), pos(north), f);
}
export const adjacent = (n: number) =>
  [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
  ].map(([x, y]) => locate(point(n, x, y)));
export const kinds = [
  'grass',
  'forest',
  'ford',
  'deep',
  'bridge',
  'ocean',
  'cliff',
  'ridge',
  'pass',
  'heat',
  'rock',
  'ice',
  'cold',
  'scree',
] as const;
export type Kind = (typeof kinds)[number];
export function terrain(n: number, tick: number): Kind {
  const { x, y, f } = decode(n);
  if (f === 'W' && Math.abs(x) > 8) return 'ocean';
  if (f === 'S' && y < -5) return x < 0 ? 'ice' : 'cold';
  if (f !== 'E') return x < -6 ? 'forest' : 'grass';
  if (x >= 12) return 'ocean';
  if (x === 3)
    return y === -6 ? 'bridge' : y === 2 && tick % 120 < 75 ? 'ford' : 'deep';
  if (x === -4) return y === -2 ? 'pass' : y >= 4 ? 'ridge' : 'cliff';
  if (y === 0 && x === -2) return 'heat';
  if (x === -5 && y >= 3) return 'scree';
  if (x === 1 && y === 4) return 'rock';
  return y >= 4 && y <= 7 ? 'forest' : 'grass';
}
export function surface(k: Kind) {
  const bed =
    k === 'ford'
      ? -0.32
      : k === 'deep' || k === 'bridge'
        ? -2
        : k === 'ocean'
          ? -10
          : 0;
  const elevation =
    k === 'rock'
      ? 1
      : k === 'cliff'
        ? 4
        : k === 'ridge'
          ? 2
          : k === 'pass'
            ? 0.14
            : bed;
  return {
    kind: k,
    elevation,
    waterLevel: 0,
    slope: k === 'cliff' ? 88 : k === 'ridge' ? 54 : k === 'pass' ? 19 : 0,
    step: k === 'rock' ? 1 : k === 'cliff' ? 4 : k === 'pass' ? 0.14 : 0,
    width: k === 'rock' ? 0 : k === 'pass' ? 1 : 2,
    depth: Math.max(0, -bed),
    current: k === 'ford' ? 0.4 : k === 'deep' ? 2 : 0,
    rough:
      k === 'forest' || k === 'ice' || k === 'scree'
        ? 1
        : k === 'pass'
          ? 0.6
          : 0,
    risk:
      k === 'cold'
        ? 0.7
        : k === 'ice'
          ? 0.35
          : k === 'scree'
            ? 0.45
            : k === 'heat'
              ? 0.9
              : k === 'ford'
                ? 0.16
                : k === 'pass'
                  ? 0.08
                  : 0,
  };
}
export const walker = {
  slope: 32,
  step: 0.3,
  width: 0.55,
  wade: 0.5,
  current: 0.8,
  speed: 1.6,
  efficiency: 1,
};
export function evaluate(
  t: ReturnType<typeof surface>,
  cap = walker,
  metres = 1,
  riskWeight = 6,
) {
  const reasons: string[] = [];
  const depth = t.kind === 'bridge' ? 0 : t.depth;
  if (t.kind === 'ocean' || t.kind === 'deep' || depth > cap.wade)
    reasons.push('depth');
  if (t.kind !== 'bridge' && t.current > cap.current) reasons.push('current');
  if (t.slope > cap.slope) reasons.push('slope');
  if (t.step > cap.step) reasons.push('step');
  if (t.width < cap.width) reasons.push('width');
  const effort = 1 + t.rough + depth + t.slope / 30;
  const time = (metres * effort) / cap.speed;
  const energy = Math.min(1, (metres * 0.004 * effort) / cap.efficiency);
  return {
    traversable: !reasons.length,
    reasons,
    mode: depth ? 'wade' : t.slope ? 'climb' : 'walk',
    time,
    energy,
    risk: t.risk,
    cost: reasons.length ? Infinity : time + energy * 10 + t.risk * riskWeight,
    required: { slope: t.slope, step: t.step, width: t.width, wade: depth },
  };
}
// Great-circle arcs project to straight chords. Split first at cube face
// boundaries, then at every grid plane crossed on each face.
export function segment(a: V, b: V) {
  if (dot(a, b) <= 0) throw Error('Split long arc');
  const cuts = [0, 1];
  function split(d: V, lo = 0, hi = 1) {
    const s = dot(d, a),
      t = dot(d, b),
      u = s / (s - t);
    if (u > lo && u < hi) cuts.push(u);
  }
  for (let i = 0; i < 3; i++)
    for (let j = i + 1; j < 3; j++)
      for (const sign of [-1, 1]) {
        const v: V = [0, 0, 0];
        v[i] = 1;
        v[j] = sign;
        split(v);
      }
  const at = (u: number) => mix(a, 1 - u, b, u);
  const sorted = cuts.slice().sort((x, y) => x - y);
  for (let i = 1; i < sorted.length; i++) {
    const lo = sorted[i - 1],
      hi = sorted[i],
      f = region(at((lo + hi) / 2)),
      { up, north, east } = basis(f);
    for (const d of [north, east]) {
      const index = (u: number) =>
        Math.floor(((dot(at(u), d) / dot(at(u), up) + 1) * size) / 2);
      const x = index(lo),
        y = index(hi);
      for (let k = Math.min(x, y) + 1; k <= Math.max(x, y); k++)
        split(mix(d, 1, up, 1 - (2 * k) / size), lo, hi);
    }
  }
  cuts.sort((x, y) => x - y);
  const result = new Set([locate(a)]);
  for (let i = 1; i < cuts.length; i++)
    result.add(locate(at((cuts[i - 1] + cuts[i]) / 2)));
  result.add(locate(b));
  return [...result];
}
export const statuses = [
  'PATH_FOUND',
  'PARTIAL_PATH',
  'PATH_BLOCKED',
  'DESTINATION_UNREACHABLE',
  'INSUFFICIENT_INFORMATION',
  'REPLAN_REQUIRED',
  'NO_SAFE_ROUTE',
  'UNSUPPORTED_MOVEMENT_MODE',
] as const;
export type Journey = {
  goal: number;
  route: number[];
  status: (typeof statuses)[number];
  attempts: number;
  seen: number[];
  rejected: number[];
  exposure: number;
};
export const journey = (goal: number): Journey => ({
  goal,
  route: [],
  status: 'REPLAN_REQUIRED',
  attempts: 0,
  seen: [],
  rejected: [],
  exposure: 0,
});
