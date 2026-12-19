import type { MultiAgentEnvironment } from '../social/environment';
import { choices, type Choice } from '../rl/policy';
import { stride, width, unpack, type Replay } from './codec';
export const pinned =
  '3a28b64063b8bf9a64e4b1b6ec37915a22986286524bbe10338a83c353eb53b1';
export type Stage = 'idle' | 'running' | 'paused' | 'stopped' | 'complete';
export type Progress = {
  stage: Stage;
  episode: number;
  steps: number;
  loss: number;
  bytes: number;
};
export type Frame = {
  view: ReturnType<MultiAgentEnvironment['view']>;
  round: number;
  active: number[];
  senses: Float64Array;
  replay: ReturnType<Replay['stats']>;
};
export type Scores = {
  success: number[];
  seconds: number[];
  water: number[];
  food: number[];
  violations: number;
  latency: number;
  bytes: number;
};
export type Review = {
  candidate: Scores;
  incumbent: Scores;
  passed: boolean;
  hash: string;
  against: string;
};
export type Jobs = {
  ping: [null, boolean];
  probe: [Float64Array, Float64Array];
  open: [{ seed: number; capacity: number }, Frame];
  step: [{ round: number; actions: (Choice | null)[]; epoch: number }, Frame];
  snapshot: [null, string];
  batch: [number, Float64Array];
  load: [{ checkpoint: string; approval: string }, string];
  infer: [{ ids: number[]; senses: Float64Array }, Choice[]];
  start: [number, Progress];
  pause: [null, Progress];
  resume: [null, Progress];
  stop: [null, Progress];
  train: [{ episodes: number; ms: number }, Progress];
  checkpoint: [null, string];
  restore: [string, Progress];
  evaluate: [{ candidate: string; incumbent: string }, Review];
  simulate: [{ seed: number; rounds: number }, string];
  patch: [PatchRequest, PatchReply];
  props: [PropsRequest, PropsReply];
};
/** Terrain patch generation request (Phase 12A.1R.2-OPT.2, presentation only). */
export type PatchRequest = {
  key: string;
  epoch: number;
  seed: number;
  geography: string;
  /** Terrain rule id (OPT.4: relief-2 depends on the radius). */
  terrain: string;
  /**
   * 'geomorph': morph, seam and level-independent material data only (the
   * builder's float normal, colour and splats are not sent); 'full': the
   * builder's arrays only (geomorph off).
   */
  render: 'full' | 'geomorph';
  face: string;
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  res: number;
  radius: number;
};
export type PatchWater = {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  info: Float32Array;
  index: Uint16Array;
};
export type PatchReply = {
  key: string;
  epoch: number;
  res: number;
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  splatA: Float32Array;
  splatB: Float32Array;
  index: Uint16Array;
  water: PatchWater | null;
  /** OPT.3 render-only geomorph and seam data (patch-morph.ts). */
  shadeNormal: Float32Array;
  morph: Float32Array;
  morphNormal: Float32Array;
  /** OPT.4 packed level-independent material (patch-material.ts). */
  material: PatchMaterial | null;
  triangles: number;
  samples: number;
};
export type PatchMaterial = {
  color: Uint16Array;
  morphColor: Uint16Array;
  splatA: Uint8Array;
  splatB: Uint8Array;
  morphSplatA: Uint8Array;
  morphSplatB: Uint8Array;
};
/** Prop instance generation for one patch (Phase 12A.1R.2-OPT.2R, presentation only). */
export type PropsRequest = {
  key: string;
  epoch: number;
  seed: number;
  geography: string;
  terrain: string;
  /** Flora rule (OPT.4 trunks-2 density). */
  collision: string;
  face: string;
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  layers: string[];
  lod: string;
  radius: number;
};
/** Instanced assets in scene order; group i owns counts[i] matrices. */
export type PropsReply = {
  key: string;
  epoch: number;
  assets: string[];
  lods: string[];
  counts: number[];
  matrices: Float32Array;
  instances: number;
};
export type Kind = keyof Jobs;
export type Role = 'simulation' | 'inference' | 'training' | 'terrain';
export const roles: Record<Role, Kind[]> = {
  simulation: ['open', 'step', 'snapshot', 'batch', 'simulate'],
  inference: ['load', 'infer'],
  training: [
    'start',
    'pause',
    'resume',
    'stop',
    'train',
    'checkpoint',
    'restore',
    'evaluate',
  ],
  terrain: ['patch', 'props'],
};
export type Envelope = {
  protocol: 1;
  schema: 1;
  id: number;
  worker: number;
  job: number;
  kind: Kind;
  time: number;
  type: 'request' | 'result' | 'error';
  payload: unknown;
  ms: number;
};
export function envelope(
  worker: number,
  id: number,
  job: number,
  kind: Kind,
  payload: unknown,
): Envelope {
  return {
    protocol: 1,
    schema: 1,
    id,
    worker,
    job,
    kind,
    time: Date.now(),
    type: 'request',
    payload,
    ms: 0,
  };
}
const integer = (
  v: unknown,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const positive = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;
const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const text = (v: unknown) =>
  typeof v === 'string' && v.length > 0 && v.length <= 1000000;
function exact(v: unknown, keys: string): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const fields = keys.split(' ');
  return (
    Object.keys(v).length === fields.length &&
    fields.every((k) => Object.hasOwn(v, k))
  );
}
function numeric(v: unknown, max: number): v is Float64Array {
  return (
    v instanceof Float64Array &&
    v.byteOffset === 0 &&
    v.buffer instanceof ArrayBuffer &&
    v.buffer.byteLength === v.byteLength &&
    v.length <= max &&
    v.every(Number.isFinite)
  );
}
function sensory(v: unknown, n: number) {
  if (!numeric(v, width * 4) || v.length !== width * n) return false;
  for (let i = 0; i < n; i++) unpack(v.subarray(i * width, (i + 1) * width));
  return true;
}
function ids(v: unknown): v is number[] {
  return (
    Array.isArray(v) &&
    v.length <= 4 &&
    new Set(v).size === v.length &&
    v.every((i) => integer(i, 0, 3))
  );
}
const choice = (v: unknown) => choices.some((a) => a === v);
function accepts(k: Kind, v: unknown) {
  switch (k) {
    case 'ping':
    case 'pause':
    case 'resume':
    case 'stop':
    case 'checkpoint':
    case 'snapshot':
      return v === null;
    case 'probe':
      return numeric(v, 65536);
    case 'open':
      return (
        exact(v, 'seed capacity') &&
        integer(v.seed, 0, 0xffffffff) &&
        integer(v.capacity, 1, 4096)
      );
    case 'step':
      return (
        exact(v, 'round actions epoch') &&
        integer(v.round, 0, 179) &&
        integer(v.epoch, 1) &&
        Array.isArray(v.actions) &&
        v.actions.length === 4 &&
        v.actions.every((a) => a === null || choice(a))
      );
    case 'batch':
      return integer(v, 1, 256);
    case 'load':
      return (
        exact(v, 'checkpoint approval') &&
        text(v.checkpoint) &&
        hash(v.approval)
      );
    case 'infer':
      return (
        exact(v, 'ids senses') &&
        ids(v.ids) &&
        v.ids.length > 0 &&
        sensory(v.senses, v.ids.length)
      );
    case 'start':
      return integer(v, 0, 0xffffffff);
    case 'train':
      return (
        exact(v, 'episodes ms') &&
        integer(v.episodes, 1, 128) &&
        integer(v.ms, 1, 50)
      );
    case 'restore':
      return text(v);
    case 'evaluate':
      return (
        exact(v, 'candidate incumbent') &&
        text(v.candidate) &&
        text(v.incumbent)
      );
    case 'patch':
      return patchRequest(v);
    case 'props':
      return propsRequest(v);
    case 'simulate':
      return (
        exact(v, 'seed rounds') &&
        integer(v.seed, 0, 0xffffffff) &&
        integer(v.rounds, 1, 200)
      );
  }
}
const faceIds = ['E', 'W', 'N', 'S', 'F', 'B'];
const unit = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= -1 && v <= 1;
function patchRequest(v: unknown) {
  return (
    exact(v, 'key epoch seed geography terrain render face a0 a1 b0 b1 res radius') &&
    ruleId(v.terrain) &&
    (v.render === 'full' || v.render === 'geomorph') &&
    typeof v.key === 'string' &&
    v.key.length > 0 &&
    v.key.length <= 200 &&
    integer(v.epoch, 0) &&
    integer(v.seed, 0, 0xffffffff) &&
    typeof v.geography === 'string' &&
    /^[a-z0-9-]{1,32}$/.test(v.geography) &&
    faceIds.includes(v.face as string) &&
    unit(v.a0) &&
    unit(v.a1) &&
    unit(v.b0) &&
    unit(v.b1) &&
    v.a0 < v.a1 &&
    v.b0 < v.b1 &&
    integer(v.res, 1, 128) &&
    typeof v.radius === 'number' &&
    Number.isFinite(v.radius) &&
    v.radius > 0 &&
    v.radius <= 1e7
  );
}
const ruleId = (v: unknown) => typeof v === 'string' && /^[a-z0-9-]{1,32}$/.test(v);
const layerIds = ['tree', 'rock', 'wood', 'shrub', 'grass'];
const lodIds = ['high', 'medium', 'low'];
const assetId = (v: unknown) =>
  typeof v === 'string' && /^[a-z0-9-]{1,32}$/.test(v);
function propsRequest(v: unknown) {
  if (!exact(v, 'key epoch seed geography terrain collision face a0 a1 b0 b1 layers lod radius'))
    return false;
  if (!ruleId(v.terrain) || !ruleId(v.collision)) return false;
  const { layers, lod, collision: _collision, ...rest } = v;
  return (
    Array.isArray(layers) &&
    layers.length >= 1 &&
    layers.length <= layerIds.length &&
    new Set(layers).size === layers.length &&
    layers.every((l) => layerIds.includes(l)) &&
    lodIds.includes(lod as string) &&
    patchRequest({ ...rest, render: 'full', res: 1 })
  );
}
/** Group lists and packed matrices of a prop reply, checked before use. */
function propsReply(v: unknown) {
  if (
    !exact(v, 'key epoch assets lods counts matrices instances') ||
    typeof v.key !== 'string' ||
    !integer(v.epoch, 0) ||
    !integer(v.instances, 0, 65536) ||
    !Array.isArray(v.assets) ||
    !Array.isArray(v.lods) ||
    !Array.isArray(v.counts) ||
    v.assets.length > 64 ||
    v.lods.length !== v.assets.length ||
    v.counts.length !== v.assets.length ||
    new Set(v.assets).size !== v.assets.length ||
    !v.assets.every(assetId) ||
    !v.lods.every((l) => lodIds.includes(l)) ||
    !v.counts.every((c) => integer(c, 1, 65536)) ||
    v.counts.reduce((a: number, c: number) => a + c, 0) !== v.instances
  )
    return false;
  return floats(v.matrices, v.instances * 16);
}
/** An exactly sized, finite Float32Array that owns its whole buffer. */
function floats(v: unknown, length: number): v is Float32Array {
  if (
    !(v instanceof Float32Array) ||
    v.length !== length ||
    v.byteOffset !== 0 ||
    v.buffer.byteLength !== v.byteLength
  )
    return false;
  for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) return false;
  return true;
}
/** An exactly sized integer array of `type` that owns its whole buffer. */
function packed(v: unknown, type: typeof Uint16Array | typeof Uint8Array, length: number) {
  return (
    v instanceof type &&
    v.length === length &&
    v.byteOffset === 0 &&
    v.buffer.byteLength === v.byteLength
  );
}
function indices(v: unknown, vertices: number, length?: number) {
  if (
    !(v instanceof Uint16Array) ||
    (length !== undefined ? v.length !== length : v.length % 6 !== 0) ||
    v.byteOffset !== 0 ||
    v.buffer.byteLength !== v.byteLength
  )
    return false;
  for (let i = 0; i < v.length; i++) if (v[i] >= vertices) return false;
  return true;
}
/** Array sizes and values of a terrain patch reply, checked before use. */
function patchReply(v: unknown) {
  if (
    !exact(
      v,
      'key epoch res position normal color splatA splatB index water shadeNormal morph morphNormal material triangles samples',
    ) ||
    typeof v.key !== 'string' ||
    !integer(v.epoch, 0) ||
    !integer(v.res, 1, 128)
  )
    return false;
  const res = v.res,
    grid = (res + 1) ** 2,
    n = grid + 4 * res;
  // Geomorph replies carry morph and packed material data and no builder
  // normal/colour/splats; full replies the reverse (empty arrays).
  const g = v.material !== null;
  const m = v.material as Record<string, unknown>;
  const b = g ? 0 : 1,
    d = g ? 1 : 0;
  if (
    !floats(v.position, n * 3) ||
    !floats(v.normal, n * 3 * b) ||
    !floats(v.color, n * 3 * b) ||
    !floats(v.splatA, n * 4 * b) ||
    !floats(v.splatB, n * 2 * b) ||
    !indices(v.index, n, res * res * 6 + res * 24) ||
    !floats(v.shadeNormal, n * 3 * d) ||
    !floats(v.morph, n * 4 * d) ||
    !floats(v.morphNormal, n * 3 * d) ||
    (g &&
      !(
        exact(m, 'color morphColor splatA splatB morphSplatA morphSplatB') &&
        packed(m.color, Uint16Array, n * 3) &&
        packed(m.morphColor, Uint16Array, n * 3) &&
        packed(m.splatA, Uint8Array, n * 4) &&
        packed(m.splatB, Uint8Array, n * 2) &&
        packed(m.morphSplatA, Uint8Array, n * 4) &&
        packed(m.morphSplatB, Uint8Array, n * 2)
      )) ||
    v.samples !== grid ||
    !integer(v.triangles, 0)
  )
    return false;
  const w = v.water;
  if (w === null) return v.triangles === (res * res * 6 + res * 24) / 3;
  return (
    exact(w, 'position normal color info index') &&
    floats(w.position, grid * 3) &&
    floats(w.normal, grid * 3) &&
    floats(w.color, grid * 3) &&
    floats(w.info, grid * 3) &&
    indices(w.index, grid) &&
    v.triangles === (res * res * 6 + res * 24 + (w.index as Uint16Array).length) / 3
  );
}
function score(v: unknown) {
  return (
    exact(v, 'success seconds water food violations latency bytes') &&
    integer(v.violations) &&
    positive(v.latency) &&
    integer(v.bytes) &&
    ['success', 'seconds', 'water', 'food'].every((key) => {
      const nums = v[key];
      return (
        Array.isArray(nums) &&
        nums.length === 4 &&
        nums.every((x) => positive(x) && x <= (key === 'seconds' ? 12 : 1))
      );
    })
  );
}
function frame(v: unknown) {
  if (
    !exact(v, 'view round active senses replay') ||
    !integer(v.round, 0, 180) ||
    !ids(v.active) ||
    !sensory(v.senses, 4) ||
    !exact(v.replay, 'count bytes evicted terminalEvictions sampledOut') ||
    !Object.values(v.replay).every((x) => integer(x)) ||
    !exact(v.view, 'bodies patches')
  )
    return false;
  const { bodies, patches } = v.view;
  return (
    Array.isArray(bodies) &&
    bodies.length === 8 &&
    bodies.every(
      (b, i) =>
        exact(b, 'id species policy action health active x y angle') &&
        b.id === 'a' + i &&
        ['human', 'hare', 'deer'].some((s) => s === b.species) &&
        typeof b.policy === 'string' &&
        choice(b.action) &&
        positive(b.health) &&
        typeof b.active === 'boolean' &&
        [b.x, b.y, b.angle].every(Number.isFinite),
    ) &&
    Array.isArray(patches) &&
    patches.length <= 36 &&
    patches.every(
      (p) =>
        exact(p, 'x y kind stock') &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        ['plant', 'rock', 'water'].some((k) => k === p.kind) &&
        integer(p.stock, 0, 2),
    )
  );
}
function batch(v: unknown) {
  if (!numeric(v, 256 * stride) || v.length % stride) return false;
  for (let i = 0; i < v.length; i += stride) {
    const [id, epoch, tick, action, , end, limit] = v.subarray(i);
    if (
      !integer(id, 0, 15) ||
      !integer(epoch, 1) ||
      !integer(action, 0, choices.length - 1) ||
      !integer(end, 0, 1) ||
      !integer(limit, 0, 1) ||
      end + limit > 1
    )
      return false;
    const before = unpack(v.subarray(i + 7, i + 7 + width));
    const after = unpack(v.subarray(i + 7 + width, i + stride));
    if (before.tick !== tick || after.tick <= tick) return false;
  }
  return true;
}
function result(k: Kind, v: unknown) {
  switch (k) {
    case 'ping':
      return v === true;
    case 'probe':
      return numeric(v, 65536);
    case 'batch':
      return batch(v);
    case 'open':
    case 'step':
      return frame(v);
    case 'checkpoint':
    case 'snapshot':
    case 'simulate':
      return text(v);
    case 'load':
      return hash(v);
    case 'patch':
      return patchReply(v);
    case 'props':
      return propsReply(v);
    case 'infer':
      return (
        Array.isArray(v) && v.length > 0 && v.length <= 4 && v.every(choice)
      );
    case 'evaluate':
      return (
        exact(v, 'candidate incumbent passed hash against') &&
        hash(v.hash) &&
        hash(v.against) &&
        score(v.candidate) &&
        score(v.incumbent) &&
        typeof v.passed === 'boolean'
      );
    default:
      return (
        exact(v, 'stage episode steps bytes loss') &&
        ['idle', 'running', 'paused', 'stopped', 'complete'].some(
          (s) => s === v.stage,
        ) &&
        integer(v.episode, 0, 12000) &&
        integer(v.steps) &&
        integer(v.bytes) &&
        positive(v.loss)
      );
  }
}
export function validate(
  v: unknown,
  role: Role,
  request: boolean,
): asserts v is Envelope {
  if (
    !exact(v, 'protocol schema id job worker kind time type payload ms') ||
    v.protocol !== 1 ||
    v.schema !== 1 ||
    !integer(v.id, 1) ||
    !integer(v.job, 1) ||
    !integer(v.worker, 1) ||
    !integer(v.time) ||
    !positive(v.ms)
  )
    throw Error('Envelope');
  const k = v.kind as Kind;
  if (k !== 'ping' && k !== 'probe' && !roles[role].includes(k))
    throw Error('Worker role');
  if (
    !(request
      ? v.type === 'request' && accepts(k, v.payload)
      : v.type === 'error'
        ? typeof v.payload === 'string' && v.payload.length <= 240
        : v.type === 'result' && result(k, v.payload))
  )
    throw Error('Payload ' + k);
}
export function transfers(p: unknown): ArrayBuffer[] {
  if (p && typeof p === 'object' && 'matrices' in p && 'assets' in p)
    return [(p as PropsReply).matrices.buffer as ArrayBuffer];
  if (p && typeof p === 'object' && 'position' in p && 'splatA' in p) {
    const r = p as PatchReply;
    const list = [
      r.position,
      r.normal,
      r.color,
      r.splatA,
      r.splatB,
      r.index,
      r.shadeNormal,
      r.morph,
      r.morphNormal,
    ];
    if (r.material)
      for (const a of Object.values(r.material) as (Uint16Array | Uint8Array)[])
        list.push(a as unknown as Uint16Array);
    if (r.water)
      list.push(
        r.water.position,
        r.water.normal,
        r.water.color,
        r.water.info,
        r.water.index,
      );
    return list.map((a) => a.buffer as ArrayBuffer);
  }
  const v =
    p instanceof Float64Array
      ? p
      : p && typeof p === 'object' && 'senses' in p
        ? p.senses
        : null;
  return v instanceof Float64Array ? [v.buffer as ArrayBuffer] : [];
}
