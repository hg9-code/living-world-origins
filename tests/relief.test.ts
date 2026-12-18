import { expect, test } from 'vitest';
import { relief, slopeDegrees } from '../src/biosphere/relief';
import { cell, point, surface, terrain, walker } from '../src/biosphere/terrain';
import { faces, normal, type V } from '../src/planet/geometry';

const r = relief(73);
const radius = 32;

test('relief is deterministic per seed and differs between seeds', () => {
  const v: V = normal([0.9, 0.2, 0.31]);
  expect(relief(73).sample(v)).toEqual(r.sample(v));
  expect(relief(74).sample(v).height).not.toBe(r.sample(v).height);
});

test('every cell centre keeps its authoritative land or water class and bed depth', () => {
  const mismatched: string[] = [];
  for (let n = 0; n < r.cells; n++) {
    const kind = terrain(n, 0),
      s = r.sample(point(n)),
      profile = surface(kind);
    const water = ['ocean', 'deep', 'ford', 'bridge'].includes(kind);
    if (water !== s.height < 0 || water !== s.land < 0)
      mismatched.push(`${n}:${kind}:${s.height.toFixed(2)}`);
    // Rivers and the ford keep their bed depth. Ocean cells keep a
    // non-wadeable depth on a shelf that deepens away from the coast.
    if (kind === 'ocean' ? -s.height < 1.2 : water && Math.abs(-s.height - profile.depth) > 0.2)
      mismatched.push(`${n}:${kind}:depth ${s.height.toFixed(2)}`);
  }
  expect(mismatched).toEqual([]);
});

test('elevation is continuous inside faces and across cube seams', () => {
  let worstLand = 0,
    worstRatio = 0;
  const step = 0.0015; // about 5 cm on the 32 m planet
  for (let i = 1; i <= 4000; i++) {
    const a: V = [Math.sin(i * 12.9898), Math.sin(i * 78.233), Math.sin(i * 37.719)];
    // Bias half the samples to the E/N seam where faces meet.
    if (i % 2) a[1] = a[0] = Math.abs(a[0]) + 0.3;
    const u = normal(a);
    const at = (k: number) =>
      r.sample(normal([u[0] + step * k, u[1] - step * 0.5 * k, u[2] + step * 0.3 * k]));
    const sa = r.sample(u),
      sb = at(1),
      sc = at(1 / 8);
    const coarse = Math.abs(sa.height - sb.height),
      fine = Math.abs(sa.height - sc.height);
    if (sa.height >= 0 && sb.height >= 0) worstLand = Math.max(worstLand, coarse);
    // Continuity: shrinking the step shrinks the change (no jumps).
    if (coarse > 0.05) worstRatio = Math.max(worstRatio, fine / coarse);
  }
  // On land a 5 cm move never rises more than 0.35 m, even on cliffs.
  expect(worstLand).toBeLessThan(0.35);
  expect(worstRatio).toBeLessThan(0.45);
});

test('walkable cells stay within the walker slope limit at their centres', () => {
  const steep: string[] = [];
  for (const face of faces)
    for (let y = -15; y <= 15; y += 3)
      for (let x = -15; x <= 15; x += 3) {
        const n = cell(x, y, face),
          kind = terrain(n, 0);
        if (kind !== 'grass' && kind !== 'forest') continue;
        const s = slopeDegrees(r, point(n), radius);
        if (s > walker.slope) steep.push(`${face}${x},${y}:${s.toFixed(1)}`);
      }
  expect(steep).toEqual([]);
});

test('mountain cells rise above the plains and the pass is a saddle', () => {
  const at = (x: number, y: number) => r.sample(point(cell(x, y))).height;
  expect(at(-4, -5)).toBeGreaterThan(2.5);
  expect(at(-4, -2)).toBeLessThan(at(-4, -5));
  expect(at(-4, -2)).toBeGreaterThan(at(0, -2));
});
