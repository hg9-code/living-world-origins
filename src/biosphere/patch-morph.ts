// Geomorph and seam data for one terrain patch (Phase 12A.1R.2-OPT.3).
//
// Additive to the pure patch builder: buildPatch() output is untouched and
// stays byte-identical to the OPT.1 reference. This module derives three
// render-only arrays from it:
//
//   shadeNormal  The patch normals with the border row recomputed by
//                central differences over one extra row of relief samples
//                outside the patch (on the neighbouring face's grid beyond a
//                cube-face edge). Same-level neighbours, which share border
//                positions exactly, then shade shared vertices alike instead
//                of each using only its own half of the vertex ring.
//                Interior normals are copied unchanged.
//   morph        xyz: the vertex's position on its PARENT patch surface (the
//                parent's piecewise-linear triangles, drawn with the nested
//                index below: even vertices are parent vertices; odd ones
//                lie on a parent edge or on the parent cell's diagonal).
//                w: side bits of the odd vertices of each border (1 b0,
//                2 a1, 4 b1, 8 a0) for edge stitching.
//   nestedIndex  The render index with the opposite diagonal phase to the
//                builder's ((i + j) even → a–d). With that phase every
//                parent diagonal runs along the diagonals of the child
//                cells it crosses, so a child at morph 1 lies exactly in its
//                parent's triangles at every level. The builder's phase does
//                not nest (each crossed child cell folds across the parent
//                diagonal), which left up to ~0.7 m pops at morph 1.
//   morphNormal  The matching normal target (shade normals averaged the
//                same way, normalised).
//
// The vertex shader blends position and normal towards these targets:
// 1 = parent shape, 0 = own shape. Children inserted over their parent
// start at 1 (no pop), coarsening ends at 1 before the parent replaces them,
// and a border next to a coarser neighbour is held at 1 so its odd vertices
// lie on the neighbour's edge (no T-junction crack for a one-level step).
// Skirts follow their top vertex. Roots (whole faces) have no parent: their
// targets equal their own position.
//
// Render geometry only: collision, traversal, NPC placement and props use
// the headless relief and are never affected. Three-free and DOM-free.
import { faceCoordinates, fromFace } from "./flora";
import type { Relief } from "./relief";
import { patchEdge, skirtDepth, type PatchArrays, type PatchInput } from "./patch-build";

export type MorphArrays = {
  shadeNormal: Float32Array;
  morph: Float32Array;
  morphNormal: Float32Array;
};

/** Side bits of a patch border, shared with the renderer's edge mask. */
export const sides = { b0: 1, a1: 2, b1: 4, a0: 8 } as const;

export function buildMorph(
  ground: Relief,
  input: PatchInput,
  p: PatchArrays,
): MorphArrays {
  const { face, a0, a1, b0, b1, res, radius: R } = input;
  const row = res + 1;
  const count = row * row;
  const vertices = count + 4 * res;
  const pos = p.position;

  // --- shade normals: central differences on the border ---------------
  // n = (P[i+1] − P[i−1]) × (P[j+1] − P[j−1]), oriented outwards. It uses
  // only the four grid neighbours, which a same-level neighbour patch has
  // as the same points (one row outside this patch is that patch's first
  // row, also across a cube-face edge), and no triangle diagonal, whose
  // direction differs between faces: both patches get the same normal.
  const outside = (i: number, j: number) => {
    const a = a0 + ((a1 - a0) * i) / res,
      b = b0 + ((b1 - b0) * j) / res;
    let v = fromFace(face, a, b);
    const da = Math.abs(a) - 1,
      db = Math.abs(b) - 1;
    if ((da > 0) !== (db > 0)) {
      // Beyond one cube-face edge: the neighbouring face's own grid point,
      // `excess` inside that face (face coordinates scale by 1 + excess on
      // the extended plane; the shared edge keeps its coordinate).
      const excess = Math.max(da, db);
      const f = faceCoordinates(v);
      let x = f.a * (1 + excess),
        y = f.b * (1 + excess);
      if (Math.abs(Math.abs(x) - 1) < Math.abs(Math.abs(y) - 1)) x = Math.sign(x) * (1 - excess);
      else y = Math.sign(y) * (1 - excess);
      v = fromFace(f.face as typeof face, x, y);
    }
    const r = 1 + ground.sample(v).height / R;
    return [Math.fround(v[0] * r), Math.fround(v[1] * r), Math.fround(v[2] * r)];
  };
  const P = (i: number, j: number) =>
    i >= 0 && i <= res && j >= 0 && j <= res
      ? [pos[(j * row + i) * 3], pos[(j * row + i) * 3 + 1], pos[(j * row + i) * 3 + 2]]
      : outside(i, j);
  const shadeNormal = new Float32Array(vertices * 3);
  shadeNormal.set(p.normal);
  for (let j = 0; j <= res; j++)
    for (let i = 0; i <= res; i++) {
      if (i !== 0 && i !== res && j !== 0 && j !== res) continue;
      const e = P(i + 1, j),
        w = P(i - 1, j),
        n = P(i, j + 1),
        s = P(i, j - 1);
      const ux = e[0] - w[0],
        uy = e[1] - w[1],
        uz = e[2] - w[2];
      const vx = n[0] - s[0],
        vy = n[1] - s[1],
        vz = n[2] - s[2];
      let x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx;
      const k = (j * row + i) * 3;
      // Cube corners (three faces meet; no four-neighbour stencil exists):
      // keep the builder's normal rather than a degenerate cross product.
      const len = Math.sqrt(x * x + y * y + z * z);
      if (!(len > 1e-9 * Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz))) continue;
      if (x * pos[k] + y * pos[k + 1] + z * pos[k + 2] < 0) {
        x = -x;
        y = -y;
        z = -z;
      }
      const l = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      shadeNormal[k] = x * l;
      shadeNormal[k + 1] = y * l;
      shadeNormal[k + 2] = z * l;
    }

  // --- morph targets on the parent surface ------------------------------
  const morph = new Float32Array(vertices * 4);
  const morphNormal = new Float32Array(vertices * 3);
  const root = a1 - a0 >= 2;
  const pair = parentPairs(input);
  const avg = (src: Float32Array, out: Float32Array, k: number, u: number, v: number, unit: boolean, stride: number) => {
    let x = (src[u * 3] + src[v * 3]) / 2,
      y = (src[u * 3 + 1] + src[v * 3 + 1]) / 2,
      z = (src[u * 3 + 2] + src[v * 3 + 2]) / 2;
    if (unit) {
      const s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      x *= s;
      y *= s;
      z *= s;
    }
    out[k * stride] = x;
    out[k * stride + 1] = y;
    out[k * stride + 2] = z;
  };
  for (let j = 0; j <= res; j++)
    for (let i = 0; i <= res; i++) {
      const k = j * row + i;
      const u = pair[k * 2],
        v = pair[k * 2 + 1];
      avg(pos, morph, k, u, v, false, 4);
      avg(shadeNormal, morphNormal, k, u, v, true, 3);
      let bits = 0;
      if (!root) {
        if (j === 0 && i & 1) bits |= sides.b0;
        if (i === res && j & 1) bits |= sides.a1;
        if (j === res && i & 1) bits |= sides.b1;
        if (i === 0 && j & 1) bits |= sides.a0;
      }
      morph[k * 4 + 3] = bits;
    }
  // Skirts: the builder's border order; each follows its top vertex.
  const skirt = skirtDepth(patchEdge(face, a0, a1, b0), R) / R;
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
      const x = morph[top * 4],
        y = morph[top * 4 + 1],
        z = morph[top * 4 + 2];
      const f = 1 - skirt / Math.sqrt(x * x + y * y + z * z);
      morph[next * 4] = x * f;
      morph[next * 4 + 1] = y * f;
      morph[next * 4 + 2] = z * f;
      morph[next * 4 + 3] = morph[top * 4 + 3];
      for (const c of [0, 1, 2]) {
        shadeNormal[next * 3 + c] = shadeNormal[top * 3 + c];
        morphNormal[next * 3 + c] = morphNormal[top * 3 + c];
      }
      next++;
    }
  return { shadeNormal, morph, morphNormal };
}

/**
 * For every grid vertex, the two vertices whose average is its point on the
 * PARENT surface (u = v for even vertices, which are parent vertices; the
 * ends of the parent edge or nested-phase parent diagonal otherwise). Roots
 * have no parent: every vertex maps to itself. OPT.4 uses the same pairs
 * for material morph targets, so geometry and material morph together.
 */
export function parentPairs(input: PatchInput): Uint32Array {
  const { a0, a1, b0, res } = input;
  const row = res + 1;
  const pair = new Uint32Array(row * row * 2);
  const size = a1 - a0;
  const root = size >= 2;
  // Quadrant of this patch inside its parent (dyadic, exact arithmetic).
  const qa = root ? 0 : a0 > -1 + Math.floor((a0 + 1) / (2 * size)) * 2 * size ? 1 : 0;
  const qb = root ? 0 : b0 > -1 + Math.floor((b0 + 1) / (2 * size)) * 2 * size ? 1 : 0;
  const half = res / 2;
  for (let j = 0; j <= res; j++)
    for (let i = 0; i <= res; i++) {
      const k = j * row + i;
      let u = k,
        v = k;
      if (!root) {
        const io = i & 1,
          jo = j & 1;
        if (io && !jo) {
          u = k - 1;
          v = k + 1;
        } else if (!io && jo) {
          u = k - row;
          v = k + row;
        } else if (io && jo) {
          const I = qa * half + (i - 1) / 2,
            J = qb * half + (j - 1) / 2;
          // Nested phase: parent cell (I, J) has the a–d diagonal when even.
          if (!((I + J) & 1)) {
            u = (j - 1) * row + (i - 1);
            v = (j + 1) * row + (i + 1);
          } else {
            u = (j - 1) * row + (i + 1);
            v = (j + 1) * row + (i - 1);
          }
        }
      }
      pair[k * 2] = u;
      pair[k * 2 + 1] = v;
    }
  return pair;
}

/**
 * Render index with the nested diagonal phase (see the header). Same cells,
 * same winding (counter-clockwise from outside), same skirt triangles as
 * the builder's index, which is left unchanged.
 */
export function nestedIndex(res: number, builder: Uint16Array): Uint16Array {
  const index = builder.slice();
  const row = res + 1;
  let w = 0;
  for (let j = 0; j < res; j++)
    for (let i = 0; i < res; i++) {
      const a = j * row + i,
        b = a + 1,
        c = a + row,
        d = c + 1;
      if ((i + j) % 2) {
        index[w++] = a;
        index[w++] = c;
        index[w++] = b;
        index[w++] = b;
        index[w++] = c;
        index[w++] = d;
      } else {
        index[w++] = a;
        index[w++] = d;
        index[w++] = b;
        index[w++] = a;
        index[w++] = c;
        index[w++] = d;
      }
    }
  return index;
}
