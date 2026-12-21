// Signaling for a P2P world, separate from world authority.
//
// Strategy "relay": a rendezvous mailbox (`npm run signal`, scripts/relay.mjs
// route /mesh). Peers announce themselves in a room and exchange offers and
// answers. The room id is a hash of the invite secret and every message body
// is AES-GCM encrypted with a key derived from that secret, so the relay
// sees neither the world nor the session descriptions (which hold network
// addresses). The relay runs no simulation, holds no state beyond two
// minutes of mailbox messages, and is only needed to join or reconnect:
// open links keep working without it.
// Strategy "manual": copy the offer and answer between two browsers.
import { requireWebCrypto } from '../webcrypto';
import { peerId } from './protocol';

export type Invite = { world: string; secret: string };
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

export function newSecret() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return b64url(b);
}
export const inviteCode = (i: Invite) => `origins-p2p:1:${i.world}:${i.secret}`;
export function parseInvite(code: string): Invite {
  const m = /^origins-p2p:1:([a-f0-9-]{36}):([A-Za-z0-9_-]{22})$/.exec(code.trim());
  if (!m) throw Error('Not an Origins P2P invite code');
  return { world: m[1], secret: m[2] };
}
/** Relay endpoint: HTTPS, or plain HTTP on loopback only. */
export function relayUrl(raw: string) {
  const u = new URL(raw);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)))) throw Error('Signaling relay must be HTTPS (or http://localhost)');
  if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) throw Error('Relay URL must be an origin');
  return u.origin;
}

export type SignalMessage = { id: number; from: string; kind: 'offer' | 'answer'; text: string; to: string };
export class RelaySignal {
  private room = '';
  private key?: CryptoKey;
  private since = 0;
  requests = 0;
  failures = 0;
  lastError = '';
  constructor(
    readonly base: string,
    readonly invite: Invite,
    readonly me: string,
  ) {}
  async init() {
    const subtle = requireWebCrypto();
    const raw = unb64url(this.invite.secret);
    this.room = hex(await subtle.digest('SHA-256', new TextEncoder().encode('origins-p2p-room|' + this.invite.world + '|' + this.invite.secret))).slice(0, 40);
    const k = await subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
    this.key = await subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode(this.invite.world), info: new TextEncoder().encode('origins-p2p-signal') },
      k,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
    return this;
  }
  private async post(body: Record<string, unknown>) {
    this.requests++;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const r = await fetch(this.base + '/mesh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: this.room, ...body }), signal: ctl.signal, credentials: 'omit', redirect: 'error', cache: 'no-store' });
      if (!r.ok) throw Error('relay HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      this.failures++;
      this.lastError = String((e as Error)?.message ?? e);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  private async seal(text: string) {
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const ct = await requireWebCrypto().encrypt({ name: 'AES-GCM', iv }, this.key!, new TextEncoder().encode(text));
    return b64url(iv) + '.' + b64url(new Uint8Array(ct));
  }
  private async open(s: string) {
    const [iv, ct] = s.split('.');
    const pt = await requireWebCrypto().decrypt({ name: 'AES-GCM', iv: unb64url(iv) }, this.key!, unb64url(ct));
    return new TextDecoder().decode(pt);
  }
  /** Announce this peer; returns the other peers seen in the room recently. */
  async announce(): Promise<string[]> {
    const r = await this.post({ op: 'announce', from: this.me });
    return (Array.isArray(r.peers) ? r.peers : []).filter((p: unknown) => peerId(p) && p !== this.me);
  }
  async send(to: string, kind: 'offer' | 'answer', text: string) {
    await this.post({ op: 'post', from: this.me, to, kind, body: await this.seal(text) });
  }
  async poll(): Promise<SignalMessage[]> {
    const r = await this.post({ op: 'poll', me: this.me, since: this.since });
    const out: SignalMessage[] = [];
    for (const m of Array.isArray(r.messages) ? r.messages : []) {
      this.since = Math.max(this.since, Number(m.id) || 0);
      if (!peerId(m.from) || m.to !== this.me || !['offer', 'answer'].includes(m.kind)) continue;
      try {
        out.push({ id: m.id, from: m.from, to: m.to, kind: m.kind, text: await this.open(m.body) });
      } catch {
        // Not sealed with this invite's key: ignore.
      }
    }
    return out;
  }
  async leave() {
    await this.post({ op: 'leave', from: this.me }).catch(() => undefined);
  }
}
