import { pinned } from '../workers/protocol';
export const id = () => crypto.randomUUID();
export const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const int = (n: unknown, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) <= max;
export const size = (s: string) => new TextEncoder().encode(s).length;
export async function digest(text: string) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export function exact(o: unknown, keys: string): o is Record<string, unknown> {
  return (
    !!o &&
    typeof o === 'object' &&
    !Array.isArray(o) &&
    Object.keys(o).sort().join(' ') === keys.split(' ').sort().join(' ') &&
    keys.split(' ').every((k) => Object.hasOwn(o, k))
  );
}
export type Caps = {
  train: boolean;
  share: boolean;
  slots: 1;
  algorithm: 'tabular-q-v1';
  base: string;
};
type Payloads = {
  HELLO: 'host' | 'helper';
  CAPABILITIES: Caps;
  HEARTBEAT: number;
  PONG: number;
  REQUEST: { job: string; base: string; episodes: number };
  ACCEPT: string;
  REJECT: string;
  CANCEL: string;
  PROGRESS: { job: string; done: number };
  RESULT: { job: string; steps: number; hash: string };
  EVALUATION: { job: string; passed: boolean; success: number[] };
  CANDIDATE: { job: string; bytes: number; hash: string };
  OFFER: string;
  GET: string;
  CHECKPOINT: { job: string; bytes: number; hash: string };
  EXPERIENCE: { job: string; bytes: number; hash: string };
  CHUNK: { job: string; offset: number; data: string };
  ERROR: 'busy' | 'failed';
  DISCONNECT: null;
};
export type Kind = keyof Payloads;
export type Packet = { [K in Kind]: { kind: K; payload: Payloads[K] } }[Kind];
function valid(k: unknown, v: unknown) {
  switch (k) {
    case 'HELLO':
      return v === 'host' || v === 'helper';
    case 'CAPABILITIES':
      return (
        exact(v, 'train share slots algorithm base') &&
        typeof v.train === 'boolean' &&
        typeof v.share === 'boolean' &&
        v.slots === 1 &&
        v.algorithm === 'tabular-q-v1' &&
        v.base === pinned
      );
    case 'PONG':
    case 'HEARTBEAT':
      return int(v);
    case 'REQUEST':
      return (
        exact(v, 'job base episodes') &&
        uuid(v.job) &&
        v.base === pinned &&
        [32, 256].some((n) => n === v.episodes)
      );
    case 'CANCEL':
    case 'ACCEPT':
    case 'REJECT':
      return uuid(v);
    case 'PROGRESS':
      return exact(v, 'job done') && uuid(v.job) && int(v.done, 256);
    case 'RESULT':
      return (
        exact(v, 'job steps hash') &&
        uuid(v.job) &&
        int(v.steps, 256 * 48) &&
        hash(v.hash)
      );
    case 'EVALUATION':
      return (
        exact(v, 'job passed success') &&
        uuid(v.job) &&
        typeof v.passed === 'boolean' &&
        Array.isArray(v.success) &&
        v.success.length === 4 &&
        v.success.every((n) => typeof n === 'number' && n >= 0 && n <= 1)
      );
    case 'OFFER':
    case 'GET':
      return v === pinned;
    case 'CANDIDATE':
    case 'CHECKPOINT':
    case 'EXPERIENCE':
      return (
        exact(v, 'job bytes hash') &&
        uuid(v.job) &&
        int(v.bytes, 100000) &&
        Number(v.bytes) > 0 &&
        hash(v.hash)
      );
    case 'CHUNK':
      return (
        exact(v, 'job offset data') &&
        uuid(v.job) &&
        int(v.offset, 100000) &&
        typeof v.data === 'string' &&
        v.data.length > 0 &&
        v.data.length <= 4096 &&
        /^[ -~]+$/.test(v.data)
      );
    case 'ERROR':
      return v === 'failed' || v === 'busy';
    case 'DISCONNECT':
      return v === null;
    default:
      return false;
  }
}
export class Wire {
  private tx = 0;
  private rx = 0;
  private sender = '';
  private window = 0;
  private messages = 0;
  constructor(
    readonly session: string,
    readonly self: string,
    readonly limit = 12000,
  ) {}
  encode<K extends Kind>(kind: K, payload: Payloads[K]) {
    if (!valid(kind, payload)) throw Error('Outgoing schema');
    const s = JSON.stringify({
      protocol: 1,
      schema: 1,
      session: this.session,
      sender: this.self,
      seq: this.tx + 1,
      time: Date.now(),
      kind,
      length: size(JSON.stringify(payload)),
      payload,
    });
    if (size(s) > this.limit) throw Error('Message size');
    this.tx++;
    return s;
  }
  read(s: unknown, now = Date.now()): Packet {
    if (now - this.window >= 1000) {
      this.window = now;
      this.messages = 0;
    }
    if (
      ++this.messages > 96 ||
      typeof s !== 'string' ||
      s.length > this.limit ||
      size(s) > this.limit
    )
      throw Error('Rate or size');
    const p = JSON.parse(s);
    if (
      !exact(
        p,
        'protocol schema session sender seq time kind length payload',
      ) ||
      p.protocol !== 1 ||
      p.schema !== 1 ||
      p.session !== this.session ||
      !uuid(p.sender) ||
      p.sender === this.self ||
      p.seq !== this.rx + 1 ||
      !int(p.time) ||
      p.length !== size(JSON.stringify(p.payload)) ||
      !valid(p.kind, p.payload)
    )
      throw Error('Invalid or duplicate packet');
    if (
      this.sender
        ? this.sender !== p.sender || p.kind === 'HELLO'
        : p.kind !== 'HELLO'
    )
      throw Error('Identity');
    this.sender = p.sender;
    this.rx++;
    return { kind: p.kind, payload: p.payload } as Packet;
  }
  get remote() {
    return this.sender;
  }
}
export class Transfer {
  data = '';
  constructor(
    readonly header: Extract<
      Packet,
      { kind: 'CANDIDATE' | 'CHECKPOINT' | 'EXPERIENCE' }
    >,
    readonly start = Date.now(),
  ) {}
  async add(chunk: Payloads['CHUNK'], now = Date.now()) {
    const { job, bytes, hash } = this.header.payload;
    if (
      now - this.start > 15000 ||
      chunk.job !== job ||
      chunk.offset !== this.data.length ||
      this.data.length + chunk.data.length > bytes
    )
      throw Error('Chunk order or deadline');
    this.data += chunk.data;
    if (this.data.length < bytes) return;
    if ((await digest(this.data)) !== hash) throw Error('Transfer integrity');
    return this.data;
  }
}
