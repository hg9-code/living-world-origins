import { Triangle, Vector3 } from 'three';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const directory = process.argv[2] ?? 'public/assets/origins';
const catalog = JSON.parse(
  readFileSync(join(directory, 'catalog.json'), 'utf8'),
);
const floats = (v, n) =>
  Array.isArray(v) && v.length === n && v.every(Number.isFinite);
assert.equal(catalog.version, 1);
assert.equal(catalog.units, 'm');
assert.equal(catalog.up, 'Y');
const ids = new Set(),
  files = new Set();
let total = 0,
  maxTriangles = 0;

function readGlb(file) {
  const b = readFileSync(join(directory, file));
  assert.equal(b.toString('ascii', 0, 4), 'glTF');
  assert.equal(b.readUInt32LE(4), 2);
  assert.equal(b.readUInt32LE(8), b.length);
  const end = 20 + b.readUInt32LE(12);
  assert.equal(b.toString('ascii', 16, 20), 'JSON');
  assert.equal(b.toString('ascii', end + 4, end + 8), 'BIN\0');
  assert.equal(end + 8 + b.readUInt32LE(end), b.length);
  return [
    JSON.parse(b.toString('utf8', 20, end)),
    b.subarray(end + 8),
    b.length,
  ];
}

function accessor(json, binary, id) {
  const a = json.accessors[id],
    v = json.bufferViews[a.bufferView];
  const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
  const method = {
    5126: 'readFloatLE',
    5125: 'readUInt32LE',
    5123: 'readUInt16LE',
    5121: 'readUInt8',
  }[a.componentType];
  const bytes = a.componentType === 5121 ? 1 : a.componentType === 5123 ? 2 : 4;
  assert.ok(components && method && a.count > 0 && !a.sparse && v.buffer === 0);
  const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const stride = v.byteStride ?? components * bytes;
  assert.ok(
    start >= 0 &&
      start + stride * (a.count - 1) + components * bytes <=
        (v.byteOffset ?? 0) + v.byteLength,
  );
  assert.ok((v.byteOffset ?? 0) + v.byteLength <= binary.length);
  return {
    a,
    values: Array.from({ length: a.count }, (_, i) =>
      Array.from({ length: components }, (_, c) =>
        binary[method](start + i * stride + c * bytes),
      ),
    ),
  };
}

for (const item of catalog.assets) {
  assert.ok(/^[a-z-]+-\d\d$/.test(item.id) && !ids.has(item.id));
  ids.add(item.id);
  assert.equal(item.version, 1);
  assert.equal(item.license, 'CC0-1.0');
  // Wildlife creatures (OPT.4R) come from the Node glTF generator; every
  // other asset from the Blender generator.
  const creature = item.category === 'creature';
  assert.equal(
    item.source,
    creature ? 'scripts/assets/generate-fauna.mjs' : 'scripts/assets/generate.py',
  );
  if (creature) {
    assert.ok(
      item.rig &&
        typeof item.rig.root === 'string' &&
        Number.isInteger(item.rig.joints) &&
        item.rig.joints >= 8 &&
        item.rig.joints <= 32 &&
        item.rig.forward === '+Z',
    );
    assert.ok(item.animations.length >= 4 && item.collision === null);
  }
  assert.ok(floats(item.dimensions, 3) && item.dimensions.every((n) => n > 0));
  assert.ok(item.interaction.anchors.every((v) => floats(v, 3)));
  if (item.collision) {
    assert.ok(['bounds', 'capsule'].includes(item.collision.shape));
    if (item.collision.shape === 'capsule') {
      assert.ok(floats(item.collision.from, 3) && floats(item.collision.to, 3));
      assert.ok(
        Number.isFinite(item.collision.radius) && item.collision.radius > 0,
      );
    } else
      assert.ok(
        Number.isFinite(item.collision.padding) && item.collision.padding >= 0,
      );
  }
  let previousTriangles = Infinity;
  for (const name of ['high', 'medium', 'low']) {
    const lod = item.lod[name];
    assert.equal(lod.file, item.id + '.' + name + '.glb');
    files.add(lod.file);
    try {
      const [json, bin, bytes] = readGlb(lod.file);
      assert.equal(bytes, lod.bytes);
      assert.equal(json.asset.version, '2.0');
      assert.equal(json.buffers.length, 1);
      assert.equal(json.buffers[0].uri, undefined);
      assert.ok(json.scenes[json.scene].nodes.length && json.meshes.length > 0);
      assert.ok(
        json.images.every(
          (image) =>
            image.mimeType === 'image/png' &&
            Number.isInteger(image.bufferView) &&
            !image.uri,
        ),
      );
      assert.deepEqual(
        new Set(json.materials.map((m) => m.name)),
        new Set(item.materials),
      );
      for (const m of json.materials) {
        assert.ok(
          floats(m.pbrMetallicRoughness.baseColorFactor, 4) &&
            m.pbrMetallicRoughness.roughnessFactor > 0,
        );
        const tex = json.textures[m.normalTexture.index];
        assert.ok(json.images[tex.source]);
      }
      const character = item.category === 'character';
      const skinned = character || creature;
      const binary = (id) => accessor(json, bin, id);
      const min = [Infinity, Infinity, Infinity],
        max = [-Infinity, -Infinity, -Infinity];
      const anchors = item.interaction.surfaceCandidates ?? [];
      const clearance = anchors.map(() => Infinity);
      const triangle = new Triangle(),
        candidate = new Vector3(),
        closest = new Vector3();
      let triangles = 0;
      for (const mesh of json.meshes)
        for (const primitive of mesh.primitives) {
          assert.equal(primitive.mode ?? 4, 4);
          const attr = primitive.attributes;
          const p = binary(attr.POSITION),
            n = binary(attr.NORMAL),
            uv = binary(attr.TEXCOORD_0);
          assert.equal(p.a.type, 'VEC3');
          assert.equal(n.a.count, p.a.count);
          assert.equal(uv.a.count, p.a.count);
          assert.ok(json.materials[primitive.material]);
          p.values.forEach((v) =>
            v.forEach((value, i) => {
              assert.ok(Number.isFinite(value));
              min[i] = Math.min(min[i], value);
              max[i] = Math.max(max[i], value);
            }),
          );
          assert.ok(uv.values.every((v) => floats(v, 2)));
          assert.ok(
            n.values.every(
              (v) => floats(v, 3) && Math.abs(Math.hypot(...v) - 1) < 0.01,
            ),
          );
          const indexes = binary(primitive.indices);
          assert.ok(indexes.a.count >= 3 && indexes.a.count % 3 === 0);
          assert.ok(
            indexes.values.every(
              ([index]) =>
                Number.isSafeInteger(index) && index >= 0 && index < p.a.count,
            ),
          );
          if (name === 'high' && anchors.length)
            for (let i = 0; i < indexes.values.length; i += 3) {
              triangle.a.fromArray(p.values[indexes.values[i][0]]);
              triangle.b.fromArray(p.values[indexes.values[i + 1][0]]);
              triangle.c.fromArray(p.values[indexes.values[i + 2][0]]);
              if (triangle.getArea() < 1e-10) continue;
              anchors.forEach((anchor, j) => {
                candidate.fromArray(anchor.position);
                triangle.closestPointToPoint(candidate, closest);
                clearance[j] = Math.min(
                  clearance[j],
                  candidate.distanceTo(closest),
                );
              });
            }
          triangles += indexes.a.count / 3;
          if (skinned) {
            const joints = binary(attr.JOINTS_0),
              weights = binary(attr.WEIGHTS_0);
            assert.equal(joints.a.count, p.a.count);
            assert.equal(weights.a.count, p.a.count);
            assert.ok(
              joints.values.every((v) =>
                v.every((i) => i >= 0 && i < json.skins[0].joints.length),
              ),
            );
            assert.ok(
              weights.values.every(
                (v) =>
                  v.every((w) => w >= 0 && w <= 1) &&
                  Math.abs(v.reduce((a, b) => a + b, 0) - 1) < 0.001,
              ),
            );
          }
        }
      if (name === 'high')
        anchors.forEach((anchor, i) => {
          assert.ok(
            [
              'handhold',
              'foot-support',
              'observation',
              'branch-support',
              'ledge',
              'step-over',
              'vault',
            ].includes(anchor.kind),
          );
          assert.ok(
            floats(anchor.position, 3) &&
              floats(anchor.normal, 3) &&
              floats(anchor.limbOrigin, 3),
          );
          assert.ok(Math.abs(Math.hypot(...anchor.normal) - 1) < 0.001);
          assert.ok(
            clearance[i] < 0.025,
            anchor.kind + ' must be within 25 mm of exported geometry',
          );
          const delta = new Vector3(...anchor.limbOrigin).sub(
            new Vector3(...anchor.position),
          );
          assert.ok(
            anchor.maxReach > 0.45 &&
              anchor.maxReach < 1 &&
              delta.length() <= anchor.maxReach,
          );
          assert.ok(delta.dot(new Vector3(...anchor.normal)) > 0);
        });
      assert.equal(triangles, lod.triangles);
      assert.ok(triangles < previousTriangles && triangles <= 12000);
      assert.ok(
        floats(lod.dimensions, 3) &&
          max.every((v, i) => Math.abs(v - min[i] - lod.dimensions[i]) < 0.001),
      );
      assert.ok(
        lod.dimensions.every(
          (v, i) =>
            Math.abs(v - item.dimensions[i]) <=
            Math.max(0.15, item.dimensions[i] * 0.32),
        ),
      );
      if (skinned) {
        assert.equal(json.skins.length, 1);
        const skin = json.skins[0],
          set = new Set(skin.joints);
        assert.equal(set.size, character ? 18 : item.rig.joints);
        assert.equal(binary(skin.inverseBindMatrices).a.count, set.size);
        const parents = new Map();
        for (const parent of set)
          for (const child of json.nodes[parent].children ?? [])
            if (set.has(child)) parents.set(child, parent);
        assert.equal(parents.size, set.size - 1);
        for (const id of set) {
          let cursor = id;
          const seen = new Set();
          while (parents.has(cursor)) {
            assert.ok(!seen.has(cursor));
            seen.add(cursor);
            cursor = parents.get(cursor);
          }
          assert.equal(json.nodes[cursor].name, character ? 'pelvis' : item.rig.root);
        }
        assert.deepEqual(
          new Set(json.animations.map((a) => a.name)),
          new Set(item.animations),
        );
        assert.equal(json.animations.length, character ? 22 : item.animations.length);
        for (const a of json.animations) {
          assert.ok(
            a.channels.length &&
              a.channels.every(
                (c) =>
                  set.has(c.target.node) &&
                  ['rotation', 'translation', 'scale'].includes(c.target.path),
              ),
          );
          let moves = false,
            duration = 0;
          for (const channel of a.channels) {
            const sampler = a.samplers[channel.sampler];
            const first = binary(sampler.input),
              output = binary(sampler.output);
            assert.equal(first.a.count, output.a.count);
            assert.ok(
              first.values.every(
                ([v], i) =>
                  Number.isFinite(v) && (!i || v > first.values[i - 1][0]),
              ),
            );
            assert.ok(output.values.every((v) => v.every(Number.isFinite)));
            if (channel.target.path === 'rotation')
              assert.ok(
                output.values.every(
                  (v) => Math.abs(Math.hypot(...v) - 1) < 0.002,
                ),
              );
            if (channel.target.path === 'scale') {
              assert.ok(
                output.values.every((v) =>
                  v.every((value) => Math.abs(value - 1) < 0.001),
                ),
              );
            }
            if (channel.target.path === 'translation') {
              const node = json.nodes[channel.target.node];
              const rest = new Vector3(...(node.translation ?? [0, 0, 0]));
              assert.ok(
                output.values.every(
                  (v) => rest.distanceTo(new Vector3(...v)) < 0.8,
                ),
              );
            }
            moves ||= output.values.some((v) =>
              v.some((x, i) => Math.abs(x - output.values[0][i]) > 0.0001),
            );
            duration = Math.max(duration, first.values.at(-1)[0]);
          }
          assert.ok(duration >= 0.2 && duration <= 4 && moves);
        }
      } else assert.ok(!json.skins && !json.animations);
      previousTriangles = triangles;
      total += bytes;
      maxTriangles = Math.max(maxTriangles, triangles);
    } catch (error) {
      throw new Error('Invalid asset ' + lod.file, { cause: error });
    }
  }
}
assert.deepEqual(
  new Set(readdirSync(directory).filter((name) => name.endsWith('.glb'))),
  files,
);
console.log(
  JSON.stringify({
    assets: ids.size,
    files: files.size,
    bytes: total,
    maxTriangles,
    rssBytes: process.memoryUsage().rss,
  }),
);
