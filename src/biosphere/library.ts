// Browser-side loader for the catalog GLB library (Phase 12A.1R.2).
//
// Loads the validated GLBs from public/assets/origins with GLTFLoader,
// flattens each static model into (geometry, material) parts in model space
// so they can be instanced, reuses materials, and keeps the skinned humanoid
// with its clips. Nothing here is authoritative: placement comes from
// flora.ts and the simulation.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { assetRoot, type Asset, type Lod } from '../assets/catalog';
import type { AssetId } from './flora';

export type Part = { geometry: T.BufferGeometry; material: T.Material };
export type Library = Awaited<ReturnType<typeof loadLibrary>>;

const environment: AssetId[] = [
  'pine-01',
  'pine-02',
  'oak-01',
  'oak-02',
  'stone-01',
  'boulder-01',
  'talus-01',
  'cliff-01',
  'grass-01',
  'grass-02',
  'shrub-01',
  'broadleaf-01',
  'berry-01',
  'log-01',
  'branch-01',
];
const lods: Lod[] = ['high', 'medium', 'low'];

export async function loadLibrary(options: { humanoidLod?: Lod } = {}) {
  const started = performance.now();
  const response = await fetch(assetRoot + 'catalog.json');
  if (!response.ok) throw Error('Không tải được danh mục GLB');
  const catalog: { assets: Asset[] } = await response.json();
  const byId = new Map(catalog.assets.map((a) => [a.id, a]));
  for (const id of [...environment, 'humanoid-01'])
    if (!byId.has(id)) throw Error('Danh mục thiếu mô hình ' + id);
  const loader = new GLTFLoader();
  const parts = new Map<string, Part[]>();
  const materials = new Set<T.Material>();
  const geometries = new Set<T.BufferGeometry>();
  let bytes = 0;
  async function loadStatic(id: AssetId, lod: Lod) {
    const entry = byId.get(id)!.lod[lod];
    const gltf = await loader.loadAsync(assetRoot + entry.file);
    bytes += entry.bytes;
    gltf.scene.updateMatrixWorld(true);
    const list: Part[] = [];
    gltf.scene.traverse((node) => {
      if (!(node instanceof T.Mesh) || node instanceof T.SkinnedMesh) return;
      const geometry = (node.geometry as T.BufferGeometry).clone();
      geometry.applyMatrix4(node.matrixWorld);
      geometry.computeBoundingSphere();
      (node.geometry as T.BufferGeometry).dispose();
      const material = node.material as T.MeshStandardMaterial;
      // Grass clumps carry a soil base plate for standalone preview. On the
      // planet the terrain is the soil, so the plate is not instanced.
      if (id.startsWith('grass') && material.name === 'Soil') return;
      if (material.name === 'Leaves' || material.map?.format === T.RGBAFormat)
        material.alphaTest = Math.max(material.alphaTest, 0.35);
      materials.add(material);
      geometries.add(geometry);
      list.push({ geometry, material });
    });
    if (!list.length) throw Error('GLB không có lưới tĩnh: ' + entry.file);
    parts.set(id + ':' + lod, list);
  }
  await Promise.all(
    environment.flatMap((id) => lods.map((lod) => loadStatic(id, lod))),
  );
  const humanoidLod = options.humanoidLod ?? 'high';
  const human = await loader.loadAsync(
    assetRoot + byId.get('humanoid-01')!.lod[humanoidLod].file,
  );
  bytes += byId.get('humanoid-01')!.lod[humanoidLod].bytes;
  const clips = new Map(human.animations.map((c) => [c.name, c]));
  for (const required of ['IDLE', 'WALK', 'RUN', 'REST', 'LOOK_AROUND'])
    if (!clips.has(required)) throw Error('Humanoid thiếu clip ' + required);
  const humanHeight = byId.get('humanoid-01')!.lod[humanoidLod].dimensions[1];
  const loadMs = performance.now() - started;
  return {
    catalog: byId,
    loadMs,
    bytes,
    files: environment.length * lods.length + 1,
    parts(id: AssetId, lod: Lod) {
      return parts.get(id + ':' + lod) ?? [];
    },
    /** Every static part of every asset and LOD (shader warm-up). */
    allParts(): [AssetId, Part][] {
      return environment.flatMap((id) =>
        lods.flatMap((lod) => (parts.get(id + ':' + lod) ?? []).map((p): [AssetId, Part] => [id, p])),
      );
    },
    /** A new skinned humanoid instance with its own mixer and clip actions. */
    humanoid() {
      const root = cloneSkinned(human.scene) as T.Object3D;
      root.traverse((node) => {
        if (node instanceof T.Mesh) {
          node.castShadow = true;
          node.frustumCulled = false;
        }
      });
      const mixer = new T.AnimationMixer(root);
      return { root, mixer, clips, height: humanHeight };
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) {
        for (const value of Object.values(m))
          if (value instanceof T.Texture) value.dispose();
        m.dispose();
      }
      human.scene.traverse((node) => {
        if (node instanceof T.Mesh) {
          node.geometry.dispose();
          for (const m of [node.material].flat()) m.dispose();
        }
      });
      parts.clear();
    },
  };
}
