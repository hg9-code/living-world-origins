import { pinned } from '../workers/protocol';
import { PeerNetwork } from '../peer/network';
import { id, exact, type Packet } from '../peer/wire';
import {
  delta,
  message,
  Replica,
  unpackMessage,
  type Message,
  type Op,
} from './protocol';
import { check, validateRegion, validatePatch, nat } from './state';
import { publicView, type Region, type View, type Border } from './simulation';
import type { RegionWorker } from './lane';

type Stamp = Pick<View, 'epoch' | 'tick'>;
type Pending = {
  expected: Op;
  resolve: (d: unknown) => void;
  reject: (e: Error) => void;
  timer: number;
  stamp: Stamp;
  event: string;
};
export class RegionLink {
  net: PeerNetwork;
  replica = new Replica();
  ready = false;
  consent = false;
  cost = Infinity;
  ack = -1;
  ackEpoch = 0;
  snapshot = -1;
  snapshotMs = 0;
  delay = 0;
  private lastSent = 0;
  private pending?: Pending;
  private committed?: Region;
  private provisional?: Region;
  private sentEpoch = 0;
  private lastTick = -1;
  private chain = Promise.resolve();
  private queued = 0;
  private sync = false;
  private face: import('./geometry').Face;
  private history = new Map<string, string>();
  constructor(
    readonly host: boolean,
    readonly slot: 'worker' | 'viewer',
    session: string,
    private world: string,
    private worker: RegionWorker,
    private current: () => Region,
    private log: (s: string) => void,
    closed: (l: RegionLink) => void,
    private trialMs: number,
    config?: RTCConfiguration,
  ) {
    this.face = this.current().id;
    this.net = new PeerNetwork(
      host,
      session,
      (p) => this.receive(p),
      (reason) => {
        this.ready = false;
        this.committed = this.provisional = undefined;
        if (this.pending) {
          clearTimeout(this.pending.timer);
          this.pending.reject(Error('Link lost'));
          this.pending = undefined;
        }
        closed(this);
        log(reason);
      },
      config,
      49152,
    );
  }
  get worldId() {
    return this.world;
  }
  get peer() {
    return this.net.wire.remote;
  }
  get owned() {
    return this.committed ? publicView(this.committed) : undefined;
  }
  get buffer() {
    return this.queued;
  }
  private send(op: Op, r: Stamp, body: unknown, event?: string) {
    if (this.queued >= 8) {
      this.net.close('Region backpressure');
      return Promise.resolve();
    }
    this.queued++;
    this.chain = this.chain
      .then(async () => {
        if (this.net.state !== 'open') return;
        const p = await message(this.world, op, r, body, event, this.face);
        if (this.net.state === 'open') this.net.send('REGION', p);
      })
      .catch(() => this.net.close('Region send failed'))
      .finally(() => {
        this.queued--;
      });
    return this.chain;
  }
  request(op: Op, r: Stamp, body: unknown, expected: Op = 'ACK') {
    check(!this.pending && this.ready && this.consent);
    const event = id();
    return new Promise<unknown>((resolve, reject) => {
      const timer = window.setTimeout(
        () => this.net.close('Region deadline'),
        5000,
      );
      this.pending = {
        expected,
        stamp: { epoch: r.epoch, tick: r.tick },
        event,
        resolve,
        reject,
        timer,
      };
      void this.send(op, r, body, event);
    });
  }
  async publish(r: Region, full = false, recovery = false) {
    if (!this.ready) return;
    const v = publicView(r);
    if (
      this.queued >= 3 ||
      (r.tick - this.ack > 8 &&
        !full &&
        this.lastTick >= 0 &&
        r.tick % 10 !== 0)
    ) {
      this.sync = true;
      return;
    }
    const snapshot =
      full ||
      this.sync ||
      r.epoch !== this.sentEpoch ||
      this.lastTick + 1 !== r.tick ||
      r.tick % 30 === 0;
    this.sync = false;
    this.sentEpoch = r.epoch;
    this.lastTick = r.tick;
    this.lastSent = performance.now();
    await this.send(
      snapshot
        ? recovery
          ? 'REGION_RECOVERY'
          : 'REGION_SNAPSHOT'
        : 'REGION_STATE',
      v,
      snapshot ? v : delta(v),
    );
  }
  resync() {
    return this.send(
      'RESYNC',
      this.replica.view ?? { tick: 0, epoch: 1 },
      null,
    );
  }
  async activate(r: Region) {
    check((await this.request('AUTHORITY_TRANSFER_COMMIT', r, null)) === true);
  }
  async release(r: Region) {
    await this.send('AUTHORITY_TRANSFER_COMMIT', r, false);
  }
  async commit(r: Region, transfer: boolean) {
    check(
      (await this.request(
        transfer ? 'ENTITY_TRANSFER_COMMIT' : 'REGION_EVENT',
        r,
        null,
      )) === true,
    );
  }
  abort(r: Region) {
    return this.send('ENTITY_TRANSFER_ABORT', r, null);
  }
  private async receive(p: Packet) {
    if (p.kind === 'HELLO') {
      check(p.payload === (this.host ? 'helper' : 'host'));
      if (this.host)
        await this.send('REGION_HELLO', this.current(), {
          slot: this.slot,
          version: 2,
          model: pinned,
          radius: this.current().radius,
          seed: this.current().seed,
        });
      return;
    }
    check(p.kind === 'REGION');
    const m = p.payload,
      d = await unpackMessage(m);
    if (this.net.state !== 'open') return;
    if (m.op === 'REGION_HELLO') {
      check(!this.ready && (!this.host || this.face === m.region));
      if (!this.host) {
        check(
          exact(d, 'slot radius seed version model') &&
            d.version === 2 &&
            d.model === pinned &&
            d.radius === this.current().radius &&
            d.seed === this.current().seed &&
            d.slot === this.slot,
        );
        this.face = m.region;
        this.world = m.world;
        this.consent = this.slot === 'worker';
        await this.send('REGION_HELLO', m, {
          slot: this.slot,
          version: 2,
          model: pinned,
          ms: this.trialMs,
          consent: this.consent,
        });
        this.ready = true;
      } else {
        check(
          m.world === this.world &&
            exact(d, 'slot ms consent version model') &&
            d.version === 2 &&
            d.model === pinned &&
            d.slot === this.slot &&
            typeof d.ms === 'number' &&
            Number.isFinite(d.ms) &&
            d.ms > 0 &&
            d.consent === (this.slot === 'worker'),
        );
        this.consent = d.consent;
        this.cost = d.ms;
        this.ready = true;
        await this.publish(this.current(), true);
      }
      this.log(this.slot + ' connected');
      return;
    }
    check(this.face === m.region && this.ready && m.world === this.world);
    if (this.host) {
      const r = this.current();
      if (m.op === 'RESYNC') {
        check(d === null);
        await this.publish(r, true);
        return;
      }
      if (m.op === 'ACK' && (d === 'snapshot' || d === 'delta')) {
        check(m.tick <= r.tick && m.epoch <= r.epoch);
        if (m.epoch === r.epoch && m.tick >= this.ack) {
          this.ack = m.tick;
          this.ackEpoch = m.epoch;
          if (d === 'snapshot') this.snapshot = m.tick;
          if (m.tick === this.lastTick) {
            this.delay = performance.now() - this.lastSent;
            if (d === 'snapshot') this.snapshotMs = this.delay;
          }
        }
        return;
      }
      const q = this.pending;
      check(
        q &&
          q.expected === m.op &&
          q.event === m.event &&
          q.stamp.tick === m.tick &&
          q.stamp.epoch === m.epoch,
      );
      clearTimeout(q.timer);
      this.pending = undefined;
      q.resolve(d);
      return;
    }
    if (['REGION_STATE', 'REGION_SNAPSHOT', 'REGION_RECOVERY'].includes(m.op)) {
      if (!this.replica.apply(m, d)) {
        await this.resync();
        return;
      }
      await this.send(
        'ACK',
        m,
        m.op === 'REGION_STATE' ? 'delta' : 'snapshot',
        m.event,
      );
      return;
    }
    check(this.consent);
    const previous = this.history.get(m.event);
    if (previous) {
      check(previous === m.hash);
      if (
        m.op === 'ENTITY_TRANSFER_REQUEST' &&
        this.provisional?.tick === m.tick &&
        this.provisional.epoch === m.epoch
      )
        return this.send('ENTITY_TRANSFER_PREPARE', m, true, m.event);
      if (
        m.op === 'ENTITY_TRANSFER_COMMIT' &&
        this.committed?.tick === m.tick &&
        this.committed.epoch === m.epoch
      )
        return this.send('ACK', m, true, m.event);
      throw Error('Obsolete request');
    }
    if (this.history.size >= 64)
      this.history.delete(this.history.keys().next().value!);
    this.history.set(m.event, m.hash);
    await this.owner(m, d);
  }
  private async owner(m: Message, d: unknown) {
    const r = this.committed;
    const ack = () => this.send('ACK', m, true, m.event);
    if (m.op === 'AUTHORITY_TRANSFER_REQUEST') {
      const candidate = d as Region;
      validateRegion(candidate);
      check(
        !this.committed &&
          !this.provisional &&
          candidate.radius === this.current().radius &&
          candidate.seed === this.current().seed &&
          candidate.tick === this.replica.view?.tick &&
          candidate.id === this.face &&
          candidate.owner === this.net.wire.self &&
          candidate.epoch === m.epoch &&
          candidate.tick === m.tick &&
          m.epoch > (this.replica.view?.epoch ?? 0),
      );
      this.provisional = candidate;
      return ack();
    }
    if (m.op === 'ENTITY_TRANSFER_ABORT') {
      check(d === null && (!r || (r.tick === m.tick && r.epoch === m.epoch)));
      this.provisional = undefined;
      return;
    }
    if (m.op === 'AUTHORITY_TRANSFER_COMMIT' && d === false) {
      check(!r || m.epoch > r.epoch);
      this.committed = this.provisional = undefined;
      return;
    }
    if (m.op === 'REGION_BORDER_UPDATE') {
      check(
        r &&
          m.epoch === r.epoch &&
          m.tick === r.tick + 1 &&
          !this.provisional &&
          Array.isArray(d) &&
          d.length <= 8,
      );
      d.forEach(validatePatch);
      const start = performance.now();
      const [next] = await this.worker.run([{ r, border: d as Border }]);
      if (!this.ready) return;
      this.provisional = next;
      await this.send(
        'REGION_EVENT',
        m,
        { next, ms: performance.now() - start },
        m.event,
      );
      return;
    }
    if (m.op === 'ENTITY_TRANSFER_REQUEST') {
      const next = d as Region;
      validateRegion(next);
      check(
        r &&
          m.epoch === r.epoch &&
          m.tick === r.tick + 1 &&
          this.provisional &&
          next.id === this.face &&
          next.owner === r.owner &&
          next.seed === r.seed &&
          next.radius === r.radius &&
          next.tick === m.tick &&
          next.epoch === m.epoch,
      );
      this.provisional = next;
      await this.send('ENTITY_TRANSFER_PREPARE', m, true, m.event);
      return;
    }
    check(
      [
        'AUTHORITY_TRANSFER_COMMIT',
        'REGION_EVENT',
        'ENTITY_TRANSFER_COMMIT',
      ].includes(m.op) && d === null,
    );
    const next = this.provisional;
    check(next && next.epoch === m.epoch && next.tick === m.tick);
    validateRegion(next);
    this.committed = next;
    this.provisional = undefined;
    await ack();
  }
}
