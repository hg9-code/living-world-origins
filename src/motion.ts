export const limit = 32;
export const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));

export function travel(
  x: number,
  z: number,
  right: number,
  back: number,
  yaw: number,
  seconds: number,
) {
  const scale = (5 * seconds) / Math.max(1, Math.hypot(right, back));
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  return {
    x: clamp(x + scale * (right * cos + back * sin), -limit, limit),
    z: clamp(z + scale * (back * cos - right * sin), -limit, limit),
  };
}
