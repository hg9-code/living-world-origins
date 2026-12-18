// Seeded 3D gradient noise shared by relief and geography (no Three.js).
function permutation(seed: number) {
  const p = new Uint8Array(512);
  const base = Array.from({ length: 256 }, (_, i) => i);
  let s = (seed >>> 0) ^ 0x9e3779b9;
  const random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  for (let i = 0; i < 512; i++) p[i] = base[i & 255];
  return p;
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function grad(h: number, x: number, y: number, z: number) {
  const u = h < 8 ? x : y,
    v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}
export function gradientNoise(seed: number) {
  const p = permutation(seed);
  return function noise(x: number, y: number, z: number) {
    const X = Math.floor(x),
      Y = Math.floor(y),
      Z = Math.floor(z);
    x -= X;
    y -= Y;
    z -= Z;
    const xi = X & 255,
      yi = Y & 255,
      zi = Z & 255;
    const u = fade(x),
      v = fade(y),
      w = fade(z);
    const A = p[xi] + yi,
      AA = p[A] + zi,
      AB = p[A + 1] + zi,
      B = p[xi + 1] + yi,
      BA = p[B] + zi,
      BB = p[B + 1] + zi;
    const lerp = (t: number, a: number, b: number) => a + t * (b - a);
    return lerp(
      w,
      lerp(
        v,
        lerp(u, grad(p[AA] & 15, x, y, z), grad(p[BA] & 15, x - 1, y, z)),
        lerp(
          u,
          grad(p[AB] & 15, x, y - 1, z),
          grad(p[BB] & 15, x - 1, y - 1, z),
        ),
      ),
      lerp(
        v,
        lerp(
          u,
          grad(p[AA + 1] & 15, x, y, z - 1),
          grad(p[BA + 1] & 15, x - 1, y, z - 1),
        ),
        lerp(
          u,
          grad(p[AB + 1] & 15, x, y - 1, z - 1),
          grad(p[BB + 1] & 15, x - 1, y - 1, z - 1),
        ),
      ),
    );
  };
}
