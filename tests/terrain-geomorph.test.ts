// Phase 12A.1R.2-OPT.3: geomorphing, LOD hysteresis and seam continuity.
// All of it is render geometry: these tests also pin that authoritative
// terrain (relief, physical terrain, builder arrays) is unchanged by it.
import { describe, expect, it } from 'vitest';
import { Mesh, Vector3 } from 'three';
import { physicalTerrain } from '../src/biosphere/body';
import { buildPatch, type PatchInput } from '../src/biosphere/patch-build';
import { buildMorph, nestedIndex, sides } from '../src/biosphere/patch-morph';
import { terrainTiles } from '../src/biosphere/mesh';
import { relief } from '../src/biosphere/relief';
import { faceCoordinates, fromFace } from '../src/biosphere/flora';
import { cell, point } from '../src/biosphere/terrain';
import { faces } from '../src/planet/geometry';
import { naturalModel, worldOf } from '../src/biosphere/authority';

const R = 32;
const ground = relief(73, 'continents-1');
const res = 16;
type Patch = { face: string; a0: number; a1: number; b0: number; b1: number; depth: number };
const input = (face: PatchInput['face'], a0: number, b0: number, size: number): PatchInput => ({
  face, a0, a1: a0 + size, b0, b1: b0 + size, res, radius: R,
});
const v3 = (a: ArrayLike<number>, i: number, stride = 3) => [a[i * stride], a[i * stride + 1], a[i * stride + 2]];
const dist = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const angle = (p: number[], q: number[]) =>
  (Math.acos(Math.min(1, (p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / (Math.hypot(...p) * Math.hypot(...q)))) * 180) / Math.PI;
const row = res + 1;

/** Shortest distance from x to the polyline through pts (planet units). */
function toLine(x: number[], pts: number[][]) {
  let best = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1];
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const t = Math.max(0, Math.min(1, ((x[0] - a[0]) * ab[0] + (x[1] - a[1]) * ab[1] + (x[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
    best = Math.min(best, dist(x, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]));
  }
  return best;
}

describe('geomorph targets (patch-morph)', () => {
  it('leaves the builder arrays untouched and adds only render data', () => {
    const q = input('E', 0, 0, 0.25);
    const p = buildPatch(ground, q);
    const copy = [p.position, p.normal, p.color, p.splatA, p.splatB, p.index].map((a) => a.slice());
    const m = buildMorph(ground, q, p);
    [p.position, p.normal, p.color, p.splatA, p.splatB, p.index].forEach((a, i) => expect(a).toEqual(copy[i]));
    // Interior shading normals are the builder's own; only the border row changes.
    for (let j = 1; j < res; j++)
      for (let i = 1; i < res; i++) {
        const k = j * row + i;
        expect(v3(m.shadeNormal, k)).toEqual(v3(p.normal, k));
      }
  });

  it('puts every child vertex on its parent surface (even: parent vertex, odd: parent edge or diagonal)', () => {
    for (const [face, a0, b0, size] of [['E', 0, 0, 0.5], ['N', -1, -1, 1], ['S', 0.5, -0.25, 0.25]] as const) {
      const parent = buildPatch(ground, input(face, a0, b0, size));
      // The parent as rendered with geomorph: the nested-phase index.
      const ix = nestedIndex(res, parent.index);
      const parentTri: number[][][] = [];
      for (let t = 0; t < res * res * 6; t += 3)
        parentTri.push([v3(parent.position, ix[t]), v3(parent.position, ix[t + 1]), v3(parent.position, ix[t + 2])]);
      const onParent = (x: number[]) => {
        let best = Infinity;
        for (const [A, B, C] of parentTri) {
          // Distance to the triangle plane, if x projects inside it.
          const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
          const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
          const nn = Math.hypot(...n);
          const w = [x[0] - A[0], x[1] - A[1], x[2] - A[2]];
          const h = (w[0] * n[0] + w[1] * n[1] + w[2] * n[2]) / nn;
          const p = [w[0] - (h * n[0]) / nn, w[1] - (h * n[1]) / nn, w[2] - (h * n[2]) / nn];
          const uu = u[0] ** 2 + u[1] ** 2 + u[2] ** 2, vv = v[0] ** 2 + v[1] ** 2 + v[2] ** 2, uv = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
          const pu = p[0] * u[0] + p[1] * u[1] + p[2] * u[2], pv = p[0] * v[0] + p[1] * v[1] + p[2] * v[2];
          const den = uu * vv - uv * uv;
          const s = (vv * pu - uv * pv) / den, t = (uu * pv - uv * pu) / den;
          if (s >= -1e-4 && t >= -1e-4 && s + t <= 1 + 1e-4) best = Math.min(best, Math.abs(h));
        }
        return best;
      };
      const half = size / 2;
      for (const [qa, qb] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const q = input(face, a0 + qa * half, b0 + qb * half, half);
        const child = buildPatch(ground, q);
        const m = buildMorph(ground, q, child);
        let worst = 0;
        for (let k = 0; k < row * row; k++) worst = Math.max(worst, onParent(v3(m.morph, k, 4)) * R);
        // Parent and child sample the same points: float rounding only (µm).
        expect(worst).toBeLessThan(1e-3);
        // Even vertices are exactly the parent's vertices.
        for (let j = 0; j <= res; j += 2)
          for (let i = 0; i <= res; i += 2) {
            const pk = (qb * (res / 2) + j / 2) * row + qa * (res / 2) + i / 2;
            expect(dist(v3(m.morph, j * row + i, 4), v3(parent.position, pk)) * R).toBeLessThan(1e-3);
          }
      }
    }
  });

  it('gives every vertex a unit shading and target normal, cube corners included', () => {
    // Regression: the four-neighbour stencil degenerates where three faces
    // meet, which drew black (NaN-lit) cells at the cube corners.
    for (const face of faces)
      for (const [a0, b0, size] of [[-1, -1, 2], [-1, -1, 1], [0, 0, 1], [0.75, 0.75, 0.25], [-1, 0.75, 0.25]] as const) {
        const q = input(face, a0, b0, size);
        const p = buildPatch(ground, q);
        const m = buildMorph(ground, q, p);
        for (const arr of [m.shadeNormal, m.morphNormal])
          for (let k = 0; k < arr.length / 3; k++) expect(Math.abs(Math.hypot(...v3(arr, k)) - 1), `${face} ${a0},${b0} k${k}`).toBeLessThan(1e-5);
        for (let k = 0; k < m.morph.length / 4; k++) expect(Number.isFinite(m.morph[k * 4] + m.morph[k * 4 + 1] + m.morph[k * 4 + 2])).toBe(true);
      }
  });

  it('marks odd border vertices with their side and sinks skirts below their top vertex', () => {
    const q = input('W', 0.25, 0.5, 0.25);
    const p = buildPatch(ground, q);
    const m = buildMorph(ground, q, p);
    expect(m.morph[(0 * row + 1) * 4 + 3]).toBe(sides.b0);
    expect(m.morph[(1 * row + res) * 4 + 3]).toBe(sides.a1);
    expect(m.morph[(res * row + 3) * 4 + 3]).toBe(sides.b1);
    expect(m.morph[(5 * row + 0) * 4 + 3]).toBe(sides.a0);
    expect(m.morph[(0 * row + 2) * 4 + 3]).toBe(0); // even: a parent vertex
    expect(m.morph[(3 * row + 3) * 4 + 3]).toBe(0); // interior
    for (let s = row * row; s < row * row + 4 * res; s++) expect(Math.hypot(...v3(m.morph, s, 4))).toBeLessThan(Math.hypot(...v3(p.position, 0)) + 1);
  });
});

describe('seam continuity', () => {
  // Pairs of same-level neighbours: inside a face, and across cube-face edges
  // (matched by position, since the faces' grids run in different directions).
  const pairs: [PatchInput, PatchInput][] = [
    [input('E', 0, 0, 0.25), input('E', 0.25, 0, 0.25)],
    [input('E', 0.75, 0.75, 0.25), input('E', 0.75, 0.5, 0.25)],
  ];
  // Cross-face: every patch along each face's a1 and b1 edge, against
  // whichever patch of the neighbouring face shares its border vertices.
  for (const face of faces)
    for (const b0 of [-1, -0.5, 0, 0.5]) pairs.push([input(face, 0.5, b0, 0.5), input(face, 0.5, b0, 0.5)]);

  function shared(A: PatchInput) {
    const pa = buildPatch(ground, A);
    const ma = buildMorph(ground, A, pa);
    return { pa, ma };
  }

  it('same-level neighbours share border positions exactly and, with OPT.3, their shading normals', () => {
    const before: number[] = [], after: number[] = [];
    let gap = 0;
    const check = (A: PatchInput, B: PatchInput) => {
      const a = shared(A), b = shared(B);
      const border = (k: number) => {
        const i = k % row, j = Math.floor(k / row);
        return i === 0 || j === 0 || i === res || j === res;
      };
      let matched = 0;
      for (let k = 0; k < row * row; k++) {
        if (!border(k)) continue;
        const x = v3(a.pa.position, k);
        for (let l = 0; l < row * row; l++) {
          if (!border(l)) continue;
          const y = v3(b.pa.position, l);
          if (dist(x, y) * R > 0.01) continue;
          matched++;
          gap = Math.max(gap, dist(x, y) * R);
          before.push(angle(v3(a.pa.normal, k), v3(b.pa.normal, l)));
          after.push(angle(v3(a.ma.shadeNormal, k), v3(b.ma.shadeNormal, l)));
        }
      }
      return matched;
    };
    expect(check(pairs[0][0], pairs[0][1])).toBe(row);
    expect(check(pairs[1][0], pairs[1][1])).toBe(row);
    // Cube-face edges: the patch on the a=1 edge of a face against the
    // neighbouring face's patch that holds the same points.
    let crossMatched = 0;
    for (const face of faces) {
      const A = input(face, 0.75, 0, 0.25);
      const v = v3(buildPatch(ground, A).position, res); // (a1, b0) corner
      // The same direction on the other face, located by face coordinates.
      for (const other of faces) {
        if (other === face) continue;
        for (let a0 = -1; a0 < 1; a0 += 0.25)
          for (let b0 = -1; b0 < 1; b0 += 0.25) {
            const B = input(other, a0, b0, 0.25);
            const pb = buildPatch(ground, B);
            let hit = false;
            for (let l = 0; l < row * row && !hit; l++) hit = dist(v, v3(pb.position, l)) * R < 0.01;
            if (hit) crossMatched += check(A, B);
          }
      }
    }
    expect(crossMatched).toBeGreaterThan(faces.length * res);
    expect(gap).toBeLessThan(1e-3); // metres: no same-level crack at all
    const p95 = (x: number[]) => [...x].sort((p, q) => p - q)[Math.floor(x.length * 0.95)];
    const max = (x: number[]) => Math.max(...x);
    // Builder-only normals disagree across seams (each sees half a ring);
    // OPT.3 one-ring border normals agree to float rounding.
    expect(max(before)).toBeGreaterThan(1);
    expect(max(after)).toBeLessThan(0.05);
    console.info(`seam normal angle (deg): builder p95 ${p95(before).toFixed(2)} max ${max(before).toFixed(2)}; OPT.3 p95 ${p95(after).toFixed(4)} max ${max(after).toFixed(4)}; position gap ${gap.toExponential(1)} m; ${before.length} shared vertices`);
  }, 60000);

  it('a stitched side lies exactly on the coarser neighbour\'s edge (no T-junction crack)', () => {
    // Fine patch at depth d next to a coarse one at depth d-1, inside a face
    // and across a cube-face edge.
    // The coarse neighbour across a cube-face edge is found by face
    // coordinates; its four borders are candidate edges (nearest wins).
    const across = (face: PatchInput['face'], a: number, b: number, size: number) => {
      const f = faceCoordinates(fromFace(face, a, b));
      const snap = (x: number) => Math.min(1 - size, -1 + Math.floor((x + 1) / size) * size);
      return input(f.face as PatchInput['face'], snap(f.a), snap(f.b), size);
    };
    const cases: [PatchInput, PatchInput, 'a1' | 'b0'][] = [
      [input('E', 0.25, 0, 0.25), input('E', 0.5, 0, 0.5), 'a1'],
      [input('N', -0.5, 0, 0.25), input('N', -0.5, -0.5, 0.5), 'b0'],
      ...faces.map((f) => [input(f, 0.75, 0.25, 0.25), across(f, 1.01, 0.3, 0.5), 'a1'] as [PatchInput, PatchInput, 'a1']),
    ];
    const borders = [
      [...Array(row)].map((_, i) => i),
      [...Array(row)].map((_, j) => j * row + res),
      [...Array(row)].map((_, i) => res * row + i),
      [...Array(row)].map((_, j) => j * row),
    ];
    let worstPlain = 0, worstStitched = 0;
    for (const [F, C, side] of cases) {
      const pf = buildPatch(ground, F), mf = buildMorph(ground, F, pf);
      const pc = buildPatch(ground, C);
      const fineBorder = side === 'a1' ? borders[1] : borders[0];
      const lines = borders.map((b) => b.map((k) => v3(pc.position, k)));
      const toPolyline = (x: number[]) => Math.min(...lines.map((l) => toLine(x, l)));
      for (const k of fineBorder) {
        const own = v3(pf.position, k);
        const odd = mf.morph[k * 4 + 3] !== 0;
        const stitched = odd ? v3(mf.morph, k, 4) : own;
        worstPlain = Math.max(worstPlain, toPolyline(own) * R);
        worstStitched = Math.max(worstStitched, toPolyline(stitched) * R);
      }
    }
    console.info(`mixed-level edge gap (m): unstitched max ${worstPlain.toFixed(3)}, stitched max ${worstStitched.toExponential(1)}`);
    expect(worstPlain).toBeGreaterThan(0.01);
    expect(worstStitched).toBeLessThan(1e-3);
  });
});

describe('terrain tiles: hysteresis, morphing and authority', () => {
  const world = worldOf(R, 73, naturalModel);
  const clock = () => {
    let t = 0;
    const f = () => t;
    f.advance = (ms: number) => (t += ms);
    return f;
  };
  const shownKeys = (tiles: ReturnType<typeof terrainTiles>) => tiles.lod().map((x) => x.key).sort().join(' ');
  function coverage(group: { children: unknown[] }) {
    const area = new Map<string, number>();
    for (const m of group.children as Mesh[]) {
      const p = m.userData as Patch;
      area.set(p.face, (area.get(p.face) ?? 0) + (p.a1 - p.a0) * (p.b1 - p.b0));
    }
    return faces.map((f) => area.get(f) ?? 0);
  }
  const target = new Vector3(...point(cell(1, 1)));

  it('does not oscillate when the camera hovers at a split threshold', () => {
    const changes = (mergeFactor: number) => {
      const now = clock();
      // geomorph off: isolates the split/merge decision from morph timing.
      const tiles = terrainTiles(world, { budget: Infinity, cache: 32, resolution: 8, mergeFactor, geomorph: false, now });
      // Find a camera distance where the shown set changes, then jitter ±0.5 %.
      let d0 = 0, last = '';
      for (let d = 1.6; d > 1.02 && !d0; d -= 0.002) {
        tiles.select(target.clone().multiplyScalar(d), 0, 4);
        now.advance(1000);
        tiles.select(target.clone().multiplyScalar(d), 0, 4);
        const k = shownKeys(tiles);
        if (last && k !== last && d < 1.5) d0 = d;
        last = k;
      }
      let n = 0;
      for (let f = 0; f < 60; f++) {
        tiles.select(target.clone().multiplyScalar(d0 * (f % 2 ? 1.005 : 0.995)), 0, 4);
        now.advance(16);
        const k = shownKeys(tiles);
        if (k !== last) n++;
        last = k;
      }
      tiles.dispose();
      return n;
    };
    const without = changes(1);
    const withHysteresis = changes(1.25);
    console.info(`shown-set changes over 60 jittered frames: no hysteresis ${without}, OPT.3 ${withHysteresis}`);
    expect(without).toBeGreaterThan(10);
    expect(withHysteresis).toBeLessThanOrEqual(2);
  });

  it('refines and coarsens through a timed morph without holes, then settles', () => {
    const now = clock();
    const tiles = terrainTiles(world, { budget: Infinity, cache: 32, resolution: 8, morphMs: 300, now });
    const near = target.clone().multiplyScalar(1.03), far = target.clone().multiplyScalar(6);
    const trace: number[][] = [];
    const step = (camera: Vector3, frames: number) => {
      for (let f = 0; f < frames; f++) {
        tiles.select(camera, 0, 4);
        now.advance(16);
        for (const area of coverage(tiles.group)) expect(area).toBeCloseTo(4, 9);
        trace.push(tiles.lod().map((x) => x.morph));
      }
    };
    step(far, 5);
    // Refinement steps level by level; the first inserted group starts on
    // its parent's shape (morph 1 minus at most one frame).
    let first = -1;
    for (let f = 0; f < 50 && first < 0; f++) {
      step(near, 1);
      if (tiles.stats().refineMorphs > 0) first = Math.max(...tiles.lod().map((x) => x.morph));
    }
    expect(first).toBeGreaterThan(0.9);
    step(near, 120); // ≥ 4 levels × 300 ms, each level settling before the next
    expect(tiles.lod().every((x) => x.morph === 0)).toBe(true);
    expect(tiles.stats().morphing).toBe(0);
    const deep = shownKeys(tiles);
    step(far, 2);
    // Coarsening: the fine patches are still shown, moving towards 1.
    expect(shownKeys(tiles)).toBe(deep);
    expect(tiles.lod().some((x) => x.morph > 0 && x.morph < 1)).toBe(true);
    step(far, 200);
    // Morph factors change by at most one frame's share (16 / 300, times
    // the levels still to collapse, ≤ 4 here) per select, except at
    // insertion: no step changes in shape.
    for (let f = 1; f < trace.length; f++)
      if (trace[f].length === trace[f - 1].length)
        trace[f].forEach((m, i) => expect(Math.abs(m - trace[f - 1][i])).toBeLessThanOrEqual((4 * 16) / 300 + 1e-9));
    expect(tiles.stats().mergeMorphs).toBeGreaterThan(0);
    expect(tiles.group.children).toHaveLength(6);
    expect(tiles.lod().every((x) => x.morph === 0)).toBe(true);
    tiles.dispose();
  });

  it('stitches sides facing a coarser neighbour, also across cube faces, and keeps the patch count bounded under rapid zoom', () => {
    const now = clock();
    const tiles = terrainTiles(world, { budget: Infinity, cache: 32, resolution: 8, now });
    // Near a cube-face corner: patches of three faces meet.
    const corner = new Vector3(1, 1, 1).normalize();
    let maxShown = 0, stitchedAcrossFaces = 0;
    for (const d of [3, 1.5, 1.1, 1.03, 1.01, 1.03, 1.1, 1.5, 3, 1.01, 3, 1.01]) {
      for (let f = 0; f < 4; f++) {
        tiles.select(corner.clone().multiplyScalar(d), 0, 5);
        now.advance(120);
        maxShown = Math.max(maxShown, tiles.group.children.length);
        for (const area of coverage(tiles.group)) expect(area).toBeCloseTo(4, 9);
      }
      const lod = tiles.lod();
      for (const x of lod) {
        for (const s of x.side) expect(s).toBeGreaterThanOrEqual(0);
        // Stitch only towards coarser neighbours: a root never stitches.
        if (x.depth === 0) expect(x.side).toEqual([0, 0, 0, 0]);
      }
      const byFace = new Set(lod.filter((x) => x.side.some((s) => s === 1)).map((x) => x.key[0]));
      if (byFace.size >= 2) stitchedAcrossFaces++;
    }
    expect(tiles.stats().stitched).toBeGreaterThanOrEqual(0);
    expect(stitchedAcrossFaces).toBeGreaterThan(0);
    // Hysteresis widens the split band by mergeFactor only: bounded.
    expect(maxShown).toBeLessThan(200);
    console.info(`rapid zoom at a cube corner: max shown ${maxShown}`);
    tiles.dispose();
  });

  it('never changes authoritative terrain: physical heights, relief samples and builder bytes are identical with and without geomorph', () => {
    const probes = Array.from({ length: 64 }, (_, i) => {
      const t = i * 2.399963;
      const y = 1 - (2 * (i + 0.5)) / 64;
      const r = Math.sqrt(1 - y * y);
      return [Math.cos(t) * r, y, Math.sin(t) * r] as [number, number, number];
    });
    const sample = () => probes.map((v) => [physicalTerrain(world, v, 0).height, relief(73, 'continents-1').sample(v).height]);
    const before = sample();
    const now = clock();
    const on = terrainTiles(world, { budget: Infinity, cache: 32, resolution: 8, now });
    const off = terrainTiles(world, { budget: Infinity, cache: 32, resolution: 8, geomorph: false, mergeFactor: 1, now });
    for (const d of [3, 1.2, 1.03, 1.01, 1.2, 3]) {
      for (let f = 0; f < 6; f++) {
        const c = target.clone().multiplyScalar(d);
        on.select(c, 0, 4);
        off.select(c, 0, 4);
        now.advance(100);
      }
      // Any patch shown by both carries identical position bytes: morphing
      // happens in the vertex shader only.
      const pos = (t: typeof on) => new Map((t.group.children as Mesh[]).map((m) => [m.userData.face + m.userData.depth + ':' + m.userData.a0 + ':' + m.userData.b0, (m.geometry.getAttribute('position').array as Float32Array).slice()]));
      const a = pos(on), b = pos(off);
      for (const [k, v] of a) if (b.has(k)) expect(v).toEqual(b.get(k));
    }
    expect(sample()).toEqual(before);
    for (const v of probes) expect(on.heightAt(v)).toBe(off.heightAt(v));
    on.dispose();
    off.dispose();
  });
});
