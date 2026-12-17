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
};
export type Kind = keyof Jobs;
export type Role = 'simulation' | 'inference' | 'training';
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
    case 'simulate':
      return (
        exact(v, 'seed rounds') &&
        integer(v.seed, 0, 0xffffffff) &&
        integer(v.rounds, 1, 200)
      );
  }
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
  const v =
    p instanceof Float64Array
      ? p
      : p && typeof p === 'object' && 'senses' in p
        ? p.senses
        : null;
  return v instanceof Float64Array ? [v.buffer as ArrayBuffer] : [];
}
