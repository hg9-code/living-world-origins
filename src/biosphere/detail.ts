import * as T from 'three';
import type { SphericalWorld } from '../planet/geometry';
import { point, surface, terrain, type Kind } from './terrain';

export function detailFactory(world: SphericalWorld) {
  const built = [
    {
      geometry: new T.CylinderGeometry(0.065, 0.13, 1.3, 7),
      color: 0x76513b,
      height: 0.65,
    },
    {
      geometry: new T.ConeGeometry(0.65, 1.35, 7),
      color: 0x32553c,
      height: 1.55,
    },
    {
      geometry: new T.IcosahedronGeometry(0.55, 1),
      color: 0x696b65,
      height: 0.2,
    },
    {
      geometry: new T.IcosahedronGeometry(0.33, 0),
      color: 0x65774b,
      height: 0.19,
    },
  ].map((part) => ({
    ...part,
    material: new T.MeshStandardMaterial({
      color: part.color,
      roughness: 0.92,
      flatShading: true,
    }),
  }));
  const actor = new T.Object3D(),
    axis = new T.Vector3(0, 1, 0);
  return function populate(cells: number[], tick: number) {
    const group = new T.Group();
    const types: Kind[][] = [
      ['forest'],
      ['forest'],
      ['rock', 'scree'],
      ['grass'],
    ];
    for (const [index, part] of built.entries()) {
      const selected = cells.filter(
        (id) =>
          types[index].includes(terrain(id, tick)) &&
          (index !== 3 || id % 3 === 0),
      );
      if (!selected.length) continue;
      const mesh = new T.InstancedMesh(
        part.geometry,
        part.material,
        selected.length,
      );
      for (const [instance, id] of selected.entries()) {
        const offset = Math.sin(id * 9.137 + world.seed) * 0.24;
        const kind = terrain(id, tick);
        const up = new T.Vector3(...point(id, offset, -offset));
        actor.position
          .copy(up)
          .multiplyScalar(
            1 +
              (Math.max(0, surface(kind).elevation) + part.height) /
                world.radius,
          );
        actor.quaternion.setFromUnitVectors(axis, up);
        actor.rotateY(offset * 9);
        actor.scale.set(1 / world.radius, 1 / world.radius, 1 / world.radius);
        actor.updateMatrix();
        mesh.setMatrixAt(instance, actor.matrix);
      }
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  };
}
