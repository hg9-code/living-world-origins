import { detailFactory } from './detail';
import * as T from 'three';
import { faces, type SphericalWorld, type V } from '../planet/geometry';
import { adjacent, cell, half, point, size, surface, terrain } from './terrain';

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

type Patch = {
  mesh: T.Mesh;
  axis: T.Vector3;
  update(high: boolean, tick?: number): void;
  select(
    direction: T.Vector3,
    altitude: number,
    tick: number,
    limit: number,
  ): void;
  release(): void;
};
export function terrainTiles(world: SphericalWorld) {
  const group = new T.Group();
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
  });
  const populate = detailFactory(world);
  function patch(
    face: (typeof faces)[number],
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    depth: number,
  ): Patch {
    const mesh = new T.Mesh(new T.BufferGeometry(), material);
    mesh.receiveShadow = true;
    const axis = new T.Vector3(
      ...point(cell(x0, y0, face), (x1 - x0) / 2, (y1 - y0) / 2),
    );
    let detail = '';
    let props: T.Group | undefined;
    function removeProps() {
      if (!props) return;
      for (const item of props.children) (item as T.InstancedMesh).dispose();
      mesh.remove(props);
      props = undefined;
    }
    let children: ReturnType<typeof patch>[] = [];
    function release() {
      if (mesh.parent) {
        group.remove(mesh);
        removeProps();
        mesh.geometry.dispose();
        mesh.geometry = new T.BufferGeometry();
        detail = '';
      }
      for (const child of children) child.release();
      children = [];
    }
    function select(
      direction: T.Vector3,
      altitude: number,
      tick: number,
      limit: number,
    ) {
      const alignment = axis.dot(direction);
      const refine =
        depth < limit &&
        alignment > (depth ? 0.94 : 0.65) &&
        altitude < (depth ? 0.12 : 0.55);
      if (refine) {
        if (!children.length) {
          const mx = Math.floor((x0 + x1) / 2),
            my = Math.floor((y0 + y1) / 2);
          children = [
            patch(face, x0, mx, y0, my, depth + 1),
            patch(face, mx + 1, x1, y0, my, depth + 1),
            patch(face, x0, mx, my + 1, y1, depth + 1),
            patch(face, mx + 1, x1, my + 1, y1, depth + 1),
          ];
        }
        if (mesh.parent) {
          group.remove(mesh);
          removeProps();
          mesh.geometry.dispose();
          mesh.geometry = new T.BufferGeometry();
          detail = '';
        }
        for (const child of children)
          child.select(direction, altitude, tick, limit);
      } else {
        for (const child of children) child.release();
        children = [];
        update(depth === limit && alignment > 0.9, tick);
      }
    }
    function update(high: boolean, tick = 0) {
      const flooded = face === 'E' && tick % 120 >= 75;
      const key = String(high) + ':' + flooded;
      if (detail === key) return;
      detail = key;
      if (!mesh.parent) group.add(mesh);
      removeProps();
      const detailedCells: number[] = [];
      const positions: number[] = [],
        rgb: number[] = [];
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const id = cell(x, y, face);
          const kind = terrain(id, tick);
          if (high && depth) detailedCells.push(id);
          const height = Math.max(0, surface(kind).elevation);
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
            heights = [height, height, height],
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
              surface(terrain(neighbours[direction], tick)).elevation,
            );
            const high = height;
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
      if (detailedCells.length) {
        props = populate(detailedCells, tick);
        mesh.add(props);
      }
    }
    return { mesh, axis, update, select, release };
  }
  const tiles = faces.map((face) => patch(face, -half, half, -half, half, 0));
  for (const tile of tiles) tile.update(false);
  return {
    group,
    select(camera: T.Vector3, tick = 0, hierarchy = 0) {
      const direction = camera.clone().normalize();
      if (hierarchy) {
        for (const tile of tiles)
          tile.select(direction, camera.length() - 1, tick, hierarchy);
      } else {
        const nearest = tiles.reduce((a, b) =>
          a.axis.dot(direction) > b.axis.dot(direction) ? a : b,
        );
        for (const tile of tiles)
          tile.update(tile === nearest && camera.length() < 1.65, tick);
      }
    },
    cells: size * size * faces.length,
  };
}
