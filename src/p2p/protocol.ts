// Phase 12A.3-H1-P2P wire protocol: one JSON envelope per DataChannel
// message, exact schemas, bounded sizes, per-link sequence numbers.
// Nothing from a peer is trusted before HELLO + PROVE authenticated its key;
// authority messages (RAFT, installs) are accepted only from authenticated
// roster members (checked by the node, not here).
import { exact, uuid } from '../peer/fields';
import type { Accepted, Head, Msg } from './consensus';

export const PROTOCOL = 'origins-p2p-1';
export const MAX_MESSAGE = 24000;
export const CHUNK = 15000;
/** Largest state transfer (sealed snapshot ≤ 64000 chars, frames a little more). */
export const MAX_TRANSFER = 160000;
export const roles = ['PRIMARY_HOST', 'STANDBY_REPLICA', 'OBSERVER', 'TRAINING_WORKER'] as const;
export type PeerRole = (typeof roles)[number];
export const wants = ['voter', 'observer', 'trainer'] as const;
export type Want = (typeof wants)[number];

export const peerId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
export const hex64 = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const nat = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max;
const b64 = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max && /^[A-Za-z0-9+/=_-]+$/.test(v);
const bool = (v: unknown): v is boolean => typeof v === 'boolean';
const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max && /^[\x20-\x7e]*$/.test(v);

export function validHead(h: unknown): h is Head {
  return (
    exact(h, 'seq tick hash roster') &&
    nat(h.seq) &&
    nat(h.tick) &&
    hex64(h.hash) &&
    Array.isArray(h.roster) &&
    h.roster.length >= 1 &&
    h.roster.length <= 7 &&
    h.roster.every(peerId) &&
    new Set(h.roster).size === h.roster.length
  );
}
const validAccepted = (a: unknown): a is Accepted => exact(a, 'head term') && validHead(a.head) && nat(a.term);
export function validMsg(m: unknown): m is Msg {
  if (!m || typeof m !== 'object' || typeof (m as { t?: unknown }).t !== 'string') return false;
  const v = m as Record<string, unknown>;
  switch (v.t) {
    case 'PRE_VOTE_REQ':
      return exact(v, 't term last') && nat(v.term) && validAccepted(v.last);
    case 'PRE_VOTE':
    case 'VOTE':
      return exact(v, 't term granted') && nat(v.term) && bool(v.granted);
    case 'VOTE_REQ':
      return exact(v, 't term last transfer') && nat(v.term) && validAccepted(v.last) && bool(v.transfer);
    case 'APPEND':
      return (
        exact(v, 't term commit base next kind paused') &&
        nat(v.term) &&
        validHead(v.commit) &&
        validHead(v.base) &&
        (v.next === null ? v.kind === null : validHead(v.next) && (v.kind === 'tick' || v.kind === 'roster' || v.kind === 'authority')) &&
        bool(v.paused)
      );
    case 'ACK':
      return exact(v, 't term head ok need') && nat(v.term) && validHead(v.head) && bool(v.ok) && ['none', 'base', 'replay'].includes(v.need as string);
    case 'TIMEOUT_NOW':
      return exact(v, 't term') && nat(v.term);
    default:
      return false;
  }
}

/** Status a peer publishes about itself (diagnostics only, never authority). */
export type Status = {
  role: PeerRole;
  term: number;
  tick: number;
  seq: number;
  leader: string | null;
  health: string;
  paused: boolean;
  storage: string;
  tps: number;
  fps: number;
  links: number;
};
export function validStatus(s: unknown): s is Status {
  return (
    exact(s, 'role term tick seq leader health paused storage tps fps links') &&
    roles.includes(s.role as PeerRole) &&
    nat(s.term) &&
    nat(s.tick) &&
    nat(s.seq) &&
    (s.leader === null || peerId(s.leader)) &&
    text(s.health, 80) &&
    bool(s.paused) &&
    text(s.storage, 80) &&
    typeof s.tps === 'number' &&
    Number.isFinite(s.tps) &&
    s.tps >= 0 &&
    s.tps < 1000 &&
    typeof s.fps === 'number' &&
    Number.isFinite(s.fps) &&
    s.fps >= 0 &&
    s.fps < 1000 &&
    nat(s.links, 64)
  );
}
export const purposes = ['install', 'frame', 'join'] as const;
export type Purpose = (typeof purposes)[number];

type Bodies = {
  HELLO: { peer: string; key: string; nonce: string; want: Want; app: string };
  PROVE: { sig: string };
  RAFT: Msg;
  STATE: { id: string; purpose: Purpose; head: Head; term: number; bytes: number; hash: string };
  CHUNK: { id: string; offset: number; data: string };
  STATUS: Status;
  ADMIT: { want: 'voter' };
  PAUSE: { paused: boolean };
  TRAIN: { job: string; kind: 'request' | 'result' | 'reject'; detail: string };
  PING: { t: number };
  PONG: { t: number };
  BYE: { reason: string };
};
export type Kind = keyof Bodies;
export type Envelope = { [K in Kind]: { v: 1; world: string; from: string; seq: number; kind: K; body: Bodies[K] } }[Kind];
export type Body<K extends Kind> = Bodies[K];

function validBody(kind: unknown, b: unknown): boolean {
  switch (kind) {
    case 'HELLO':
      return exact(b, 'peer key nonce want app') && peerId(b.peer) && b64(b.key, 400) && hex64(b.nonce) && wants.includes(b.want as Want) && text(b.app, 40);
    case 'PROVE':
      return exact(b, 'sig') && b64(b.sig, 200);
    case 'RAFT':
      return validMsg(b);
    case 'STATE':
      return (
        exact(b, 'id purpose head term bytes hash') &&
        uuid(b.id) &&
        purposes.includes(b.purpose as Purpose) &&
        validHead(b.head) &&
        nat(b.term) &&
        nat(b.bytes, MAX_TRANSFER) &&
        (b.bytes as number) > 0 &&
        hex64(b.hash)
      );
    case 'CHUNK':
      return exact(b, 'id offset data') && uuid(b.id) && nat(b.offset, MAX_TRANSFER) && typeof b.data === 'string' && b.data.length > 0 && b.data.length <= CHUNK;
    case 'STATUS':
      return validStatus(b);
    case 'ADMIT':
      return exact(b, 'want') && b.want === 'voter';
    case 'PAUSE':
      return exact(b, 'paused') && bool(b.paused);
    case 'TRAIN':
      return exact(b, 'job kind detail') && uuid(b.job) && ['request', 'result', 'reject'].includes(b.kind as string) && typeof b.detail === 'string' && b.detail.length <= 12000;
    case 'PING':
    case 'PONG':
      return exact(b, 't') && nat(b.t);
    case 'BYE':
      return exact(b, 'reason') && text(b.reason, 120);
    default:
      return false;
  }
}

/**
 * Per-link codec: outgoing sequence numbers, incoming strict order (replay
 * and duplicate protection), size and rate limits, exact schemas.
 */
export class Codec {
  private tx = 0;
  private rx = 0;
  private window = 0;
  private count = 0;
  constructor(
    readonly world: string,
    readonly self: string,
    readonly rate = 400,
  ) {}
  encode<K extends Kind>(kind: K, body: Bodies[K]) {
    if (!validBody(kind, body)) throw Error('Outgoing schema: ' + kind);
    const s = JSON.stringify({ v: 1, world: this.world, from: this.self, seq: ++this.tx, kind, body });
    if (s.length > MAX_MESSAGE) throw Error('Message size');
    return s;
  }
  decode(raw: unknown, remote: string | null, now = Date.now()): Envelope {
    if (now - this.window >= 1000) {
      this.window = now;
      this.count = 0;
    }
    if (++this.count > this.rate) throw Error('Rate limit');
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) throw Error('Size limit');
    const e = JSON.parse(raw);
    if (
      !exact(e, 'v world from seq kind body') ||
      e.v !== 1 ||
      e.world !== this.world ||
      !peerId(e.from) ||
      e.from === this.self ||
      (remote !== null && e.from !== remote) ||
      e.seq !== this.rx + 1 ||
      !validBody(e.kind, e.body)
    )
      throw Error('Invalid, foreign or replayed message');
    this.rx++;
    return e as Envelope;
  }
}

/** Reassembly of one chunked state transfer with an integrity hash. */
export class Inbound {
  data = '';
  constructor(
    readonly header: Body<'STATE'>,
    readonly from: string,
    readonly started = Date.now(),
  ) {}
  add(c: Body<'CHUNK'>, now = Date.now()) {
    if (c.id !== this.header.id || c.offset !== this.data.length || this.data.length + c.data.length > this.header.bytes || now - this.started > 20000)
      throw Error('Chunk order, size or deadline');
    this.data += c.data;
    return this.data.length === this.header.bytes;
  }
}
