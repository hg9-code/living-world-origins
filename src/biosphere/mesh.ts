import * as T from 'three';
import { faces, type SphericalWorld, type V } from '../planet/geometry';
import { adjacent, cell, half, point, size, terrain } from './terrain';
import { physicalTerrain } from './body';

const colors = {
  grass: 0x94aa59,
  forest: 0x305e3d,
  ford: 0x55bdb7,
  deep: 0x2a7196,
  bridge: 0xd1ae74,
  ocean: 0x214d7d,
  cliff: 0x625754,
  ridge: 0xa39b88,
  pass: 0xb5a180,
  heat: 0xcf9456,
  rock: 0x53545b,
  ice: 0x9bd5ed,
  cold: 0xe9f0e2,
  scree: 0x917567,
};

export function terrainTiles(world: SphericalWorld) {
  const group = new T.Group();
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
  });
  const tiles = faces.map((face) => {
    const mesh = new T.Mesh(new T.BufferGeometry(), material);
    mesh.receiveShadow = true;
    const axis = new T.Vector3(...point(cell(0, 0, face)));
    let detail = '';
    group.add(mesh);
    return {
      mesh,
      axis,
      update(high: boolean, tick = 0) {
        const flooded = face === 'E' && tick % 120 >= 75;
        const key = String(high) + ':' + flooded;
        if (detail === key) return;
        detail = key;
        const positions: number[] = [],
          rgb: number[] = [];
        for (let y = -half; y <= half; y++)
          for (let x = -half; x <= half; x++) {
            const id = cell(x, y, face);
            const kind = terrain(id, tick);
            const profile = physicalTerrain(world, point(id), tick);
            // Keep the cell perimeter identical at both detail levels.
            const corners = [
              point(id, -0.5, -0.5),
              point(id, 0.5, -0.5),
              point(id, 0.5, 0.5),
              point(id, -0.5, 0.5),
            ];
            const color = new T.Color(colors[kind]).multiplyScalar(
              0.9 + ((id * 17) % 13) / 80,
            );
            function triangle(
              a: V,
              b: V,
              c: V,
              heights = [profile.height, profile.height, profile.height],
            ) {
              for (const [index, v] of [a, b, c].entries()) {
                positions.push(
                  ...v.map((n) => n * (1 + heights[index] / world.radius)),
                );
                rgb.push(color.r, color.g, color.b);
              }
            }
            if (high) {
              for (let i = 0; i < 4; i++)
                triangle(corners[i], point(id), corners[(i + 1) % 4]);
            } else {
              triangle(corners[0], corners[2], corners[1]);
              triangle(corners[0], corners[3], corners[2]);
            }
            const neighbours = adjacent(id);
            for (const [edge, direction] of [2, 1, 0, 3].entries()) {
              const low = Math.max(
                0,
                physicalTerrain(world, point(neighbours[direction]), tick)
                  .height,
              );
              const high = profile.height;
              if (high <= low) continue;
              const a = corners[edge],
                b = corners[(edge + 1) % 4];
              triangle(a, b, b, [high, high, low]);
              triangle(a, b, a, [high, low, low]);
            }
          }
        const geometry = new T.BufferGeometry();
        geometry.setAttribute(
          'position',
          new T.Float32BufferAttribute(positions, 3),
        );
        geometry.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
        geometry.computeVertexNormals();
        mesh.geometry.dispose();
        mesh.geometry = geometry;
      },
    };
  });
  for (const tile of tiles) tile.update(false);
  return {
    group,
    select(camera: T.Vector3, tick = 0) {
      const direction = camera.clone().normalize();
      const nearest = tiles.reduce((a, b) =>
        a.axis.dot(direction) > b.axis.dot(direction) ? a : b,
      );
      for (const tile of tiles)
        tile.update(tile === nearest && camera.length() < 1.65, tick);
    },
    cells: size * size * faces.length,
  };
}
