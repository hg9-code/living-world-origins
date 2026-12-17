import { iceFailure } from './ice';
import { id, Wire, uuid, exact, size, type Packet } from './wire';
export function signal(text: string, type: 'offer' | 'answer') {
  if (text.length > 32000) throw Error('Signaling size');
  if (!text.trim())
    throw Error('Paste the other browser’s ' + type + ' first.');
  let o: unknown;
  try {
    o = JSON.parse(text.trim());
  } catch {
    throw Error(
      'Copy the entire ' +
        type +
        ' JSON from the other browser, including both braces.',
    );
  }
  if (
    exact(o, 'version session type sdp') &&
    o.type === (type === 'answer' ? 'offer' : 'answer')
  )
    throw Error(
      type === 'answer'
        ? 'Expected an answer. Send the offer to B and paste B’s answer here.'
        : 'Expected an offer from A. Return the answer to A instead.',
    );
  if (
    !exact(o, 'version session type sdp') ||
    o.version !== 1 ||
    !uuid(o.session) ||
    o.type !== type ||
    typeof o.sdp !== 'string' ||
    !o.sdp.startsWith('v=0') ||
    !o.sdp.includes('m=application') ||
    /m=(audio|video)/.test(o.sdp)
  )
    throw Error(
      'Incompatible ' +
        type +
        '. Use the same Peer Lab version and copy again.',
    );
  return { session: o.session, description: { type, sdp: o.sdp } };
}
const pairingWindowMs = 10 * 60_000;
export class PeerNetwork {
  readonly pc: RTCPeerConnection;
  private readonly turn: boolean;
  readonly wire: Wire;
  private channel?: RTCDataChannel;
  private queue: string[] = [];
  private incoming = 0;
  private chain = Promise.resolve();
  private timer: number;
  private born = Date.now();
  private pairingDeadline = this.born + pairingWindowMs;
  get remainingSeconds() {
    return Math.max(0, Math.ceil((this.pairingDeadline - Date.now()) / 1000));
  }
  private expireInvitation() {
    if (this.state !== 'signaling' || this.remainingSeconds > 0) return false;
    this.close(
      'Pairing expired. Disconnect both browsers and create a fresh offer on A.',
    );
    return true;
  }
  private beat = 0;
  last = this.born;
  state = 'signaling';
  sent = 0;
  received = 0;
  messages = 0;
  rtt = 0;
  connectMs = 0;
  route = 'ICE pending';
  private async inspectRoute() {
    const stats = await this.pc.getStats();
    stats.forEach((row) => {
      if (
        row.type === 'candidate-pair' &&
        row.state === 'succeeded' &&
        row.nominated
      ) {
        this.route = [row.localCandidateId, row.remoteCandidateId].some(
          (key) => stats.get(key)?.candidateType === 'relay',
        )
          ? 'relay'
          : 'direct';
      }
    });
  }
  constructor(
    readonly host: boolean,
    session: string,
    private handle: (p: Packet) => Promise<void>,
    private ended: (reason: string) => void,
    config: RTCConfiguration = { iceServers: [] },
    limit = 12000,
  ) {
    this.pc = new RTCPeerConnection(config);
    this.turn =
      config.iceServers?.some((server) =>
        [server.urls].flat().some((url) => /^turns?:/i.test(url)),
      ) ?? false;
    let serverCode: number | undefined;
    this.pc.onicecandidateerror = (e) => {
      serverCode = e.errorCode;
    };
    const failed = () => {
      const reason = iceFailure(
        this.pc.localDescription?.sdp,
        this.pc.remoteDescription?.sdp,
        this.turn,
        serverCode,
      );
      this.route = reason;
      this.close(reason);
    };
    this.pc.oniceconnectionstatechange = () => {
      if (this.pc.iceConnectionState === 'failed') failed();
    };
    this.wire = new Wire(session, id(), limit);
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === 'connected')
        void this.inspectRoute().catch(() => (this.route = 'unknown'));
      if (this.pc.connectionState === 'failed') {
        if (this.pc.iceConnectionState === 'failed') failed();
        else
          this.close(
            'WebRTC failed. Disconnect both browsers and repeat pairing with a new offer.',
          );
      } else if (this.pc.connectionState === 'closed')
        this.close('Connection closed');
    };
    if (host)
      this.attach(this.pc.createDataChannel('origins-v1', { ordered: true }));
    else this.pc.ondatachannel = (e) => this.attach(e.channel);
    this.timer = window.setInterval(() => {
      if (this.expireInvitation()) return;
      if (this.state === 'open' && Date.now() - this.last > 15000)
        return this.close('Peer timeout');
      if (
        this.state === 'open' &&
        this.wire.remote &&
        Date.now() - this.beat >= 2000
      ) {
        this.beat = Date.now();
        this.send('HEARTBEAT', this.beat);
      }
    }, 500);
  }
  async describe() {
    await this.pc.setLocalDescription(
      this.host ? await this.pc.createOffer() : await this.pc.createAnswer(),
    );
    const start = Date.now();
    while (this.pc.iceGatheringState !== 'complete') {
      if (this.state === 'closed' || Date.now() - start > 12000)
        throw Error('ICE timeout');
      await new Promise((r) => setTimeout(r, 50));
    }
    if (!this.pc.localDescription?.sdp.includes('a=candidate:'))
      throw Error(
        this.turn
          ? 'No ICE candidates. Check TURN availability, credentials and browser network permissions.'
          : 'No ICE candidates. Check browser network policy.',
      );
    this.pairingDeadline = Date.now() + pairingWindowMs;
    return JSON.stringify({
      version: 1,
      session: this.wire.session,
      type: this.pc.localDescription!.type,
      sdp: this.pc.localDescription!.sdp,
    });
  }
  async accept(text: string) {
    if (this.state === 'signaling' && this.expireInvitation())
      throw Error('Invitation expired. Create a fresh offer.');
    const s = signal(text, this.host ? 'answer' : 'offer');
    if (s.session !== this.wire.session)
      throw Error('Wrong session. Answer the newest offer from this browser.');
    if (!/^a=candidate:/m.test(s.description.sdp))
      throw Error('Missing ICE candidates. Generate a fresh invitation.');
    try {
      await this.pc.setRemoteDescription(s.description);
      // A timely paste should leave enough time for ICE and DTLS.
      if (this.host) this.pairingDeadline = Date.now() + 60_000;
    } catch {
      throw Error(
        'Browser rejected the ' +
          s.description.type +
          '. Copy it again or restart pairing.',
      );
    }
  }
  private attach(c: RTCDataChannel) {
    if (
      this.channel ||
      c.label !== 'origins-v1' ||
      !c.ordered ||
      c.maxRetransmits != null ||
      c.maxPacketLifeTime != null
    )
      return this.close('Invalid channel');
    this.channel = c;
    c.onclose = c.onerror = () => this.close('Channel lost');
    c.bufferedAmountLowThreshold = 16384;
    c.onbufferedamountlow = () => this.flush();
    c.onopen = () => {
      if (this.state === 'closed' || this.expireInvitation()) return;
      this.state = 'open';
      this.last = Date.now();
      this.connectMs = this.last - this.born;
      // Let the initiator speak first. The remote channel can open before
      // the initiator is ready to receive its first ordered message.
      if (this.host) this.send('HELLO', 'host');
    };
    c.onmessage = (e) => {
      if (this.state === 'closed') return;
      try {
        if (++this.incoming > 64) throw Error();
        const p = this.wire.read(e.data);
        if (p.kind === 'HELLO' && !this.host) this.send('HELLO', 'helper');
        this.last = Date.now();
        this.received += size(e.data);
        this.messages++;
        if (p.kind === 'HEARTBEAT') {
          this.send('PONG', p.payload);
          this.incoming--;
          return;
        }
        if (p.kind === 'PONG') {
          if (p.payload === this.beat) this.rtt = this.last - this.beat;
          this.incoming--;
          return;
        }
        if (p.kind === 'DISCONNECT') return this.close('Peer left');
        this.chain = this.chain
          .then(async () => {
            if (this.state === 'open') await this.handle(p);
            this.incoming--;
          })
          .catch(() => this.close('Rejected peer input'));
      } catch (error) {
        this.close(
          error instanceof Error &&
            [
              'Invalid or duplicate packet',
              'Identity',
              'Rate or size',
            ].includes(error.message)
            ? error.message
            : 'Invalid message or overload',
        );
      }
    };
  }
  send: Wire['encode'] = (kind, payload) => {
    if (this.state !== 'open' || this.queue.length >= 48) {
      this.close('Send unavailable');
      return '';
    }
    try {
      const s = this.wire.encode(kind, payload);
      this.queue.push(s);
      this.flush();
      return s;
    } catch {
      this.close('Send failure');
      return '';
    }
  };
  private flush() {
    const c = this.channel;
    try {
      while (
        c &&
        c.readyState === 'open' &&
        c.bufferedAmount < 32768 &&
        this.queue.length
      ) {
        const s = this.queue.shift()!;
        c.send(s);
        this.sent += size(s);
        this.messages++;
      }
    } catch {
      this.close('Channel failure');
    }
  }
  close(reason = 'Disconnected') {
    if (this.state === 'closed') return;
    this.state = 'closed';
    clearInterval(this.timer);
    this.queue = [];
    this.channel?.close();
    this.pc.close();
    this.ended(reason);
  }
}
