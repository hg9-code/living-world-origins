// One authenticated WebRTC DataChannel link between two peers of a world.
//
// - Ordered, reliable channel `origins-p2p-1` over DTLS; complete ICE
//   gathering before the description is exchanged (no trickle), so any
//   signaling path (relay mailbox or manual copy/paste) works.
// - Mutual authentication: each side sends HELLO (peer id, public key,
//   nonce) and then PROVE, a signature over both nonces and both DTLS
//   certificate fingerprints. Until both are verified, only HELLO and PROVE
//   are accepted. A relay that substitutes descriptions cannot produce a
//   valid PROVE for the real peer.
// - Every message goes through the Codec (exact schemas, size and rate
//   limits, strictly increasing sequence numbers: replays are refused).
// - Large states (snapshots, frames) are chunked with a SHA-256 check.
import { digest, id as uuidv4 } from '../peer/fields';
import { iceFailure } from '../peer/ice';
import { CHUNK, Codec, Inbound, PROTOCOL, type Body, type Envelope, type Kind, type Purpose, type Want } from './protocol';
import { fingerprints, idOf, nonce, signText, transcript, verifyText, type Identity } from './identity';
import type { Head } from './consensus';

export type LinkEvents = {
  authenticated(l: PeerLink): void;
  message(l: PeerLink, e: Envelope): void;
  state(l: PeerLink, h: Body<'STATE'>, data: string): void;
  closed(l: PeerLink, reason: string): void;
};
export function description(text: string, type: 'offer' | 'answer'): RTCSessionDescriptionInit {
  if (text.length > 32000) throw Error('Signaling size');
  const o = JSON.parse(text);
  if (!o || o.v !== 1 || o.type !== type || typeof o.sdp !== 'string' || !o.sdp.startsWith('v=0') || !o.sdp.includes('m=application') || /m=(audio|video)/.test(o.sdp))
    throw Error('Invalid ' + type);
  if (!/^a=candidate:/m.test(o.sdp)) throw Error('No ICE candidates in ' + type);
  return { type, sdp: o.sdp };
}

export class PeerLink {
  readonly pc: RTCPeerConnection;
  private channel?: RTCDataChannel;
  readonly codec: Codec;
  remote: string | null = null;
  remoteKey: string | null = null;
  remoteWant: Want | null = null;
  state: 'signaling' | 'open' | 'authenticated' | 'closed' = 'signaling';
  private myNonce = nonce();
  private theirNonce: string | null = null;
  private proved = false;
  private inbound = new Map<string, Inbound>();
  private queue: string[] = [];
  readonly born = performance.now();
  connectMs = 0;
  authMs = 0;
  bytesIn = 0;
  bytesOut = 0;
  msgsIn = 0;
  msgsOut = 0;
  rtt = 0;
  route = 'pending';
  closeReason = '';
  lastSeen = performance.now();
  private beat: ReturnType<typeof setInterval>;
  private turn: boolean;
  constructor(
    readonly world: string,
    readonly me: Identity,
    readonly offerer: boolean,
    readonly want: Want,
    readonly expected: string | null,
    config: RTCConfiguration,
    private ev: LinkEvents,
  ) {
    this.pc = new RTCPeerConnection(config);
    this.turn = !!config.iceServers?.some((s) => [s.urls].flat().some((u) => /^turns?:/i.test(u)));
    this.codec = new Codec(world, me.id);
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === 'connected') void this.inspectRoute();
      if (s === 'failed') this.close(iceFailure(this.pc.localDescription?.sdp, this.pc.remoteDescription?.sdp, this.turn));
      if (s === 'closed') this.close('connection closed');
    };
    if (offerer) this.attach(this.pc.createDataChannel(PROTOCOL, { ordered: true }));
    else this.pc.ondatachannel = (e) => this.attach(e.channel);
    this.beat = setInterval(() => {
      if (this.state === 'authenticated') this.send('PING', { t: Date.now() });
      if (this.state !== 'closed' && performance.now() - this.lastSeen > (this.state === 'signaling' ? 30000 : 8000)) this.close('peer timeout');
    }, 1000);
  }
  private async inspectRoute() {
    try {
      const stats = await this.pc.getStats();
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated)
          this.route = [r.localCandidateId, r.remoteCandidateId].some((k) => stats.get(k)?.candidateType === 'relay') ? 'relay (TURN)' : stats.get(r.localCandidateId)?.candidateType === 'host' ? 'direct (host)' : 'direct (reflexive)';
      });
    } catch {
      this.route = 'unknown';
    }
  }
  private async gather() {
    const t0 = performance.now();
    while (this.pc.iceGatheringState !== 'complete') {
      if (this.state === 'closed' || performance.now() - t0 > 10000) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    const sdp = this.pc.localDescription?.sdp ?? '';
    if (!sdp.includes('a=candidate:')) throw Error('No ICE candidates gathered (browser network policy, or STUN/TURN unreachable)');
    return JSON.stringify({ v: 1, type: this.pc.localDescription!.type, sdp });
  }
  async offer() {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    return this.gather();
  }
  async answer(offerText: string) {
    await this.pc.setRemoteDescription(description(offerText, 'offer'));
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    return this.gather();
  }
  async accept(answerText: string) {
    await this.pc.setRemoteDescription(description(answerText, 'answer'));
  }
  private attach(c: RTCDataChannel) {
    if (this.channel || c.label !== PROTOCOL || !c.ordered || c.maxRetransmits != null || c.maxPacketLifeTime != null) return this.close('invalid channel');
    this.channel = c;
    c.bufferedAmountLowThreshold = 64 * 1024;
    c.onbufferedamountlow = () => this.flush();
    c.onclose = () => this.close('channel closed');
    c.onerror = () => this.close('channel error');
    c.onopen = () => {
      this.state = 'open';
      this.connectMs = performance.now() - this.born;
      this.lastSeen = performance.now();
      this.send('HELLO', { peer: this.me.id, key: this.me.spki, nonce: this.myNonce, want: this.want, app: PROTOCOL });
    };
    c.onmessage = (e) => void this.read(e.data);
  }
  private chain = Promise.resolve();
  private read(raw: unknown) {
    this.chain = this.chain.then(() => this.handle(raw)).catch((e) => this.close('rejected input: ' + String((e as Error)?.message ?? e).slice(0, 80)));
  }
  private async handle(raw: unknown) {
    if (this.state === 'closed') return;
    this.bytesIn += typeof raw === 'string' ? raw.length : 0;
    this.msgsIn++;
    this.lastSeen = performance.now();
    const e = this.codec.decode(raw, this.remote);
    if (e.kind === 'HELLO') {
      if (this.remote) throw Error('second HELLO');
      if ((await idOf(e.body.key)) !== e.body.peer || e.from !== e.body.peer) throw Error('identity does not match key');
      if (this.expected && e.body.peer !== this.expected) throw Error('unexpected peer');
      this.remote = e.body.peer;
      this.remoteKey = e.body.key;
      this.remoteWant = e.body.want;
      this.theirNonce = e.body.nonce;
      const mine = fingerprints(this.pc.localDescription?.sdp),
        theirs = fingerprints(this.pc.remoteDescription?.sdp);
      if (!mine.length || !theirs.length) throw Error('no DTLS fingerprint');
      this.send('PROVE', { sig: await signText(this.me, transcript(this.world, this.me.id, this.remote, this.myNonce, this.theirNonce, mine, theirs)) });
      return;
    }
    if (e.kind === 'PROVE') {
      if (!this.remote || !this.remoteKey || !this.theirNonce || this.proved) throw Error('PROVE out of order');
      const mine = fingerprints(this.pc.localDescription?.sdp),
        theirs = fingerprints(this.pc.remoteDescription?.sdp);
      const ok = await verifyText(this.remoteKey, e.body.sig, transcript(this.world, this.remote, this.me.id, this.theirNonce, this.myNonce, theirs, mine));
      if (!ok) throw Error('authentication failed');
      this.proved = true;
      this.state = 'authenticated';
      this.authMs = performance.now() - this.born;
      this.ev.authenticated(this);
      return;
    }
    if (this.state !== 'authenticated') throw Error('unauthenticated ' + e.kind);
    if (e.kind === 'PING') return void this.send('PONG', e.body);
    if (e.kind === 'PONG') {
      this.rtt = Date.now() - e.body.t;
      return;
    }
    if (e.kind === 'BYE') return this.close('peer left: ' + e.body.reason);
    if (e.kind === 'STATE') {
      if (this.inbound.size >= 4) throw Error('too many transfers');
      this.inbound.set(e.body.id, new Inbound(e.body, this.remote!));
      return;
    }
    if (e.kind === 'CHUNK') {
      const t = this.inbound.get(e.body.id);
      if (!t) throw Error('chunk without transfer');
      if (!t.add(e.body)) return;
      this.inbound.delete(e.body.id);
      if ((await digest(t.data)) !== t.header.hash) throw Error('transfer integrity');
      this.ev.state(this, t.header, t.data);
      return;
    }
    this.ev.message(this, e);
  }
  send<K extends Kind>(kind: K, body: Body<K>) {
    if (this.state === 'closed' || this.state === 'signaling') return false;
    if (this.state !== 'authenticated' && kind !== 'HELLO' && kind !== 'PROVE') return false;
    if (this.queue.length > 512) {
      this.close('send queue overflow');
      return false;
    }
    this.queue.push(this.codec.encode(kind, body));
    this.flush();
    return true;
  }
  private flush() {
    const c = this.channel;
    try {
      while (c && c.readyState === 'open' && c.bufferedAmount < 256 * 1024 && this.queue.length) {
        const s = this.queue.shift()!;
        c.send(s);
        this.bytesOut += s.length;
        this.msgsOut++;
      }
    } catch {
      this.close('channel send failure');
    }
  }
  /** Send a full state (snapshot or frame) in chunks; the receiver verifies the hash. */
  async sendState(purpose: Purpose, head: Head, term: number, data: string) {
    const id = uuidv4();
    const hash = await digest(data);
    if (!this.send('STATE', { id, purpose, head, term, bytes: data.length, hash })) return false;
    for (let o = 0; o < data.length; o += CHUNK) if (!this.send('CHUNK', { id, offset: o, data: data.slice(o, o + CHUNK) })) return false;
    return true;
  }
  close(reason = 'closed') {
    if (this.state === 'closed') return;
    if (this.state === 'authenticated') {
      try {
        this.channel?.send(this.codec.encode('BYE', { reason: reason.replace(/[^\x20-\x7e]/g, '').slice(0, 100) }));
      } catch {
        /* best effort */
      }
    }
    this.state = 'closed';
    this.closeReason = reason;
    clearInterval(this.beat);
    this.queue = [];
    try {
      this.channel?.close();
      this.pc.close();
    } catch {
      /* already closed */
    }
    this.ev.closed(this, reason);
  }
}
