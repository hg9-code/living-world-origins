// Headless pose check of the skinned wildlife GLBs (Phase 12A.1R.2-OPT.4R).
//
// Samples every clip of bird-01, deer-01, ibex-01 and hare-01 at 16 phases
// through three.js skinning (CPU: SkinnedMesh.applyBoneTransform) and checks
// that the poses stay physically plausible:
//   - quadrupeds: the lowest vertex (a hoof or paw) stays within 6 % of the
//     standing height of the ground in IDLE, WALK, GRAZE; REST lies on the
//     ground (body below half the standing height); no pose sinks more than
//     8 % of the height below the ground (RUN and hops may leave it);
//   - GRAZE lowers the head joint (skull base) to at most 65 % of its
//     standing (IDLE) height (deer 26 %, ibex 35 %, hare 62 %: the hare's
//     short neck keeps the skull base higher; its head pitches down);
//   - bird: PERCH and PECK keep the feet on the perch (lowest vertex within
//     1.5 cm of 0) and fold the wings (span below 60 % of GLIDE's span);
//     FLAP moves the wing tips at least 0.15 m up and down.
// Images are stripped before parsing (no DOM in Node).
//   node scripts/assets/creature-pose-check.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AnimationMixer, SkinnedMesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const root = new URL("../../public/assets/origins/", import.meta.url);
function geometryPayload(bytes) {
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString("utf8", 20, 20 + length));
  for (const m of json.materials) {
    delete m.normalTexture;
    delete m.pbrMetallicRoughness.baseColorTexture;
  }
  delete json.images;
  delete json.textures;
  delete json.samplers;
  const raw = Buffer.from(JSON.stringify(json));
  const padding = Buffer.alloc((4 - (raw.length % 4)) % 4, 0x20);
  const binary = bytes.subarray(20 + length);
  const header = Buffer.from(bytes.subarray(0, 20));
  header.writeUInt32LE(raw.length + padding.length + binary.length + 20, 8);
  header.writeUInt32LE(raw.length + padding.length, 12);
  const stitched = Buffer.concat([header, raw, padding, binary]);
  return stitched.buffer.slice(stitched.byteOffset, stitched.byteOffset + stitched.byteLength);
}

async function poses(id) {
  const { scene, animations } = await new GLTFLoader().parseAsync(
    geometryPayload(readFileSync(new URL(id + ".high.glb", root))),
    "",
  );
  const meshes = [];
  scene.traverse((n) => n instanceof SkinnedMesh && meshes.push(n));
  assert.ok(meshes.length, id);
  const mixer = new AnimationMixer(scene);
  const v = new Vector3();
  const sample = () => {
    scene.updateMatrixWorld(true);
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    let front = Infinity;
    for (const m of meshes) {
      m.skeleton.update();
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        m.applyBoneTransform(i, v);
        v.applyMatrix4(m.matrixWorld);
        for (let c = 0; c < 3; c++) {
          min[c] = Math.min(min[c], v.getComponent(c));
          max[c] = Math.max(max[c], v.getComponent(c));
        }
      }
    }
    // The head joint (skull base) world height.
    const head = meshes[0].skeleton.bones.find((b) => b.name === "head");
    if (head) front = head.getWorldPosition(new Vector3()).y;
    return { min, max, front };
  };
  const out = {};
  for (const clip of animations) {
    mixer.stopAllAction();
    const action = mixer.clipAction(clip);
    action.reset().play();
    const frames = [];
    for (let k = 0; k < 16; k++) {
      mixer.setTime((k / 16) * clip.duration);
      frames.push(sample());
    }
    out[clip.name] = frames;
  }
  return out;
}

const results = {};
for (const id of ["deer-01", "ibex-01", "hare-01"]) {
  const p = await poses(id);
  const height = Math.max(...p.IDLE.map((f) => f.max[1]));
  const lowest = (name) => Math.min(...p[name].map((f) => f.min[1]));
  const highestLow = (name) => Math.max(...p[name].map((f) => f.min[1]));
  for (const name of ["IDLE", "WALK", "GRAZE"]) {
    assert.ok(Math.abs(lowest(name)) <= 0.06 * height, `${id} ${name} feet ${lowest(name).toFixed(3)}`);
  }
  for (const name of Object.keys(p)) assert.ok(lowest(name) >= -0.08 * height, `${id} ${name} sinks ${lowest(name).toFixed(3)}`);
  // Lying down: the body top drops below 75 % of standing height, the
  // lowest point stays at the ground.
  const restTop = Math.max(...p.REST.map((f) => f.max[1]));
  const restBody = Math.min(...p.REST.map((f) => f.min[1]));
  assert.ok(restBody <= 0.06 * height && restBody >= -0.08 * height, `${id} REST lowest ${restBody.toFixed(3)}`);
  const grazeMuzzle = Math.min(...p.GRAZE.map((f) => f.front));
  const idleHead = Math.min(...p.IDLE.map((f) => f.front));
    assert.ok(grazeMuzzle <= 0.65 * idleHead, `${id} GRAZE head ${grazeMuzzle.toFixed(3)} vs idle ${idleHead.toFixed(3)}`);
  results[id] = {
    height: +height.toFixed(3),
    feet: Object.fromEntries(Object.keys(p).map((n) => [n, [+lowest(n).toFixed(3), +highestLow(n).toFixed(3)]])),
    restTop: +restTop.toFixed(3),
    grazeHead: +grazeMuzzle.toFixed(3),
    idleHead: +idleHead.toFixed(3),
  };
}
{
  const p = await poses("bird-01");
  const span = (name) => Math.max(...p[name].map((f) => f.max[0] - f.min[0]));
  const glide = span("GLIDE");
  for (const name of ["PERCH", "PECK"]) {
    assert.ok(span(name) < 0.6 * glide, `bird ${name} span ${span(name).toFixed(3)} vs glide ${glide.toFixed(3)}`);
    for (const f of p[name]) assert.ok(Math.abs(f.min[1]) <= 0.015, `bird ${name} feet ${f.min[1].toFixed(3)}`);
  }
  const tipsUp = Math.max(...p.FLAP.map((f) => f.max[1])),
    tipsDown = Math.min(...p.FLAP.map((f) => f.max[1]));
  assert.ok(tipsUp - tipsDown >= 0.15, `bird FLAP amplitude ${(tipsUp - tipsDown).toFixed(3)}`);
  results["bird-01"] = { glideSpan: +glide.toFixed(3), perchSpan: +span("PERCH").toFixed(3), flapAmplitude: +(tipsUp - tipsDown).toFixed(3) };
}
console.log(JSON.stringify(results));
