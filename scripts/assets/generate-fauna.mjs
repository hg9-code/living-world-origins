// Deterministic generator of the skinned wildlife GLBs (Phase 12A.1R.2-OPT.4R
// highlands): bird-01 (one rig for finch, chough and gull; tinted per
// species at render time) and a parameterised quadruped rig for deer-01,
// ibex-01 and hare-01.
//
// Blender is not required: this script writes glTF 2.0 binaries directly —
// lofted elliptical sections skinned to a joint hierarchy (identity bind
// rotations), inverse bind matrices, LINEAR rotation/translation clips, and
// embedded PNG base-colour and normal textures. Three LODs per asset
// (decreasing section counts). Output is byte-deterministic for a seed.
//
//   node scripts/assets/generate-fauna.mjs [public/assets/origins]
//
// Writes <id>.<lod>.glb and merges the four entries into catalog.json
// (other entries untouched). Licence: CC0-1.0, generated in this repository.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const directory = process.argv[2] ?? "public/assets/origins";
export const faunaSource = "scripts/assets/generate-fauna.mjs";

// ---------------------------------------------------------------- math ----
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const lerp3 = (a, b, t) => add(a, mul(sub(b, a), t));
const r6 = (x) => Math.round(x * 1e6) / 1e6;
function quat(x, y, z) {
  // Euler XYZ (radians) to quaternion [x, y, z, w].
  const [cx, sx] = [Math.cos(x / 2), Math.sin(x / 2)],
    [cy, sy] = [Math.cos(y / 2), Math.sin(y / 2)],
    [cz, sz] = [Math.cos(z / 2), Math.sin(z / 2)];
  const q = [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
  const n = Math.hypot(...q);
  return q.map((v) => v / n);
}
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ----------------------------------------------------------------- PNG ----
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function png(width, height, rgba) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
/** Tileable value noise on a 64² texture. */
function noiseField(seed, size, cells) {
  const random = mulberry(seed);
  const grid = Array.from({ length: cells * cells }, () => random());
  const at = (x, y) => grid[((y % cells) + cells) % cells * cells + (((x % cells) + cells) % cells)];
  const s = (t) => t * t * (3 - 2 * t);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells,
        fy = (y / size) * cells;
      const ix = Math.floor(fx),
        iy = Math.floor(fy);
      const tx = s(fx - ix),
        ty = s(fy - iy);
      const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx;
      const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
      out[y * size + x] = a + (b - a) * ty;
    }
  return out;
}
/**
 * Material textures: `pattern(u, v, n)` gives the base colour (0–1 RGB) and
 * a height for the normal map (feather barbs, fur strands, horn ridges).
 */
function textures(seed, pattern) {
  const size = 64;
  const n1 = noiseField(seed, size, 8),
    n2 = noiseField(seed + 1, size, 16);
  const colour = new Uint8Array(size * size * 4),
    normal = new Uint8Array(size * size * 4),
    height = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const { rgb, h } = pattern(x / size, y / size, n1[i], n2[i]);
      height[i] = h;
      for (let c = 0; c < 3; c++) colour[i * 4 + c] = Math.round(Math.max(0, Math.min(1, rgb[c])) * 255);
      colour[i * 4 + 3] = 255;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const h = (dx, dy) => height[((y + dy + size) % size) * size + ((x + dx + size) % size)];
      const n = norm([(h(-1, 0) - h(1, 0)) * 2.5, (h(0, -1) - h(0, 1)) * 2.5, 1]);
      const i = (y * size + x) * 4;
      normal[i] = Math.round((n[0] * 0.5 + 0.5) * 255);
      normal[i + 1] = Math.round((n[1] * 0.5 + 0.5) * 255);
      normal[i + 2] = Math.round((n[2] * 0.5 + 0.5) * 255);
      normal[i + 3] = 255;
    }
  return { colour: png(size, size, colour), normal: png(size, size, normal) };
}

// ---------------------------------------------------------------- mesh ----
/**
 * A loft: elliptical sections along stations, capped at both ends.
 * station: { c: centre, a: axis A (unit), b: axis B (unit), ra, rb,
 *            w: { joint: weight } }
 */
function loft(stations, ring, material, uvScale = 1) {
  const verts = [],
    tris = [];
  const ringVerts = (s, k) => {
    const t = (k / ring) * Math.PI * 2;
    const p = add(s.c, add(mul(s.a, Math.cos(t) * s.ra), mul(s.b, Math.sin(t) * s.rb)));
    return p;
  };
  stations.forEach((s, j) => {
    for (let k = 0; k <= ring; k++) verts.push({ p: ringVerts(s, k % ring), uv: [k / ring, (j / (stations.length - 1)) * uvScale], w: s.w });
  });
  for (let j = 0; j < stations.length - 1; j++)
    for (let k = 0; k < ring; k++) {
      const a = j * (ring + 1) + k,
        b = a + 1,
        c = a + ring + 1,
        d = c + 1;
      tris.push([a, c, b], [b, c, d]);
    }
  // Caps: a centre vertex fan at each end.
  for (const [end, sign] of [
    [0, -1],
    [stations.length - 1, 1],
  ]) {
    const s = stations[end];
    const axis = norm(cross(s.a, s.b));
    const tip = add(s.c, mul(axis, sign * Math.min(s.ra, s.rb) * 0.35));
    const centre = verts.length;
    verts.push({ p: tip, uv: [0.5, end ? uvScale : 0], w: s.w });
    for (let k = 0; k < ring; k++) {
      const a = end * (ring + 1) + k,
        b = a + 1;
      tris.push(sign > 0 ? [a, b, centre] : [b, a, centre]);
    }
  }
  return { verts, tris, material };
}
/** Stations along a straight segment (ra, rb tapering), weights per t. */
function segment(from, to, r0, r1, n, weights, up = [0, 1, 0], flat = 1) {
  const axis = norm(sub(to, from));
  let a = norm(cross(axis, Math.abs(dot(axis, up)) > 0.95 ? [1, 0, 0] : up));
  const b = norm(cross(axis, a));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const r = r0 + (r1 - r0) * t;
    return { c: lerp3(from, to, t), a, b, ra: r, rb: r * flat, w: weights(t) };
  });
}
/** Stations along a polyline path (smooth radii), for horns and necks. */
function path(points, radii, weights, ring, material, up = [0, 1, 0]) {
  const st = points.map((c, i) => {
    const prev = points[Math.max(0, i - 1)],
      next = points[Math.min(points.length - 1, i + 1)];
    const axis = norm(sub(next, prev));
    const a = norm(cross(axis, Math.abs(dot(axis, up)) > 0.95 ? [1, 0, 0] : up));
    const b = norm(cross(axis, a));
    return { c, a, b, ra: radii[i], rb: radii[i], w: weights(i / (points.length - 1)) };
  });
  return loft(st, ring, material);
}
const only = (j) => () => ({ [j]: 1 });
const blend = (a, b, t0 = 0.6) => (t) => {
  const w = Math.max(0, Math.min(1, (t - t0) / (1 - t0)));
  return w <= 0 ? { [a]: 1 } : w >= 1 ? { [b]: 1 } : { [a]: 1 - w, [b]: w };
};

// --------------------------------------------------------------- glTF ----
function writeGlb({ name, joints, parts, materials, clips }) {
  // joints: [{ name, parent (index or -1), position (global, bind) }]
  const index = new Map(joints.map((j, i) => [j.name, i]));
  const byMaterial = new Map();
  for (const part of parts) {
    if (!byMaterial.has(part.material)) byMaterial.set(part.material, []);
    byMaterial.get(part.material).push(part);
  }
  const chunks = [];
  let offset = 0;
  const views = [],
    accessors = [];
  const view = (buf, target) => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) {
      chunks.push(Buffer.alloc(pad));
      offset += pad;
    }
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, ...(target ? { target } : {}) });
    chunks.push(buf);
    offset += buf.length;
    return views.length - 1;
  };
  const floats = (values, type, target, minmax = false) => {
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const buf = Buffer.alloc(values.length * n * 4);
    values.forEach((v, i) => (Array.isArray(v) ? v : [v]).forEach((x, c) => buf.writeFloatLE(x, (i * n + c) * 4)));
    const acc = { bufferView: view(buf, target), componentType: 5126, count: values.length, type };
    if (minmax) {
      const arr = values.map((v) => (Array.isArray(v) ? v : [v]));
      acc.min = Array.from({ length: n }, (_, c) => Math.fround(Math.min(...arr.map((v) => v[c]))));
      acc.max = Array.from({ length: n }, (_, c) => Math.fround(Math.max(...arr.map((v) => v[c]))));
    }
    accessors.push(acc);
    return accessors.length - 1;
  };
  const primitives = [];
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  const materialNames = [...byMaterial.keys()];
  for (const [mi, m] of materialNames.entries()) {
    const P = [],
      N = [],
      UV = [],
      J = [],
      W = [],
      I = [];
    for (const part of byMaterial.get(m)) {
      const base = P.length;
      // Smooth normals per part from its triangles.
      const acc = part.verts.map(() => [0, 0, 0]);
      for (const [a, b, c] of part.tris) {
        const n = cross(sub(part.verts[b].p, part.verts[a].p), sub(part.verts[c].p, part.verts[a].p));
        for (const v of [a, b, c]) acc[v] = add(acc[v], n);
      }
      part.verts.forEach((v, i) => {
        P.push(v.p.map(r6));
        let n = acc[i];
        if (len(n) < 1e-12) n = [0, 1, 0];
        N.push(norm(n));
        UV.push(v.uv);
        const entries = Object.entries(v.w)
          .map(([k, w]) => [index.get(k), w])
          .sort((x, y) => y[1] - x[1])
          .slice(0, 4);
        if (entries.some(([j]) => j === undefined)) throw Error("Unknown joint in " + name);
        const total = entries.reduce((s, [, w]) => s + w, 0);
        const jj = [0, 0, 0, 0],
          ww = [0, 0, 0, 0];
        entries.forEach(([j, w], k) => {
          jj[k] = j;
          ww[k] = w / total;
        });
        J.push(jj);
        W.push(ww);
        for (let c = 0; c < 3; c++) {
          lo[c] = Math.min(lo[c], v.p[c]);
          hi[c] = Math.max(hi[c], v.p[c]);
        }
      });
      for (const t of part.tris) I.push(t.map((x) => x + base));
    }
    triangles += I.length;
    const pos = floats(P, "VEC3", 34962, true),
      nor = floats(N, "VEC3", 34962),
      uv = floats(UV, "VEC2", 34962);
    const jb = Buffer.alloc(J.length * 4);
    J.forEach((v, i) => v.forEach((x, c) => (jb[i * 4 + c] = x)));
    accessors.push({ bufferView: view(jb, 34962), componentType: 5121, count: J.length, type: "VEC4" });
    const jointsAcc = accessors.length - 1;
    const weightsAcc = floats(W, "VEC4", 34962);
    if (P.length > 65535) throw Error("too many vertices");
    const ib = Buffer.alloc(I.length * 3 * 2);
    I.flat().forEach((x, i) => ib.writeUInt16LE(x, i * 2));
    accessors.push({ bufferView: view(ib, 34963), componentType: 5123, count: I.length * 3, type: "SCALAR" });
    primitives.push({
      attributes: { POSITION: pos, NORMAL: nor, TEXCOORD_0: uv, JOINTS_0: jointsAcc, WEIGHTS_0: weightsAcc },
      indices: accessors.length - 1,
      material: mi,
    });
  }
  // Textures and materials.
  const images = [],
    texturesOut = [],
    materialsOut = [];
  for (const name of materialNames) {
    const m = materials[name];
    const t = textures(m.seed, m.pattern);
    images.push({ bufferView: view(t.colour), mimeType: "image/png", name: name + "-colour" });
    texturesOut.push({ source: images.length - 1, sampler: 0 });
    images.push({ bufferView: view(t.normal), mimeType: "image/png", name: name + "-normal" });
    texturesOut.push({ source: images.length - 1, sampler: 0 });
    materialsOut.push({
      name,
      pbrMetallicRoughness: {
        baseColorFactor: m.color,
        baseColorTexture: { index: texturesOut.length - 2 },
        metallicFactor: 0,
        roughnessFactor: m.roughness,
      },
      normalTexture: { index: texturesOut.length - 1, scale: 1 },
    });
  }
  // Nodes: 0 scene root, 1 skinned mesh, then joints.
  const nodes = [
    { name, children: [1, 2] },
    { name: name + "-mesh", mesh: 0, skin: 0 },
  ];
  const jointNode = (i) => 2 + i;
  joints.forEach((j, i) => {
    const parent = j.parent >= 0 ? joints[j.parent].position : [0, 0, 0];
    const node = { name: j.name, translation: sub(j.position, parent).map(r6) };
    const kids = joints.map((k, ki) => (k.parent === i ? jointNode(ki) : -1)).filter((x) => x >= 0);
    if (kids.length) node.children = kids;
    nodes.push(node);
  });
  if (joints[0].parent !== -1 || joints.slice(1).some((j) => j.parent < 0)) throw Error("joint 0 must be the only root");
  nodes[0].children = [1, jointNode(0)];
  // Inverse bind matrices: identity rotation, translation -global.
  const ibm = joints.map((j) => {
    const p = j.position.map(r6);
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1];
  });
  const ibmAcc = floats(ibm, "MAT4");
  // Animations.
  const animations = clips.map((clip) => {
    const samplers = [],
      channels = [];
    const times = Array.from({ length: clip.frames + 1 }, (_, i) => r6((i / clip.frames) * clip.duration));
    const input = floats(times, "SCALAR", undefined, true);
    for (const [jname, f] of Object.entries(clip.rotation)) {
      const values = times.map((t) => quat(...f(t / clip.duration)));
      samplers.push({ input, output: floats(values, "VEC4"), interpolation: "LINEAR" });
      channels.push({ sampler: samplers.length - 1, target: { node: jointNode(index.get(jname)), path: "rotation" } });
    }
    for (const [jname, f] of Object.entries(clip.translation ?? {})) {
      const j = joints[index.get(jname)];
      const rest = sub(j.position, j.parent >= 0 ? joints[j.parent].position : [0, 0, 0]);
      const values = times.map((t) => add(rest, f(t / clip.duration)).map(r6));
      samplers.push({ input, output: floats(values, "VEC3"), interpolation: "LINEAR" });
      channels.push({ sampler: samplers.length - 1, target: { node: jointNode(index.get(jname)), path: "translation" } });
    }
    return { name: clip.name, samplers, channels };
  });
  const bin = Buffer.concat(chunks);
  const binPadded = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const json = {
    asset: { version: "2.0", generator: "living-world-origins " + faunaSource },
    scene: 0,
    scenes: [{ name, nodes: [0] }],
    nodes,
    meshes: [{ name, primitives }],
    skins: [{ name: name + "-rig", inverseBindMatrices: ibmAcc, joints: joints.map((_, i) => jointNode(i)), skeleton: jointNode(0) }],
    animations,
    materials: materialsOut,
    textures: texturesOut,
    images,
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: binPadded.length }],
  };
  let text = Buffer.from(JSON.stringify(json), "utf8");
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.write("glTF", 0, "ascii");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + text.length + 8 + binPadded.length, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(text.length, 0);
  jh.write("JSON", 4, "ascii");
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(binPadded.length, 0);
  bh.write("BIN\0", 4, "ascii");
  const glb = Buffer.concat([header, jh, text, bh, binPadded]);
  return { glb, triangles, dimensions: [0, 1, 2].map((c) => r6(hi[c] - lo[c])) };
}

// ---------------------------------------------------------------- bird ----
const feathers = {
  seed: 9101,
  color: [1, 1, 1, 1],
  roughness: 0.85,
  // Neutral plumage (tinted per species): barbs along v, darker tips.
  pattern: (u, v, n1, n2) => {
    const barb = 0.5 + 0.5 * Math.sin((u * 40 + n1 * 3) * Math.PI);
    const tip = Math.pow(Math.abs(Math.sin(v * Math.PI * 4 + n2 * 2)), 6);
    const g = 0.72 + 0.12 * barb - 0.3 * tip + 0.08 * (n2 - 0.5);
    return { rgb: [g, g * 0.98, g * 0.95], h: 0.6 * barb + 0.4 * (1 - tip) };
  },
};
const beak = {
  seed: 9102,
  color: [0.92, 0.72, 0.28, 1],
  roughness: 0.45,
  pattern: (u, v, n1) => ({ rgb: [0.95 + 0.05 * n1, 0.9, 0.85], h: 0.2 * n1 }),
};
function bird(detail) {
  const ring = [10, 7, 5][detail],
    st = [8, 5, 3][detail];
  const joints = [
    { name: "body", parent: -1, position: [0, 0.11, 0] },
    { name: "neck", parent: 0, position: [0, 0.15, 0.1] },
    { name: "head", parent: 1, position: [0, 0.17, 0.14] },
    { name: "tail", parent: 0, position: [0, 0.11, -0.1] },
    { name: "wing_L1", parent: 0, position: [0.05, 0.14, 0.03] },
    { name: "wing_L2", parent: 4, position: [0.18, 0.14, 0.02] },
    { name: "wing_L3", parent: 5, position: [0.31, 0.14, 0.0] },
    { name: "wing_R1", parent: 0, position: [-0.05, 0.14, 0.03] },
    { name: "wing_R2", parent: 7, position: [-0.18, 0.14, 0.02] },
    { name: "wing_R3", parent: 8, position: [-0.31, 0.14, 0.0] },
    { name: "leg_L", parent: 0, position: [0.025, 0.07, 0.01] },
    { name: "leg_R", parent: 0, position: [-0.025, 0.07, 0.01] },
  ];
  const parts = [];
  // Body: spindle from tail root to chest.
  const body = Array.from({ length: st + 1 }, (_, i) => {
    const t = i / st;
    const z = -0.11 + 0.24 * t;
    const r = Math.sin(Math.PI * (0.08 + 0.84 * t)) ** 0.8;
    return {
      c: [0, 0.11 + 0.02 * t, z],
      a: [1, 0, 0],
      b: [0, 1, 0],
      ra: 0.058 * r + 0.006,
      rb: 0.055 * r + 0.006,
      w: t > 0.85 ? { body: 0.6, neck: 0.4 } : t < 0.1 ? { body: 0.7, tail: 0.3 } : { body: 1 },
    };
  }).map((s) => ({ ...s, a: [1, 0, 0], b: [0, 1, 0] }));
  // Loft along +Z: section axes must be perpendicular to Z.
  parts.push(loft(body, ring, "Feathers"));
  // Head and neck.
  parts.push(loft(segment([0, 0.145, 0.1], [0, 0.175, 0.17], 0.036, 0.03, Math.max(2, st - 3), blend("neck", "head", 0.3)), ring, "Feathers"));
  // Beak.
  parts.push(loft(segment([0, 0.172, 0.185], [0, 0.165, 0.23], 0.012, 0.002, 2, only("head")), Math.max(4, ring - 3), "Beak"));
  // Tail: a flat fan.
  parts.push(loft(segment([0, 0.115, -0.09], [0, 0.11, -0.22], 0.03, 0.055, Math.max(2, st - 4), only("tail"), [0, 1, 0], 0.12), ring, "Feathers"));
  // Wings: thin tapered aerofoils along ±X, skinned across three joints.
  for (const side of [1, -1]) {
    const L = side > 0 ? "L" : "R";
    const n = st * 2;
    const stations = Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n;
      const x = side * (0.045 + 0.39 * t);
      const chord = 0.11 * (1 - 0.55 * t) + 0.02;
      const w =
        t < 0.3
          ? { ["wing_" + L + "1"]: 1 }
          : t < 0.36
            ? { ["wing_" + L + "1"]: (0.36 - t) / 0.06, ["wing_" + L + "2"]: (t - 0.3) / 0.06 }
            : t < 0.62
              ? { ["wing_" + L + "2"]: 1 }
              : t < 0.68
                ? { ["wing_" + L + "2"]: (0.68 - t) / 0.06, ["wing_" + L + "3"]: (t - 0.62) / 0.06 }
                : { ["wing_" + L + "3"]: 1 };
      return { c: [x, 0.14, 0.03 - 0.06 * t - chord * 0.2], a: [0, 0, 1], b: [0, 1, 0], ra: chord / 2, rb: 0.008 * (1 - 0.6 * t) + 0.002, w };
    });
    parts.push(loft(stations, Math.max(4, ring - 2), "Feathers"));
    // M1: primary feathers fanning from the hand (wing_*3): a fingered tip
    // that reads in flight and folds with the hand.
    for (let k = 0; k < (detail === 2 ? 2 : 4); k++) {
      const f = detail === 2 ? k * 2 + 0.5 : k;
      const root = [side * (0.36 + 0.012 * f), 0.14, -0.012 - 0.022 * f];
      const tip = add(root, [side * (0.07 - 0.008 * f), 0, -0.02 - 0.03 * f]);
      parts.push(loft(segment(root, tip, 0.012, 0.004, 2, only("wing_" + L + "3"), [0, 1, 0], 0.18), 4, "Feathers"));
    }
    // Legs with a foot.
    parts.push(loft(segment([side * 0.025, 0.075, 0.01], [side * 0.025, 0.0, 0.015], 0.006, 0.004, 2, only("leg_" + L)), 4, "Beak"));
    parts.push(loft(segment([side * 0.025, 0.003, -0.01], [side * 0.025, 0.003, 0.04], 0.005, 0.003, 1, only("leg_" + L), [0, 1, 0], 0.5), 4, "Beak"));
  }
  const s = Math.sin,
    TAU = Math.PI * 2;
  const wings = (f) => {
    const r = {};
    for (const [L, sg] of [
      ["L", 1],
      ["R", -1],
    ]) {
      const [a, b, c] = f(sg);
      r["wing_" + L + "1"] = (t) => a(t);
      r["wing_" + L + "2"] = (t) => b(t);
      r["wing_" + L + "3"] = (t) => c(t);
    }
    return r;
  };
  // Folded wing (perch, peck): humerus back, forearm forward, hand back.
  const fold = (sg) => [() => [0, sg * 1.25, sg * -0.12], () => [0, sg * -2.6, 0], () => [0, sg * 2.5, 0]];
  const clips = [
    {
      name: "FLAP",
      duration: 0.5,
      frames: 12,
      rotation: {
        ...wings((sg) => [
          (t) => [0, 0, sg * 0.95 * s(TAU * t)],
          (t) => [0, 0, sg * 0.35 * s(TAU * t - 0.6)],
          (t) => [0, sg * 0.15 * s(TAU * t), sg * 0.3 * s(TAU * t - 1.1)],
        ]),
        tail: (t) => [0.1 * s(TAU * t), 0, 0],
        head: (t) => [-0.05 * s(TAU * t), 0, 0],
      },
      translation: { body: (t) => [0, -0.01 * s(TAU * t), 0] },
    },
    {
      name: "GLIDE",
      duration: 2,
      frames: 16,
      rotation: {
        ...wings((sg) => [
          (t) => [0, 0, sg * (0.12 + 0.04 * s(TAU * t))],
          (t) => [0, 0, sg * (-0.04 + 0.02 * s(TAU * t))],
          (t) => [0, 0, sg * (-0.06 + 0.03 * s(TAU * t + 1))],
        ]),
        tail: (t) => [0.05 * s(TAU * t), 0.06 * s(TAU * t * 0.5 * 2), 0],
        head: (t) => [0, 0.15 * s(TAU * t), 0],
      },
    },
    {
      name: "LAND",
      duration: 0.8,
      frames: 12,
      rotation: {
        ...wings((sg) => [
          (t) => [-0.6 * t, sg * -0.2 * t, sg * (0.4 + 0.6 * s(Math.PI * t))],
          (t) => [0, 0, sg * 0.3 * s(Math.PI * t)],
          (t) => [0, 0, sg * 0.2],
        ]),
        body: (t) => [-0.5 * s(Math.PI * Math.min(1, t * 1.2)), 0, 0],
        tail: (t) => [0.6 * t, 0, 0],
        leg_L: (t) => [-0.8 * t, 0, 0],
        leg_R: (t) => [-0.8 * t, 0, 0],
      },
    },
    {
      name: "PERCH",
      duration: 3,
      frames: 12,
      rotation: {
        ...wings((sg) => fold(sg)),
        head: (t) => [0, 0.5 * s(TAU * t) * (s(TAU * t * 2) > 0 ? 1 : 0.6), 0],
        tail: (t) => [-0.08 + 0.05 * s(TAU * t * 2), 0, 0],
      },
      translation: { body: (t) => [0, 0.002 * s(TAU * t * 2), 0] },
    },
    {
      name: "PECK",
      duration: 1,
      frames: 12,
      rotation: {
        ...wings((sg) => fold(sg)),
        body: (t) => [0.35 + 0.15 * Math.max(0, s(TAU * t)), 0, 0],
        neck: (t) => [0.4 * Math.max(0, s(TAU * t)), 0, 0],
        head: (t) => [0.5 * Math.max(0, s(TAU * t)), 0, 0],
        tail: () => [-0.3, 0, 0],
      },
    },
  ];
  return { name: "bird-01", joints, parts, materials: { Feathers: feathers, Beak: beak }, clips };
}

// ----------------------------------------------------------- quadruped ----
const furPattern = (base, belly, seed) => ({
  seed,
  color: [1, 1, 1, 1],
  roughness: 0.92,
  pattern: (u, v, n1, n2) => {
    const strand = 0.5 + 0.5 * Math.sin((u * 64 + n2 * 4) * Math.PI);
    // u wraps around the section: 0.75 is the underside (−B axis).
    const under = Math.max(0, Math.cos((u - 0.75) * Math.PI * 2)) ** 2;
    const k = 0.85 + 0.15 * n1;
    const rgb = base.map((c, i) => (c * (1 - under) + belly[i] * under) * k * (0.92 + 0.08 * strand));
    return { rgb, h: 0.5 * strand + 0.5 * n2 };
  },
});
const hornMaterial = (seed) => ({
  seed,
  color: [1, 1, 1, 1],
  roughness: 0.6,
  pattern: (u, v, n1) => {
    const ridge = 0.5 + 0.5 * Math.sin(v * 60 + n1);
    const g = 0.32 + 0.1 * ridge;
    return { rgb: [g * 1.25, g * 1.1, g * 0.85], h: ridge };
  },
});
function quadruped(id, detail) {
  const ring = [10, 7, 5][detail],
    st = [8, 5, 3][detail];
  const P = {
    // M1 silhouettes: slimmer deer legs and a heavier neck base, a stockier
    // ibex, and a rounder hare with long ears and long hind feet (it read
    // as a small deer before). Joints, names and clips are unchanged.
    "deer-01": { L: 1.5, H: 0.95, girth: 0.2, leg: 0.044, neck: 0.85, head: 0.28, fur: [[0.55, 0.36, 0.2], [0.86, 0.78, 0.66]], tail: 0.12, hop: false, neckBase: 0.6, ear: 0.13 },
    "ibex-01": { L: 1.25, H: 0.8, girth: 0.23, leg: 0.06, neck: 0.62, head: 0.26, fur: [[0.5, 0.43, 0.33], [0.78, 0.72, 0.62]], tail: 0.08, hop: false, neckBase: 0.58, ear: 0.1 },
    "hare-01": { L: 0.46, H: 0.24, girth: 0.1, leg: 0.022, neck: 0.1, head: 0.12, fur: [[0.6, 0.5, 0.36], [0.9, 0.87, 0.8]], tail: 0.05, hop: true, neckBase: 0.5, ear: 0.1 },
  }[id];
  const { L, H } = P;
  const hipZ = -L * 0.32,
    chestZ = L * 0.3;
  const hindH = P.hop ? H * 1.15 : H,
    foreH = P.hop ? H * 0.75 : H;
  const joints = [
    { name: "hips", parent: -1, position: [0, hindH, hipZ] },
    { name: "spine", parent: 0, position: [0, (hindH + foreH) / 2 + P.girth * 0.1, 0] },
    { name: "chest", parent: 1, position: [0, foreH, chestZ] },
    { name: "neck", parent: 2, position: [0, foreH + P.girth * 0.5, chestZ + P.girth * 0.6] },
    { name: "head", parent: 3, position: [0, foreH + P.neck * 0.85, chestZ + P.girth * 0.6 + P.neck * 0.45] },
    { name: "tail", parent: 0, position: [0, hindH + P.girth * 0.3, hipZ - P.girth * 0.9] },
  ];
  const legs = [
    ["FL", 1, chestZ, foreH, 2],
    ["FR", -1, chestZ, foreH, 2],
    ["HL", 1, hipZ, hindH, 0],
    ["HR", -1, hipZ, hindH, 0],
  ];
  for (const [n, sx, z, h, parent] of legs) {
    joints.push({ name: n + "_upper", parent, position: [sx * P.girth * 0.55, h - P.girth * 0.3, z] });
    joints.push({ name: n + "_lower", parent: joints.length - 1, position: [sx * P.girth * 0.55, (h - P.girth * 0.3) * 0.48, z + (n[0] === "H" ? -P.girth * 0.25 : 0.02)] });
  }
  const parts = [];
  // Torso: from rump to chest, blended hips → spine → chest.
  const n = st + 2;
  const torso = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const z = hipZ - P.girth * 1.0 + (chestZ - hipZ + P.girth * 1.7) * t;
    const h = hindH + (foreH - hindH) * t + P.girth * 0.1;
    const r = Math.sin(Math.PI * (0.06 + 0.88 * t)) ** 0.5;
    const w = t < 0.45 ? { hips: 1 - t / 0.45, spine: t / 0.45 } : { spine: (1 - t) / 0.55, chest: (t - 0.45) / 0.55 };
    return { c: [0, h, z], a: [1, 0, 0], b: [0, 1, 0], ra: P.girth * 0.95 * r + 0.01 * H, rb: P.girth * 1.1 * r + 0.01 * H, w };
  });
  parts.push(loft(torso, ring, "Fur"));
  // Neck and head.
  const nk = joints[3].position,
    hd = joints[4].position;
  parts.push(loft(segment(nk, hd, P.girth * P.neckBase, P.girth * 0.32, Math.max(2, st - 3), blend("neck", "head", 0.7)), ring, "Fur"));
  const snout = add(hd, [0, -P.head * 0.25, P.head * 0.9]);
  parts.push(loft(segment(add(hd, [0, 0, -P.head * 0.2]), snout, P.head * 0.36, P.head * 0.16, Math.max(2, st - 3), only("head")), ring, "Fur"));
  // Legs: one continuous loft from inside the body to the hoof, skinned
  // from the upper joint to the lower one across the knee (no seam).
  for (const [name, sx] of legs) {
    const up = joints.find((j) => j.name === name + "_upper").position,
      kn = joints.find((j) => j.name === name + "_lower").position;
    const foot = [sx * P.girth * 0.55, 0.0, kn[2] + (name[0] === "H" && P.hop ? P.girth * 0.6 : 0.01)];
    const hoof = add(foot, [0, P.leg * 1.2, 0]);
    const pts = [add(up, [0, P.girth * 0.45, 0]), up, kn, lerp3(kn, hoof, 0.5), hoof];
    const radii = [P.leg * 1.9, P.leg * 1.5, P.leg * 0.95, P.leg * 0.7, P.leg * 0.62];
    const k = Math.max(2, st - 4);
    const stations = [],
      rr = [],
      ww = [];
    for (let i = 0; i < pts.length - 1; i++)
      for (let j = 0; j < k; j++) {
        const t = j / k;
        stations.push(lerp3(pts[i], pts[i + 1], t));
        rr.push(radii[i] + (radii[i + 1] - radii[i]) * t);
        // Upper joint above the knee, blending over the knee segment.
        const g = i + t;
        ww.push(g < 1.7 ? { [name + "_upper"]: 1 } : g < 2.3 ? { [name + "_upper"]: (2.3 - g) / 0.6, [name + "_lower"]: (g - 1.7) / 0.6 } : { [name + "_lower"]: 1 });
      }
    stations.push(hoof);
    rr.push(radii.at(-1));
    ww.push({ [name + "_lower"]: 1 });
    parts.push(path(stations, rr, (t) => ww[Math.round(t * (ww.length - 1))], Math.max(5, ring - 3), "Fur", [0, 0, 1]));
    parts.push(loft(segment(hoof, foot, P.leg * 0.66, P.leg * 0.72, 1, only(name + "_lower")), Math.max(5, ring - 3), P.hop ? "Fur" : "Horn"));
    // Hare: long flat hind feet along the ground (heel to toe), short paws.
    if (P.hop && name[0] === "H")
      parts.push(loft(segment(add(foot, [0, P.leg * 0.9, -P.girth * 0.7]), add(foot, [0, P.leg * 0.75, P.girth * 0.55]), P.leg * 1.1, P.leg * 0.8, 2, only(name + "_lower"), [0, 1, 0], 0.55), Math.max(5, ring - 3), "Fur"));
  }
  // Tail.
  const tl = joints[5].position;
  parts.push(
    P.hop
      ? // A round scut.
        loft(segment(add(tl, [0, P.tail * 0.1, P.tail * 0.2]), add(tl, [0, -P.tail * 0.1, -P.tail * 0.55]), P.tail * 0.55, P.tail * 0.3, 2, only("tail")), Math.max(5, ring - 3), "Fur")
      : loft(segment(tl, add(tl, [0, -P.tail * 0.5, -P.tail]), P.tail * 0.35, P.tail * 0.15, 2, only("tail")), Math.max(5, ring - 3), "Fur"),
  );
  // Ears, antlers, horns.
  for (const sx of [1, -1]) {
    if (id === "hare-01")
      // Long upright ears, swept back, broad and flat.
      parts.push(loft(segment(add(hd, [sx * P.head * 0.18, P.head * 0.25, -P.head * 0.12]), add(hd, [sx * P.head * 0.38, P.head * 1.75, -P.head * 0.8]), P.head * 0.19, P.head * 0.07, Math.max(2, st - 4), only("head"), [0, 0, 1], 0.32), Math.max(5, ring - 3), "Fur"));
    else parts.push(loft(segment(add(hd, [sx * P.head * 0.25, P.head * 0.2, -P.head * 0.15]), add(hd, [sx * P.head * 0.62, P.head * 0.5, -P.head * 0.32]), P.head * P.ear, P.head * 0.04, 2, only("head"), [0, 0, 1], 0.4), Math.max(5, ring - 3), "Fur"));
    if (id === "deer-01") {
      const base = add(hd, [sx * P.head * 0.18, P.head * 0.35, -P.head * 0.1]);
      const beam = [base, add(base, [sx * 0.08, 0.14, -0.05]), add(base, [sx * 0.15, 0.3, -0.02]), add(base, [sx * 0.18, 0.45, 0.04])];
      parts.push(path(beam, [0.022, 0.018, 0.014, 0.006], only("head"), Math.max(4, ring - 4), "Horn"));
      for (const k of [1, 2]) {
        const from = beam[k];
        parts.push(path([from, add(from, [sx * 0.02, 0.09, 0.06]), add(from, [sx * 0.03, 0.15, 0.1])], [0.012, 0.008, 0.003], only("head"), Math.max(4, ring - 4), "Horn"));
      }
    }
    if (id === "ibex-01") {
      // Long ridged horns sweeping back in an arc.
      const base = add(hd, [sx * P.head * 0.15, P.head * 0.35, -P.head * 0.05]);
      const pts = Array.from({ length: Math.max(4, st) }, (_, i) => {
        const a = (i / (Math.max(4, st) - 1)) * 2.1;
        return add(base, [sx * 0.03 * a, 0.28 * Math.sin(a), -0.28 * (1 - Math.cos(a))]);
      });
      // Ridged: the radius swells at each annual ring.
      parts.push(path(pts, pts.map((_, i) => (0.04 * (1 - i / pts.length) + 0.004) * (1 + 0.1 * (i % 2))), only("head"), Math.max(5, ring - 3), "Horn"));
    }
  }
  // Ibex beard under the chin.
  if (id === "ibex-01")
    parts.push(loft(segment(add(hd, [0, -P.head * 0.32, P.head * 0.5]), add(hd, [0, -P.head * 0.78, P.head * 0.38]), P.head * 0.09, P.head * 0.025, 2, only("head")), Math.max(5, ring - 3), "Fur"));
  // Clips.
  const s = Math.sin,
    TAU = Math.PI * 2;
  const gait = (period, swing, flex, pairs) => {
    const r = {};
    for (const [name, , , , , phase] of legs.map((l, i) => [...l, pairs[i]])) {
      r[name + "_upper"] = (t) => [swing * s(TAU * t + phase), 0, 0];
      r[name + "_lower"] = (t) => [(name[0] === "F" ? 1 : -1) * flex * Math.max(0, s(TAU * t + phase + 0.9)), 0, 0];
    }
    return r;
  };
  const walk = P.hop ? [0, 0, 0.3, 0.3] : [0, Math.PI, Math.PI, 0];
  const run = P.hop ? [0, 0.15, Math.PI, Math.PI + 0.15] : [0, 0.4, Math.PI, Math.PI + 0.4];
  // Lying down: forelegs tucked back under the chest, hind legs folded
  // forward under the belly.
  const fold = (k) => ({
    FL_upper: () => [1.35 * k, 0, 0],
    FL_lower: () => [-2.5 * k, 0, 0],
    FR_upper: () => [1.35 * k, 0, 0],
    FR_lower: () => [-2.5 * k, 0, 0],
    HL_upper: () => [-1.25 * k, 0, 0],
    HL_lower: () => [2.45 * k, 0, 0],
    HR_upper: () => [-1.25 * k, 0, 0],
    HR_lower: () => [2.45 * k, 0, 0],
  });
  const clips = [
    {
      name: "IDLE",
      duration: 3,
      frames: 12,
      rotation: {
        chest: (t) => [0.02 * s(TAU * t * 2), 0, 0],
        head: (t) => [0.05 * s(TAU * t), 0.35 * s(TAU * t), 0],
        tail: (t) => [0.3 * Math.max(0, s(TAU * t * 3)), 0, 0],
      },
    },
    {
      name: "WALK",
      duration: P.hop ? 0.7 : 1.1,
      frames: 16,
      rotation: {
        ...gait(1, P.hop ? 0.5 : 0.42, 0.6, walk),
        neck: (t) => [0.06 * s(TAU * t * 2), 0, 0],
        hips: (t) => [0, 0.04 * s(TAU * t), 0.03 * s(TAU * t)],
      },
      translation: { hips: (t) => [0, 0.012 * H * (P.hop ? 8 : 1) * Math.abs(s(TAU * t)), 0] },
    },
    {
      name: "RUN",
      duration: P.hop ? 0.45 : 0.6,
      frames: 16,
      rotation: {
        ...gait(1, P.hop ? 0.9 : 0.75, 1.0, run),
        hips: (t) => [0.12 * s(TAU * t), 0, 0],
        chest: (t) => [-0.12 * s(TAU * t), 0, 0],
        neck: (t) => [0.1 * s(TAU * t + 1), 0, 0],
      },
      translation: { hips: (t) => [0, 0.06 * H * Math.max(0, s(TAU * t)), 0] },
    },
    {
      name: "GRAZE",
      duration: 2.4,
      frames: 12,
      // Head down to the grass: the chest dips, the neck and head bend.
      rotation: {
        chest: () => [P.hop ? 0.3 : 0.3, 0, 0],
        neck: (t) => [P.hop ? 1.35 : 1.58 + 0.04 * s(TAU * t * 2), 0, 0],
        head: (t) => [(P.hop ? 0.1 : -0.1) + 0.08 * s(TAU * t * 4), 0.1 * s(TAU * t), 0],
        FL_upper: () => [-0.32, 0, 0],
        FR_upper: () => [-0.12, 0, 0],
        FL_lower: () => [0.1, 0, 0],
        tail: (t) => [0.2 * Math.max(0, s(TAU * t * 2)), 0, 0],
      },
    },
    {
      name: "REST",
      duration: 3,
      frames: 8,
      rotation: {
        ...fold(1),
        neck: () => [-0.2, 0, 0],
        head: (t) => [0.1, 0.25 * s(TAU * t), 0],
      },
      // Belly on the ground: the body sinks by the leg length.
      translation: {
        // Folded legs take about a quarter of the drop (checked by
        // scripts/assets/creature-pose-check.mjs: nothing below the ground).
        hips: () => [0, -(hindH - P.girth * 1.05) * (P.hop ? 0.36 : 0.72), 0],
        chest: () => [0, -(foreH - hindH) * 1, 0],
      },
    },
  ];
  return {
    name: id,
    joints,
    parts,
    materials: { Fur: furPattern(P.fur[0], P.fur[1], 9200 + id.length * 7 + (P.hop ? 1 : 0) + (id === "ibex-01" ? 5 : 0)), Horn: hornMaterial(9300 + id.length) },
    clips,
  };
}

// --------------------------------------------------------------- write ----
const specs = [
  { id: "bird-01", build: bird, rig: { root: "body", joints: 12 }, seed: 9101 },
  { id: "deer-01", build: (d) => quadruped("deer-01", d), rig: { root: "hips", joints: 14 }, seed: 9201 },
  { id: "ibex-01", build: (d) => quadruped("ibex-01", d), rig: { root: "hips", joints: 14 }, seed: 9202 },
  { id: "hare-01", build: (d) => quadruped("hare-01", d), rig: { root: "hips", joints: 14 }, seed: 9203 },
];
const catalogPath = join(directory, "catalog.json");
const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
const entries = [];
for (const spec of specs) {
  const lod = {};
  let dims, clipNames, materialNames;
  for (const [d, name] of ["high", "medium", "low"].entries()) {
    const model = spec.build(d);
    const out = writeGlb(model);
    if (model.joints.length !== spec.rig.joints) throw Error(spec.id + " joints");
    const file = spec.id + "." + name + ".glb";
    writeFileSync(join(directory, file), out.glb);
    lod[name] = { file, triangles: out.triangles, bytes: out.glb.length, dimensions: out.dimensions };
    dims ??= out.dimensions;
    clipNames = model.clips.map((c) => c.name);
    materialNames = [...new Set(model.parts.map((p) => p.material))];
  }
  entries.push({
    id: spec.id,
    category: "creature",
    version: 1,
    dimensions: dims,
    lod,
    materials: materialNames,
    collision: null,
    interaction: { candidate: false, anchors: [] },
    animations: clipNames,
    rig: { root: spec.rig.root, joints: spec.rig.joints, forward: "+Z" },
    source: faunaSource,
    license: "CC0-1.0",
    seed: spec.seed,
  });
}
catalog.assets = [...catalog.assets.filter((a) => !specs.some((s) => s.id === a.id)), ...entries];
writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + "\n");
console.log(JSON.stringify(entries.map((e) => ({ id: e.id, tris: Object.values(e.lod).map((l) => l.triangles), bytes: Object.values(e.lod).map((l) => l.bytes), dims: e.dimensions }))));
