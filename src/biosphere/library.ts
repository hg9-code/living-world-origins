// Browser-side loader for the catalog GLB library (Phase 12A.1R.2).
//
// Loads the validated GLBs from public/assets/origins with GLTFLoader,
// flattens each static model into (geometry, material) parts in model space
// so they can be instanced, reuses materials, and keeps the skinned humanoid
// with its clips. Nothing here is authoritative: placement comes from
// flora.ts and the simulation.
import { seatedClip } from '../planet/seated';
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
  // trunks-4 alpine vegetation (M1).
  'flower-01',
  'flower-02',
  'alpine-shrub-01',
  'cushion-01',
  'tussock-01',
];
const lods: Lod[] = ['high', 'medium', 'low'];
/** Vessels and cargo containers (M2): static, three LODs each. */
export const transportIds = ['raft-01', 'boat-01', 'sailboat-01', 'crate-01', 'sack-01', 'basket-01'] as const;
export type TransportAssetId = (typeof transportIds)[number];
/** Skinned wildlife (OPT.4R highlands): one rig per body plan. */
export const creatureIds = ['bird-01', 'deer-01', 'ibex-01', 'hare-01'] as const;
export type CreatureId = (typeof creatureIds)[number];

export async function loadLibrary(options: { humanoidLod?: Lod } = {}) {
  const started = performance.now();
  const response = await fetch(assetRoot + 'catalog.json');
  if (!response.ok) throw Error('Không tải được danh mục GLB');
  const catalog: { assets: Asset[] } = await response.json();
  const byId = new Map(catalog.assets.map((a) => [a.id, a]));
  for (const id of [...environment, 'humanoid-01', ...creatureIds, ...transportIds])
    if (!byId.has(id)) throw Error('Danh mục thiếu mô hình ' + id);
  const loader = new GLTFLoader();
  const parts = new Map<string, Part[]>();
  const materials = new Set<T.Material>();
  const geometries = new Set<T.BufferGeometry>();
  let bytes = 0;
  async function loadStatic(id: AssetId | TransportAssetId, lod: Lod) {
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
    [...environment, ...transportIds].flatMap((id) => lods.map((lod) => loadStatic(id, lod))),
  );
  const humanoidLod = options.humanoidLod ?? 'high';
  const human = await loader.loadAsync(
    assetRoot + byId.get('humanoid-01')!.lod[humanoidLod].file,
  );
  bytes += byId.get('humanoid-01')!.lod[humanoidLod].bytes;
  const clips = new Map(human.animations.map((c) => [c.name, c]));
  for (const required of ['IDLE', 'WALK', 'RUN', 'REST', 'LOOK_AROUND'])
    if (!clips.has(required)) throw Error('Humanoid thiếu clip ' + required);
  // Seated passengers (M2R): derived from the rig's own IDLE and REST clips.
  const seated = seatedClip(clips.get('IDLE')!, clips.get('REST')!);
  if (seated) clips.set('SEATED', seated);
  const humanHeight = byId.get('humanoid-01')!.lod[humanoidLod].dimensions[1];
  // Wildlife rigs (high LOD: at most ~1.9k triangles each).
  const creatures = new Map(
    await Promise.all(
      creatureIds.map(async (id) => {
        const entry = byId.get(id)!.lod.high;
        const gltf = await loader.loadAsync(assetRoot + entry.file);
        bytes += entry.bytes;
        const clips = new Map(gltf.animations.map((c) => [c.name, c]));
        for (const name of byId.get(id)!.animations)
          if (!clips.has(name)) throw Error(id + ' thiếu clip ' + name);
        return [id, { scene: gltf.scene, clips, dimensions: entry.dimensions }] as const;
      }),
    ),
  );
  const loadMs = performance.now() - started;
  return {
    catalog: byId,
    loadMs,
    bytes,
    files: (environment.length + transportIds.length) * lods.length + 1 + creatureIds.length,
    parts(id: AssetId | TransportAssetId, lod: Lod) {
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
    /**
     * A new skinned creature with its own mixer. `tint` multiplies the
     * neutral base colour of the first material (bird plumage per species);
     * tinted materials are cloned per instance and disposed with it.
     */
    creature(id: CreatureId, tint?: number) {
      const c = creatures.get(id)!;
      const root = cloneSkinned(c.scene) as T.Object3D;
      const owned: T.Material[] = [];
      root.traverse((node) => {
        if (!(node instanceof T.Mesh)) return;
        node.castShadow = true;
        node.frustumCulled = false;
        if (tint !== undefined) {
          node.material = [node.material].flat().map((m) => {
            const copy = (m as T.MeshStandardMaterial).clone();
            if (copy.name === 'Feathers' || copy.name === 'Fur') copy.color.setHex(tint);
            owned.push(copy);
            return copy;
          });
          if ((node.material as T.Material[]).length === 1) node.material = (node.material as T.Material[])[0];
        }
      });
      return {
        root,
        mixer: new T.AnimationMixer(root),
        clips: c.clips,
        dimensions: c.dimensions,
        dispose: () => owned.forEach((m) => m.dispose()),
      };
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const c of creatures.values())
        c.scene.traverse((node) => {
          if (node instanceof T.Mesh) {
            node.geometry.dispose();
            for (const m of [node.material].flat()) {
              for (const value of Object.values(m)) if (value instanceof T.Texture) value.dispose();
              m.dispose();
            }
          }
        });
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
