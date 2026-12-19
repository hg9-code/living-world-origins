// Level-independent terrain material (Phase 12A.1R.2-OPT.4).
//
// The patch builder's vertex colour and splat weights depend on the patch's
// own grid: slope comes from the grid triangles (coarser grids smooth it)
// and a per-vertex hash of the float32 position (which differs between
// levels at the same point). Neighbouring patches of different levels then
// disagree at every shared vertex, which drew straight material seams along
// LOD borders. This module recomputes the same layers as a pure function of
// the surface point, so a point gets the same colour and weights at every
// level, on every face:
//
//   slope   from the headless relief by forward differences at a fixed
//           metric step (`materialStep`), not from the patch grid;
//   noise   continuous gradient noise of the point in metres, not a hash.
//
// Material morph targets use the geometry's parent pairs (patch-morph.ts):
// odd vertices blend to the average of their two even neighbours, i.e. the
// parent patch's interpolated material, with the same factor as position.
// Children therefore start with their parent's colours and a border next to
// a coarser neighbour shows that neighbour's interpolation (no seam).
//
// Output is packed for upload: colour as normalised Uint16 (linear space),
// splat weights as normalised Uint8; 24 bytes per vertex for own + target,
// against 36 bytes for the builder's float colour and splats alone.
// Presentation only; buildPatch() output is not modified.
import { fromFace } from "./flora";
import { gradientNoise } from "./relief-noise";
import type { Relief, ReliefSample } from "./relief";
import { linearColour, palette, type PatchInput } from "./patch-build";
import { parentPairs } from "./patch-morph";

export type MaterialArrays = {
  /** Linear RGB, normalised Uint16 (own, then parent target). */
  color: Uint16Array;
  morphColor: Uint16Array;
  /** grass, soil, rock, sand | snow, wet; normalised Uint8. */
  splatA: Uint8Array;
  splatB: Uint8Array;
  morphSplatA: Uint8Array;
  morphSplatB: Uint8Array;
};

/** Metric step of the material slope (metres; independent of the LOD). */
export const materialStep = 1.5;
/** Material rule id (render version; recorded in reports and tests). */
export const materialRule = "material-2";

type RGB = { r: number; g: number; b: number };
const C = Object.fromEntries(
  Object.entries(palette).map(([k, v]) => [k, linearColour(v)]),
) as Record<keyof typeof palette, RGB>;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const noise = gradientNoise(0x5eed);

/**
 * Slope in degrees at a surface point from two forward differences at the
 * fixed metric step (the point's own sample supplies the centre height):
 * half the relief samples of central differences. A pure function of the
 * point, so every level agrees; curvature is ignored (step << radius).
 */
function slopeAt(
  ground: Relief,
  h0: number,
  u: readonly [number, number, number],
  radius: number,
) {
  const ref = Math.abs(u[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  let ex = ref[1] * u[2] - ref[2] * u[1],
    ey = ref[2] * u[0] - ref[0] * u[2],
    ez = ref[0] * u[1] - ref[1] * u[0];
  const l = Math.hypot(ex, ey, ez);
  ex /= l;
  ey /= l;
  ez /= l;
  const nx = u[1] * ez - u[2] * ey,
    ny = u[2] * ex - u[0] * ez,
    nz = u[0] * ey - u[1] * ex;
  const a = materialStep / radius;
  const at = (x: number, y: number, z: number) => {
    const m = Math.hypot(x, y, z);
    return ground.sample([x / m, y / m, z / m]).height;
  };
  const gx = (at(u[0] + ex * a, u[1] + ey * a, u[2] + ez * a) - h0) / materialStep;
  const gy = (at(u[0] + nx * a, u[1] + ny * a, u[2] + nz * a) - h0) / materialStep;
  return (Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI;
}

/** Colour and splat weights at one surface point (level-independent). */
export function materialAt(
  ground: Relief,
  s: ReliefSample,
  dir: readonly [number, number, number],
  radius: number,
  out: Float32Array,
  o = 0,
) {
  const mx = dir[0] * radius,
    my = dir[1] * radius,
    mz = dir[2] * radius;
  const g = Math.min(1, Math.max(0, 0.5 + 0.8 * noise(mx / 1.7, my / 1.7, mz / 1.7)));
  let r: number, gg: number, b: number;
  const lerp = (c: RGB, t: number) => {
    r += (c.r - r) * t;
    gg += (c.g - gg) * t;
    b += (c.b - b) * t;
  };
  let grass = 0,
    soil = 0,
    rock = 0,
    sand = 0,
    snow = 0,
    wet = 0;
  if (s.height < 0) {
    r = C.bedShallow.r;
    gg = C.bedShallow.g;
    b = C.bedShallow.b;
    lerp(C.bedDeep, smooth(0.1, 2.2, -s.height));
    sand = 0.6;
    wet = 1 - smooth(-0.2, 0.12, s.height);
  } else {
    // relief-3 only (samples carry `open`): open highlands (plateaus,
    // valleys, meadows) stay grassy at height, sand belongs to sea coasts,
    // and meadows stay green below the snow line. Other reliefs multiply by
    // exactly 1, so their materials are unchanged.
    const soft = s.open ? 1 - 0.85 * s.open : 1;
    const inland = s.open === undefined ? 1 : 1 - smooth(0.15, 0.5, s.height);
    const thaw = s.open ? 1 - 0.8 * s.open : 1;
    const rockM = smooth(0.35, 0.8, s.mountain) * smooth(1.0, 2.2, s.height) * soft;
    // Slope only matters below full mountain rock; skip the four samples.
    const slope = rockM < 1 ? slopeAt(ground, s.height, dir, radius) : 0;
    r = C.grassDry.r;
    gg = C.grassDry.g;
    b = C.grassDry.b;
    lerp(C.grassLush, smooth(0.05, 0.5, s.moisture) * 0.8 + g * 0.2);
    lerp(C.forest, smooth(0.2, 0.8, s.forest) * 0.7);
    lerp(C.litter, smooth(0.5, 0.9, s.forest) * (0.25 + 0.3 * g));
    lerp(C.heat, smooth(0.15, 0.7, s.heat) * 0.7);
    const beach = (1 - smooth(0.12, 0.45, s.land)) * (1 - smooth(0.15, 0.6, s.mountain)) * inland;
    const wetSand = 1 - smooth(0.04, 0.12, s.height);
    lerp(
      {
        r: C.sand.r + (C.wetSand.r - C.sand.r) * wetSand,
        g: C.sand.g + (C.wetSand.g - C.sand.g) * wetSand,
        b: C.sand.b + (C.wetSand.b - C.sand.b) * wetSand,
      },
      beach,
    );
    const rocky = Math.max(smooth(26, 42, slope), rockM);
    const dark = smooth(0.35, 0.65, g);
    lerp(
      {
        r: C.rockDark.r + (C.rock.r - C.rockDark.r) * dark,
        g: C.rockDark.g + (C.rock.g - C.rockDark.g) * dark,
        b: C.rockDark.b + (C.rock.b - C.rockDark.b) * dark,
      },
      rocky * (0.75 + 0.25 * g),
    );
    const ice = smooth(0.7, 0.8, s.cold);
    lerp(
      {
        r: C.snow.r + (C.ice.r - C.snow.r) * ice,
        g: C.snow.g + (C.ice.g - C.snow.g) * ice,
        b: C.snow.b + (C.ice.b - C.snow.b) * ice,
      },
      smooth(0.25, 0.7, s.cold) * thaw,
    );
    rock = Math.max(smooth(24, 40, slope), rockM);
    snow = smooth(0.25, 0.7, s.cold) * thaw;
    soil =
      (1 - rock) *
      Math.max(
        smooth(0.5, 0.9, s.forest) * 0.8,
        (1 - smooth(0.0, 0.35, s.moisture)) * 0.35,
        smooth(16, 28, slope) * 0.6,
      );
    sand = beach;
    grass = Math.max(0, 1 - beach - rock - snow * 0.8) * (1 - soil * 0.5);
    wet = s.height < 0.12 ? 1 - smooth(-0.2, 0.12, s.height) : 0;
  }
  const shade = 0.92 + 0.16 * g;
  out[o] = r * shade;
  out[o + 1] = gg * shade;
  out[o + 2] = b * shade;
  out[o + 3] = grass;
  out[o + 4] = soil;
  out[o + 5] = rock;
  out[o + 6] = sand;
  out[o + 7] = snow;
  out[o + 8] = wet;
}

const u16 = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 65535);
const u8 = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255);

/**
 * Material arrays for one patch: `samples` are the builder's grid samples
 * (buildPatch's `keep`), so only the slope samples are new work.
 */
export function buildMaterial(
  ground: Relief,
  input: PatchInput,
  samples: ReliefSample[],
): MaterialArrays {
  const { face, a0, a1, b0, b1, res, radius: R } = input;
  const row = res + 1;
  const count = row * row;
  const vertices = count + 4 * res;
  const own = new Float32Array(count * 9);
  for (let j = 0; j <= res; j++)
    for (let i = 0; i <= res; i++) {
      const a = a0 + ((a1 - a0) * i) / res,
        b = b0 + ((b1 - b0) * j) / res;
      const k = j * row + i;
      materialAt(ground, samples[k], fromFace(face, a, b), R, own, k * 9);
    }
  const pair = parentPairs(input);
  const out: MaterialArrays = {
    color: new Uint16Array(vertices * 3),
    morphColor: new Uint16Array(vertices * 3),
    splatA: new Uint8Array(vertices * 4),
    splatB: new Uint8Array(vertices * 2),
    morphSplatA: new Uint8Array(vertices * 4),
    morphSplatB: new Uint8Array(vertices * 2),
  };
  const write = (k: number, src: number) => {
    // Own values.
    for (let c = 0; c < 3; c++) out.color[k * 3 + c] = u16(own[src * 9 + c]);
    for (let c = 0; c < 4; c++) out.splatA[k * 4 + c] = u8(own[src * 9 + 3 + c]);
    for (let c = 0; c < 2; c++) out.splatB[k * 2 + c] = u8(own[src * 9 + 7 + c]);
    // Parent target: mean of the pair (in float, packed once).
    const u = pair[src * 2] * 9,
      v = pair[src * 2 + 1] * 9;
    for (let c = 0; c < 3; c++) out.morphColor[k * 3 + c] = u16((own[u + c] + own[v + c]) / 2);
    for (let c = 0; c < 4; c++) out.morphSplatA[k * 4 + c] = u8((own[u + 3 + c] + own[v + 3 + c]) / 2);
    for (let c = 0; c < 2; c++) out.morphSplatB[k * 2 + c] = u8((own[u + 7 + c] + own[v + 7 + c]) / 2);
  };
  for (let k = 0; k < count; k++) write(k, k);
  // Skirts: the builder's border order; each copies its top vertex.
  const border: number[][] = [
    Array.from({ length: row }, (_, i) => i),
    Array.from({ length: row }, (_, i) => i * row + res),
    Array.from({ length: row }, (_, i) => res * row + res - i),
    Array.from({ length: row }, (_, i) => (res - i) * row),
  ];
  const seen = new Set<number>();
  let next = count;
  for (const side of border)
    for (const top of side) {
      if (seen.has(top)) continue;
      seen.add(top);
      write(next++, top);
    }
  return out;
}
