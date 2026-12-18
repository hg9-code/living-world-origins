import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { AnimationMixer, SkinnedMesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const root = new URL('../../public/assets/origins/', import.meta.url);
const transitions = [
  ['IDLE', 'WALK'],
  ['WALK', 'RUN'],
  ['RUN', 'JUMP_PREPARE'],
  ['JUMP_PREPARE', 'JUMP_TAKEOFF'],
  ['JUMP_TAKEOFF', 'JUMP_AIRBORNE'],
  ['JUMP_AIRBORNE', 'JUMP_LANDING'],
  ['JUMP_LANDING', 'RECOVER'],
  ['IDLE', 'CLIMB_TREE'],
  ['CLIMB_TREE', 'HANG'],
  ['HANG', 'PULL_UP'],
  ['CLIMB_ROCK', 'OBSERVE'],
  ['OBSERVE', 'DESCEND'],
];

function geometryPayload(bytes) {
  // Retain original numeric accessors. Strip material images for headless loading.
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + length));
  for (const material of json.materials) delete material.normalTexture;
  delete json.images;
  delete json.textures;
  const raw = Buffer.from(JSON.stringify(json));
  const padding = Buffer.alloc((4 - (raw.length % 4)) % 4, 0x20);
  const binary = bytes.subarray(20 + length);
  const header = Buffer.from(bytes.subarray(0, 20));
  header.writeUInt32LE(raw.length + padding.length + binary.length + 20, 8);
  header.writeUInt32LE(raw.length + padding.length, 12);
  const stitched = Buffer.concat([header, raw, padding, binary]);
  return stitched.buffer.slice(
    stitched.byteOffset,
    stitched.byteOffset + stitched.byteLength,
  );
}

const catalog = JSON.parse(readFileSync(new URL('catalog.json', root), 'utf8'));
const baseline = new Map();
for (const level of ['high', 'medium', 'low']) {
  const started = performance.now();
  const file = readFileSync(new URL('humanoid-01.' + level + '.glb', root));
  const { scene, animations } = await new GLTFLoader().parseAsync(
    geometryPayload(file),
    '',
  );
  const loadMs = performance.now() - started;
  const mixer = new AnimationMixer(scene);
  const meshes = [];
  scene.traverse((node) => {
    if (node instanceof SkinnedMesh) meshes.push(node);
  });
  assert.ok(meshes.length);
  scene.updateMatrixWorld(true);
  const joints = meshes[0].skeleton.bones;
  const chainLength = (names) => {
    const positions = names.map((name) =>
      joints
        .find((bone) => bone.name.replace('.', '') === name)
        .getWorldPosition(new Vector3()),
    );
    return (
      positions[0].distanceTo(positions[1]) +
      positions[1].distanceTo(positions[2])
    );
  };
  const arm = chainLength(['upper_armR', 'forearmR', 'handR']);
  const leg = chainLength(['thighR', 'shinR', 'footR']);
  for (const asset of catalog.assets)
    for (const anchor of asset.interaction.surfaceCandidates ?? []) {
      const expected = ['handhold', 'ledge', 'vault'].includes(anchor.kind)
        ? arm
        : leg;
      assert.ok(
        Math.abs(expected - anchor.maxReach) < 0.001,
        asset.id + ' ' + anchor.kind,
      );
    }
  assert.equal(animations.length, 22);
  const coords = new Vector3(),
    transformed = new Vector3(),
    scale = new Vector3();
  const streams = meshes.map((mesh) => {
    const position = mesh.geometry.attributes.position,
      index = mesh.geometry.index;
    const points = Array.from({ length: position.count }, () => new Vector3());
    const edges = [];
    for (let i = 0; i < index.count; i += 3)
      for (let k = 0; k < 3; k++) {
        const a = index.getX(i + k),
          b = index.getX(i + ((k + 1) % 3));
        const distance = coords
          .fromBufferAttribute(position, a)
          .distanceTo(transformed.fromBufferAttribute(position, b));
        if (distance > 0.015) edges.push([a, b, distance]);
      }
    return { mesh, position, points, edges };
  });
  let maximumStretch = 1,
    minimumStretch = 1,
    frames = 0;
  function sample() {
    scene.updateMatrixWorld(true);
    for (const { mesh, position, points, edges } of streams) {
      for (const joint of mesh.skeleton.bones) {
        joint.getWorldScale(scale);
        assert.ok(
          scale.toArray().every((value) => Math.abs(value - 1) < 0.001),
        );
        assert.ok(joint.matrixWorld.elements.every(Number.isFinite));
      }
      for (const [i, p] of points.entries()) {
        p.fromBufferAttribute(position, i);
        mesh.applyBoneTransform(i, p);
        assert.ok(p.toArray().every(Number.isFinite) && p.length() < 2.6);
      }
      for (const [a, b, rest] of edges) {
        const stretch = points[a].distanceTo(points[b]) / rest;
        maximumStretch = Math.max(maximumStretch, stretch);
        minimumStretch = Math.min(minimumStretch, stretch);
      }
    }
    frames++;
  }
  for (const clip of animations) {
    const action = mixer.clipAction(clip).reset().play();
    const signature = [];
    for (let i = 0; i <= 12; i++) {
      mixer.setTime(((clip.duration * i) / 12) * 0.99999);
      sample();
      for (const joint of meshes[0].skeleton.bones)
        signature.push(...joint.matrixWorld.elements);
    }
    action.stop();
    if (level === 'high') baseline.set(clip.name, signature);
    else
      assert.ok(
        signature.every(
          (value, i) => Math.abs(value - baseline.get(clip.name)[i]) < 0.0001,
        ),
        clip.name,
      );
  }
  for (const [from, to] of transitions) {
    mixer.stopAllAction();
    mixer.setTime(0);
    const previous = mixer
      .clipAction(animations.find((clip) => clip.name === from))
      .reset()
      .play();
    previous.time = previous.getClip().duration * 0.7;
    const next = mixer
      .clipAction(animations.find((clip) => clip.name === to))
      .reset()
      .play();
    next.crossFadeFrom(previous, 0.22, false);
    for (let i = 0; i < 8; i++) {
      mixer.update(0.033);
      sample();
    }
  }
  assert.ok(maximumStretch < 3.6 && minimumStretch > 0.04, {
    maximumStretch,
    minimumStretch,
  });
  const animationBytes = animations.reduce(
    (total, clip) =>
      total +
      clip.tracks.reduce(
        (size, track) =>
          size + track.times.byteLength + track.values.byteLength,
        0,
      ),
    0,
  );
  console.log({
    level,
    bytes: file.length,
    loadMs,
    animationBytes,
    frames,
    maximumStretch,
    minimumStretch,
    rss: process.memoryUsage().rss,
  });
}
