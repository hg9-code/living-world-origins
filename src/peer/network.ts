import { id, Wire, uuid, exact, size, type Packet } from './wire';
export function signal(text: string, type: 'offer' | 'answer') {
  if (text.length > 32000) throw Error('Signaling size');
  const o = JSON.parse(text);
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
    throw Error('Invalid signaling');
  return { session: o.session, description: { type, sdp: o.sdp } };
}
export class PeerNetwork {
  readonly pc = new RTCPeerConnection({ iceServers: [] });
  readonly wire: Wire;
  private channel?: RTCDataChannel;
  private queue: string[] = [];
  private incoming = 0;
  private chain = Promise.resolve();
  private timer: number;
  private born = Date.now();
  private beat = 0;
  last = this.born;
  state = 'signaling';
  sent = 0;
  received = 0;
  messages = 0;
  rtt = 0;
  connectMs = 0;
  constructor(
    readonly host: boolean,
    session: string,
    private handle: (p: Packet) => Promise<void>,
    private ended: (reason: string) => void,
  ) {
    this.wire = new Wire(session, id());
    this.pc.onconnectionstatechange = () => {
      if (['closed', 'failed'].includes(this.pc.connectionState))
        this.close('Connection failed');
    };
    if (host)
      this.attach(this.pc.createDataChannel('origins-v1', { ordered: true }));
    else this.pc.ondatachannel = (e) => this.attach(e.channel);
    this.timer = window.setInterval(() => {
      if (Date.now() - this.last > (this.state === 'open' ? 15000 : 120000))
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
      throw Error('No ICE candidates. Check browser network policy.');
    return JSON.stringify({
      version: 1,
      session: this.wire.session,
      type: this.pc.localDescription!.type,
      sdp: this.pc.localDescription!.sdp,
    });
  }
  async accept(text: string) {
    const s = signal(text, this.host ? 'answer' : 'offer');
    if (s.session !== this.wire.session) throw Error('Wrong session');
    await this.pc.setRemoteDescription(s.description);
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
      if (this.state === 'closed') return;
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
