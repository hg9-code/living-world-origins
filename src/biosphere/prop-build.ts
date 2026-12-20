// Pure, deterministic prop instance builder (Phase 12A.1R.2-OPT.2R).
//
// The CPU half of the former mesh.ts buildProps(): the placement query
// (flora.within, unchanged) and the per-instance transform, grouped by GLB
// asset in first-appearance order and packed as column-major 4×4 matrices in
// one Float32Array. No Three.js, DOM or WebGL: it runs in a Web Worker or on
// the main thread with identical bytes.
//
// The arithmetic mirrors the Three.js r181 calls it replaces, operation for
// operation, in float64, then stores into Float32 exactly like
// InstancedMesh.setMatrixAt → Matrix4.toArray:
//   e     = normalize(cross(ref, up))          Vector3.crossVectors/normalize
//   north = cross(up, e)
//   x     = e·cos(yaw) + north·sin(yaw)        multiplyScalar/addScaledVector
//   z     = cross(x, up)
//   M     = makeBasis(x·s, up·s, z·s), setPosition(up·(1 + h/R))
// The byte equality with the OPT.2 path is checked against a reference
// captured before this module existed (scripts/props-reference.mjs).
//
// Presentation only: placements are not authoritative and nothing here
// changes flora rules, ecology, resources or collisions.
import type { Lod } from "../assets/catalog";
import type { AssetId, LayerName, Placement } from "./flora";
import type { Face } from "../planet/geometry";

export type PropInput = {
  face: Face;
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  layers: LayerName[];
  lod: Lod;
  radius: number;
};
/** One instanced asset: `count` matrices starting at instance `offset`. */
export type PropGroup = { asset: AssetId; lod: Lod; offset: number; count: number };
export type PropArrays = {
  groups: PropGroup[];
  /** 16 floats per instance, column-major, in group order. */
  matrices: Float32Array;
  instances: number;
};
type Within = (
  face: Face,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  include?: LayerName[],
) => Placement[];
type Lap = (stage: string, ms: number) => void;

/** Burial depth per asset (fraction of its scale) so bases meet the slope. */
export const sink: Partial<Record<AssetId, number>> = {
  "cliff-01": 0.55,
  "boulder-01": 0.3,
  "talus-01": 0.25,
  "stone-01": 0.06,
  "log-01": 0.08,
};
/** Grass and pebbles always use their lightest model. */
export const assetLod = (asset: AssetId, lod: Lod): Lod =>
  asset.startsWith("grass") || asset === "stone-01" ? "low" : lod;
// Alpine plants (trunks-4) use all three LODs like shrubs.

const clock = () =>
  typeof performance === "undefined" ? Date.now() : performance.now();

export function buildProps(
  flora: { within: Within },
  input: PropInput,
  lap?: Lap,
): PropArrays {
  const t0 = lap ? clock() : 0;
  const placements = flora.within(
    input.face,
    input.a0,
    input.a1,
    input.b0,
    input.b1,
    input.layers,
  );
  const t1 = lap ? clock() : 0;
  lap?.("props.query", t1 - t0);
  const byAsset = new Map<AssetId, Placement[]>();
  for (const p of placements) {
    const list = byAsset.get(p.asset);
    if (list) list.push(p);
    else byAsset.set(p.asset, [p]);
  }
  const R = input.radius;
  const matrices = new Float32Array(placements.length * 16);
  const groups: PropGroup[] = [];
  let i = 0;
  for (const [asset, list] of byAsset) {
    groups.push({ asset, lod: assetLod(asset, input.lod), offset: i, count: list.length });
    for (const p of list) {
      // trunks-3 props that follow the ground use their tilt as model up.
      const axis = p.tilt ?? p.up;
      const ux = axis[0],
        uy = axis[1],
        uz = axis[2];
      // ref = |up.y| > 0.9 ? (1,0,0) : (0,1,0); e = normalize(ref × up)
      const rx = Math.abs(uy) > 0.9 ? 1 : 0,
        ry = rx ? 0 : 1,
        rz = 0;
      let ex = ry * uz - rz * uy,
        ey = rz * ux - rx * uz,
        ez = rx * uy - ry * ux;
      const k = 1 / (Math.sqrt(ex * ex + ey * ey + ez * ez) || 1);
      ex *= k;
      ey *= k;
      ez *= k;
      // north = up × e
      const nx = uy * ez - uz * ey,
        ny = uz * ex - ux * ez,
        nz = ux * ey - uy * ex;
      // x = e·cos + north·sin (multiplyScalar, then addScaledVector)
      const c = Math.cos(p.yaw),
        s = Math.sin(p.yaw);
      let xx = ex * c,
        xy = ey * c,
        xz = ez * c;
      xx += nx * s;
      xy += ny * s;
      xz += nz * s;
      // z = x × up
      const zx = xy * uz - xz * uy,
        zy = xz * ux - xx * uz,
        zz = xx * uy - xy * ux;
      const scale = p.scale / R;
      const h = p.height - (sink[p.asset] ?? 0.04) * p.scale;
      const lift = 1 + h / R;
      const o = i * 16;
      matrices[o] = xx * scale;
      matrices[o + 1] = xy * scale;
      matrices[o + 2] = xz * scale;
      matrices[o + 3] = 0;
      matrices[o + 4] = ux * scale;
      matrices[o + 5] = uy * scale;
      matrices[o + 6] = uz * scale;
      matrices[o + 7] = 0;
      matrices[o + 8] = zx * scale;
      matrices[o + 9] = zy * scale;
      matrices[o + 10] = zz * scale;
      matrices[o + 11] = 0;
      matrices[o + 12] = p.up[0] * lift;
      matrices[o + 13] = p.up[1] * lift;
      matrices[o + 14] = p.up[2] * lift;
      matrices[o + 15] = 1;
      i++;
    }
  }
  lap?.("props.matrix", clock() - t1);
  return { groups, matrices, instances: placements.length };
}
