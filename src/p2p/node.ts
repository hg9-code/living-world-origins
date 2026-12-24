// A browser peer of a P2P world (Phase 12A.3-H1-P2P).
//
// Wires the pieces together:
//   consensus (who may write, what is committed) ⇄ simulation worker (the
//   authoritative engine, headless) ⇄ IndexedDB checkpoints (durable,
//   atomic) ⇄ WebRTC mesh (authenticated links) ⇄ signaling (join and
//   reconnect only).
// Roles:
//   PRIMARY_HOST     the elected leader: runs ticks, replicates, serves frames;
//   STANDBY_REPLICA  a voter: replays and stores every tick, can be elected;
//   OBSERVER         renders committed frames, cannot write;
//   TRAINING_WORKER  a non-voter that runs isolated training jobs on request.
// Health: worker pulse gaps (background throttling or suspension), main
// thread lag, storage failures, quota, links. Simulation progress is
// reported as committed ticks, never as wall-clock assumptions.
import { Consensus, defaultTiming, majority, type Durable, type Head, type Msg, type Role } from './consensus';
import { PeerLink } from './link';
import type { Body, Envelope, PeerRole, Status, Want } from './protocol';
import { validStatus } from './protocol';
import { RelaySignal, newSecret, type Invite } from './signaling';
import { SimClient } from './sim-client';
import { CorruptState, makeBackup, type StateRecord, type WorldRecord, type WorldStorage } from './store';
import type { Identity } from './identity';
import { models, sameModel, type WorldModel } from '../biosphere/authority';
import { ClientReconnectionManager, type Frame } from '../host/client';

export const ownerOf = (peer: string) => `${peer.slice(0, 8)}-${peer.slice(8, 12)}-${peer.slice(12, 16)}-${peer.slice(16, 20)}-${peer.slice(20, 32)}`;
const now = () => performance.now();
const modelName = (world?: WorldModel) => world
  ? (Object.entries(models).find(([, model]) => sameModel(model, world))?.[0] ?? '?')
  : 'legacy';
export type PeerView = Status & { id: string; at: number; route: string; rtt: number; bytesIn: number; bytesOut: number; want: Want | null; voter: boolean };
export type Diagnostics = ReturnType<WorldNode['diagnostics']>;

export class WorldNode {
  rec: WorldRecord | null = null;
  consensus: Consensus | null = null;
  links = new Map<string, PeerLink>();
  private dialing = new Map<string, PeerLink>();
  signal: RelaySignal | null = null;
  private cache = new Map<string, { data: string; tick: number }>();
  private stored = new Set<string>();
  private keptCommitted: string[] = [];
  frame: (Frame & { p2p?: { term: number; leader: string | null; seq: number; hash: string } }) | null = null;
  private frames = new ClientReconnectionManager();
  frameRejected = 0;
  peers = new Map<string, PeerView>();
  admitQueue = new Set<string>();
  private admitting = new Set<string>();
  autoAdmit = false;
  want: Want = 'voter';
  /** Set when durable storage failed or a checkpoint was corrupt: no voting or leading until repaired. */
  storageError: string | null = null;
  quarantined = false;
  render = true;
  log: { t: number; s: string }[] = [];
  private onChange: () => void = () => {};
  private timers: ReturnType<typeof setInterval>[] = [];
  private committedAt: number[] = [];
  private proposeAt = new Map<number, number>();
  commitLatency: number[] = [];
  /** Committed heads seen by this peer (seq → hash), for fork audits. */
  history = new Map<number, string>();
  /** Terms in which this peer was the primary host. */
  ledTerms: number[] = [];
  installs = { sent: 0, received: 0, bytes: 0, ms: [] as number[] };
  framesSent = 0;
  frameBytes = 0;
  mainLag = { max: 0, gaps: 0 };
  hiddenSince: number | null = null;
  hiddenMs = 0;
  private lastMain = now();
  private viewBusy = false;
  private viewPending = false;
  private joinWanted = false;
  private failures = { replay: 0 };
  constructor(
    readonly me: Identity,
    readonly storage: WorldStorage,
    readonly sim: SimClient,
    public ice: RTCConfiguration,
    public relay: string | null,
  ) {
    this.timers.push(
      setInterval(() => {
        const t = now();
        const gap = t - this.lastMain;
        if (gap > 1000) this.mainLag.gaps++;
        this.mainLag.max = Math.max(this.mainLag.max, gap);
        this.lastMain = t;
        void this.pump();
      }, 100),
    );
    // The worker pulse keeps the consensus clock running when the page is
    // in the background (main-thread timers are throttled there).
    sim.onPulse = () => void this.pump();
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.hiddenSince = now();
        else if (this.hiddenSince !== null) {
          this.hiddenMs += now() - this.hiddenSince;
          this.hiddenSince = null;
        }
        this.note('page ' + (document.hidden ? 'hidden (timers may be throttled)' : 'visible'));
      });
  }
  subscribe(f: () => void) {
    this.onChange = f;
  }
  note(s: string) {
    this.log.unshift({ t: Date.now(), s });
    if (this.log.length > 200) this.log.pop();
    this.onChange();
  }
  get role(): PeerRole {
    const c = this.consensus;
    if (c?.role === 'LEADER') return 'PRIMARY_HOST';
    if (c?.isVoter) return 'STANDBY_REPLICA';
    return this.want === 'trainer' ? 'TRAINING_WORKER' : 'OBSERVER';
  }
  get leader() {
    return this.consensus?.leader ?? this.frame?.p2p?.leader ?? null;
  }
  get health() {
    const c = this.consensus;
    if (this.storageError) return 'storage failure: ' + this.storageError;
    if (this.quarantined) return 'quarantined: waiting for a committed state from the primary';
    if (this.sim.stalled) return 'simulation worker stalled';
    if (!this.rec) return 'no world';
    if (!c) return this.frame ? 'observing' : 'waiting for frames';
    if (c.d.paused) return 'paused by the primary host';
    if (c.role === 'LEADER') return 'running';
    // A leader not heard from within a lease is no longer trusted as live.
    if (c.leader && now() - c.heardLeader < defaultTiming.leaseMs * 1.5) return c.isVoter ? 'replicating' : 'following';
    const reach = c.roster.filter((id) => id === this.me.id || this.links.has(id)).length;
    return reach >= majority(c.roster.length) ? 'electing' : `paused: no majority (${reach}/${c.roster.length} voters reachable)`;
  }

  // ── world lifecycle ────────────────────────────────────────────────
  async create(model: string, radius: number, seed: number) {
    if (!this.storage.durable) throw Error('A world can only be founded with durable storage (IndexedDB)');
    const r = await this.sim.call<{ hash: string; data: string; tick: number; session: string }>({ op: 'create', owner: ownerOf(this.me.id), seed, model, radius }, 120000);
    this.keep(r.hash, r.data, r.tick);
    const head: Head = { seq: 0, tick: r.tick, hash: r.hash, roster: [this.me.id] };
    const durable: Durable = { term: 0, votedFor: null, committed: head, accepted: { head, term: 0 }, paused: false };
    this.rec = { world: r.session, invite: newSecret(), model, radius, seed, created: Date.now(), durable, keys: { [this.me.id]: this.me.spki }, want: 'voter' };
    await this.persist(durable);
    this.startConsensus();
    this.note(`world ${r.session.slice(0, 8)} created (${model}, R${radius}, seed ${seed})`);
    await this.startSignal();
    return this.rec;
  }
  /** Import a backup as a NEW world (fork: new identity), founded by this peer. */
  async importBackup(b: import('./store').Backup) {
    if (!this.storage.durable) throw Error('Importing needs durable storage (IndexedDB)');
    const r = await this.sim.call<{ hash: string; data: string; tick: number; session: string }>({ op: 'fork', data: b.data, hash: b.hash, owner: ownerOf(this.me.id) }, 120000);
    this.keep(r.hash, r.data, r.tick);
    const head: Head = { seq: 0, tick: r.tick, hash: r.hash, roster: [this.me.id] };
    const durable: Durable = { term: 0, votedFor: null, committed: head, accepted: { head, term: 0 }, paused: true };
    this.rec = { world: r.session, invite: newSecret(), model: b.model, radius: b.radius, seed: b.seed, created: Date.now(), durable, keys: { [this.me.id]: this.me.spki }, want: 'voter' };
    await this.persist(durable);
    this.startConsensus();
    this.note(`backup of world ${b.world.slice(0, 8)} (tick ${b.head.tick}) imported as NEW world ${r.session.slice(0, 8)} (paused)`);
    await this.startSignal();
    return this.rec;
  }
  /** Join (or rejoin) a world by invite. Voter state, if any, is restored from IndexedDB. */
  async join(invite: Invite, want: Want) {
    this.want = want;
    const known = (await this.storage.worlds()).find((w) => w.world === invite.world);
    this.rec = known ?? { world: invite.world, invite: invite.secret, model: '?', radius: 0, seed: 0, created: Date.now(), durable: null, keys: {} };
    if (this.rec.want !== want) {
      this.rec.want = want;
      if (this.storage.durable) await this.storage.saveWorld(this.rec).catch((e) => this.fail(e));
    }
    if (this.rec.durable) await this.restoreDurable();
    // Only a peer with durable storage may ask to become a replica.
    this.joinWanted = want === 'voter' && this.storage.durable && !this.rec.durable?.committed.roster.includes(this.me.id);
    if (want === 'voter' && !this.storage.durable) this.note('no durable storage: joining as observer (a replica must keep checkpoints)');
    await this.startSignal();
  }
  /** Reload a known world after a browser restart. */
  async resume(world: string) {
    const w = (await this.storage.worlds()).find((x) => x.world === world);
    if (!w) throw Error('Unknown world ' + world);
    // A voter stays a voter; otherwise the role chosen when joining is kept
    // (a reloaded observer never silently asks to become a replica).
    await this.join({ world: w.world, secret: w.invite }, w.durable?.committed.roster.includes(this.me.id) ? 'voter' : (w.want ?? 'observer'));
  }
  private async restoreDurable() {
    const d = this.rec!.durable!;
    const need = [...new Set([d.committed.hash, d.accepted.head.hash])];
    for (const h of need) {
      try {
        const s = await this.storage.state(h);
        if (!s) throw new CorruptState(h);
        await this.sim.call({ op: 'load', data: s.data, hash: s.hash });
        this.keep(s.hash, s.data, s.tick);
        this.stored.add(h);
      } catch (e) {
        // A missing or corrupt checkpoint is never used. This voter stops
        // voting and leading until the primary sends a committed state.
        this.quarantined = true;
        this.note('checkpoint ' + h.slice(0, 12) + ' rejected: ' + String((e as Error).message));
      }
    }
    this.startConsensus();
    this.note(`restored world ${this.rec!.world.slice(0, 8)} at tick ${d.committed.tick} (term ${d.term}${this.quarantined ? ', quarantined' : ''})`);
  }
  private startConsensus() {
    const d = this.rec!.durable!;
    const c = new Consensus(
      this.me.id,
      d,
      {
        has: (h) => this.cache.has(h.hash),
        advance: async (b) => {
          await this.ensureWorker(b.hash);
          const t0 = now();
          const r = await this.sim.advance(b.hash);
          this.keep(r.hash, r.data, b.tick + 1);
          this.proposeAt.set(b.seq + 1, t0);
          return r.hash;
        },
        authority: async (b, leader) => {
          await this.ensureWorker(b.hash);
          const r = await this.sim.call<{ hash: string; data: string }>({ op: 'authority', hash: b.hash, owner: ownerOf(leader) });
          this.keep(r.hash, r.data, b.tick);
          return r.hash;
        },
        persist: (dd) => this.persist(dd),
      },
      { send: (to, m) => this.sendRaft(to, m) },
      {
        committed: (h) => this.onCommitted(h),
        role: (r, term, leader) => this.onRole(r, term, leader),
        install: (to, head, term, reason) => void this.sendInstall(to, head, term, reason),
        log: (s) => this.note(s),
      },
      defaultTiming,
    );
    c.eligible = () => !this.storageError && !this.quarantined && !this.sim.stalled && this.storage.durable && this.cache.has(c.d.accepted.head.hash);
    c.canVote = () => !this.quarantined && !this.storageError;
    c.start(now());
    this.consensus = c;
  }
  private async ensureWorker(hash: string) {
    if (await this.sim.call<boolean>({ op: 'has', hash })) return;
    const s = this.cache.get(hash) ?? (await this.storage.state(hash));
    if (!s) throw Error('state ' + hash.slice(0, 12) + ' not held');
    await this.sim.call({ op: 'load', data: s.data, hash });
  }
  private keep(hash: string, data: string, tick: number) {
    this.cache.delete(hash);
    this.cache.set(hash, { data, tick });
    while (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value!);
  }
  private fail(e: unknown) {
    this.storageError = String((e as Error)?.message ?? e).slice(0, 120);
    this.note('storage failure: ' + this.storageError);
    if (this.consensus?.role === 'LEADER') void this.consensus.stepDown(now());
  }
  /** Durable consensus state + the snapshots it names, in one IndexedDB transaction. */
  private async persist(d: Durable) {
    const rec = this.rec!;
    rec.durable = structuredClone(d);
    const want = [d.committed.hash, d.accepted.head.hash];
    if (this.keptCommitted.at(-1) !== d.committed.hash) {
      this.keptCommitted.push(d.committed.hash);
      if (this.keptCommitted.length > 3) this.keptCommitted.shift();
    }
    const states: StateRecord[] = [];
    for (const h of new Set(want))
      if (!this.stored.has(h)) {
        const c = this.cache.get(h);
        if (!c) throw Error('persist: state ' + h.slice(0, 12) + ' not in memory');
        states.push({ hash: h, world: rec.world, tick: c.tick, data: c.data, savedAt: Date.now() });
      }
    const keep = [...new Set([...want, ...this.keptCommitted])];
    try {
      if (!this.storage.durable) throw Error('storage is not durable');
      await this.storage.commit(rec, states, keep);
    } catch (e) {
      this.fail(e);
      throw e;
    }
    for (const s of states) this.stored.add(s.hash);
    for (const h of [...this.stored]) if (!keep.includes(h)) this.stored.delete(h);
  }

  // ── consensus events ───────────────────────────────────────────────
  private onRole(r: Role, term: number, leader: string | null) {
    if (r === 'LEADER') this.ledTerms.push(term);
    this.note(`role ${r === 'LEADER' ? 'PRIMARY_HOST' : r} · term ${term} · leader ${leader?.slice(0, 8) ?? 'none'}`);
    this.broadcastStatus();
  }
  private onCommitted(h: Head) {
    const t = now();
    this.history.set(h.seq, h.hash);
    if (this.history.size > 5000) this.history.delete(this.history.keys().next().value!);
    this.committedAt.push(t);
    while (this.committedAt.length && this.committedAt[0] < t - 10000) this.committedAt.shift();
    const p = this.proposeAt.get(h.seq);
    if (p !== undefined) {
      this.commitLatency.push(t - p);
      if (this.commitLatency.length > 600) this.commitLatency.shift();
      this.proposeAt.delete(h.seq);
    }
    if (this.quarantined && this.consensus && h.seq >= this.consensus.d.accepted.head.seq) {
      this.quarantined = false;
      this.note('repaired from the committed state of the primary');
    }
    void this.sim.call({ op: 'forget', keep: [...this.cache.keys()].slice(-12) }).catch(() => undefined);
    this.requestView();
  }
  /** Compute the render frame of the newest committed head (coalesced). */
  private requestView() {
    if (this.viewBusy) {
      this.viewPending = true;
      return;
    }
    const c = this.consensus;
    if (!c) return;
    const observers = [...this.links.values()].filter((l) => l.state === 'authenticated' && !c.roster.includes(l.remote!));
    if (!this.render && !(c.role === 'LEADER' && observers.length)) return;
    const h = c.d.committed;
    this.viewBusy = true;
    void (async () => {
      try {
        await this.ensureWorker(h.hash);
        const v = await this.sim.call<Frame>({ op: 'view', hash: h.hash });
        const frame = { ...v, term: c.term, leader: c.leader === this.me.id ? 'primary' : (c.leader ?? null), paused: c.d.paused, p2p: { term: c.term, leader: c.leader, seq: h.seq, hash: h.hash } } as Frame & { p2p: { term: number; leader: string | null; seq: number; hash: string } };
        frame.term = Math.max(1, c.term);
        // The engine revision counts per worker; the committed seq is
        // monotonic across primaries, so observers can follow a failover.
        frame.revision = h.seq + 1;
        this.acceptFrame(frame);
        if (c.role === 'LEADER' && c.d.committed.seq === h.seq) {
          const data = JSON.stringify(frame);
          for (const l of observers) {
            if (await l.sendState('frame', h, c.term, data)) {
              this.framesSent++;
              this.frameBytes += data.length;
            }
          }
        }
      } catch (e) {
        this.note('view failed: ' + String((e as Error).message).slice(0, 100));
      } finally {
        this.viewBusy = false;
        if (this.viewPending) {
          this.viewPending = false;
          this.requestView();
        }
        this.onChange();
      }
    })();
  }
  private acceptFrame(f: Frame & { p2p?: { term: number; leader: string | null; seq: number; hash: string } }) {
    const prev = this.frame;
    if (prev && prev.p2p && f.p2p && (f.p2p.term < prev.p2p.term || f.p2p.seq < prev.p2p.seq)) {
      this.frameRejected++;
      return false;
    }
    try {
      if (prev && f.session !== prev.session) throw Error('other world');
      this.frames.accept(f);
    } catch {
      this.frameRejected++;
      return false;
    }
    this.frame = f;
    if (this.rec && this.rec.model === '?') {
      this.rec.model = modelName(f.world);
      this.rec.radius = f.radius;
      this.rec.seed = f.seed;
    }
    return true;
  }

  // ── network ────────────────────────────────────────────────────────
  private sendRaft(to: string, m: Msg) {
    const l = this.links.get(to);
    if (l?.state === 'authenticated') l.send('RAFT', m);
  }
  private async sendInstall(to: string, head: Head, term: number, reason: string) {
    const l = this.links.get(to);
    const s = this.cache.get(head.hash) ?? (await this.storage.state(head.hash).catch(() => undefined));
    if (!l || !s) return;
    const t0 = now();
    if (await l.sendState('install', head, term, s.data)) {
      this.installs.sent++;
      this.installs.bytes += s.data.length;
      this.installs.ms.push(now() - t0);
      if (reason === 'replay') this.failures.replay++;
      this.note(`sent ${reason === 'replay' ? 'state after a replay mismatch' : 'missing state'} (tick ${head.tick}, ${(s.data.length / 1024).toFixed(1)} KB) to ${to.slice(0, 8)}`);
    }
  }
  async startSignal() {
    if (!this.rec || !this.relay) {
      this.note('no signaling relay configured: use manual pairing');
      return;
    }
    if (this.signal) return;
    this.signal = await new RelaySignal(this.relay, { world: this.rec.world, secret: this.rec.invite }, this.me.id).init();
    this.timers.push(setInterval(() => void this.signalRound(), 1000));
    void this.signalRound();
  }
  private signalBusy = false;
  /** Test and operator hook: behave as if the network were gone (links closed, no signaling, no new links). */
  networkDown = false;
  simulateNetworkLoss(down: boolean) {
    this.networkDown = down;
    if (down) for (const l of [...this.links.values(), ...this.dialing.values()]) l.close('network lost');
    this.note(down ? 'network lost (simulated): all links closed' : 'network restored (simulated)');
  }
  private async signalRound() {
    if (!this.signal || this.signalBusy || this.networkDown) return;
    this.signalBusy = true;
    try {
      const peers = await this.signal.announce();
      for (const p of peers) if (!this.links.has(p) && !this.dialing.has(p) && this.me.id < p) void this.dial(p);
      for (const m of await this.signal.poll()) {
        if (m.kind === 'offer' && !this.links.has(m.from)) void this.answer(m.from, m.text);
        if (m.kind === 'answer') {
          const l = this.dialing.get(m.from);
          if (l && l.state === 'signaling') await l.accept(m.text).catch((e) => l.close('bad answer: ' + e.message));
        }
      }
    } catch {
      // Relay unreachable: existing links keep working; retried next round.
    } finally {
      this.signalBusy = false;
    }
  }
  private newLink(offerer: boolean, expected: string | null) {
    return new PeerLink(this.rec!.world, this.me, offerer, this.want, expected, this.ice, {
      authenticated: (l) => this.onLink(l),
      message: (l, e) => void this.onMessage(l, e).catch((err) => this.note('message refused from ' + l.remote?.slice(0, 8) + ': ' + String(err.message).slice(0, 80))),
      state: (l, h, data) => void this.onState(l, h, data).catch((err) => this.note('state refused from ' + l.remote?.slice(0, 8) + ': ' + String(err.message).slice(0, 80))),
      closed: (l, reason) => this.onClosed(l, reason),
    });
  }
  private async dial(peer: string) {
    const l = this.newLink(true, peer);
    this.dialing.set(peer, l);
    try {
      await this.signal!.send(peer, 'offer', await l.offer());
    } catch (e) {
      l.close('offer failed: ' + String((e as Error).message));
    }
  }
  private async answer(peer: string, offer: string) {
    const old = this.dialing.get(peer);
    if (old && old.state !== 'closed') old.close('replaced by a new offer');
    const l = this.newLink(false, peer);
    this.dialing.set(peer, l);
    try {
      await this.signal!.send(peer, 'answer', await l.answer(offer));
    } catch (e) {
      l.close('answer failed: ' + String((e as Error).message));
    }
  }
  /** Manual pairing (no relay): create an offer for another browser. */
  async manualOffer() {
    const l = this.newLink(true, null);
    this.dialing.set('manual', l);
    return { link: l, offer: await l.offer() };
  }
  async manualAnswer(offer: string) {
    const l = this.newLink(false, null);
    this.dialing.set('manual-answer', l);
    return l.answer(offer);
  }
  private onLink(l: PeerLink) {
    const id = l.remote!;
    if (this.networkDown) return l.close('network lost');
    for (const [k, v] of this.dialing) if (v === l) this.dialing.delete(k);
    const old = this.links.get(id);
    if (old && old !== l) old.close('superseded');
    this.links.set(id, l);
    if (this.rec) this.rec.keys[id] = l.remoteKey!;
    this.note(`link ${id.slice(0, 8)} authenticated (${l.remoteWant}, ${Math.round(l.connectMs)} ms)`);
    this.broadcastStatus();
    if (this.joinWanted) l.send('ADMIT', { want: 'voter' });
    if (this.consensus?.role === 'LEADER') this.requestView();
    this.onChange();
  }
  private onClosed(l: PeerLink, reason: string) {
    for (const [k, v] of this.dialing) if (v === l) this.dialing.delete(k);
    if (l.remote && this.links.get(l.remote) === l) {
      this.links.delete(l.remote);
      this.note(`link ${l.remote.slice(0, 8)} closed: ${reason}`);
    }
    this.onChange();
  }
  private async onMessage(l: PeerLink, e: Envelope) {
    const from = l.remote!;
    const c = this.consensus;
    switch (e.kind) {
      case 'RAFT':
        if (c) await c.receive(from, e.body, now());
        return;
      case 'STATUS': {
        if (!validStatus(e.body)) return;
        this.peers.set(from, { ...e.body, id: from, at: Date.now(), route: l.route, rtt: l.rtt, bytesIn: l.bytesIn, bytesOut: l.bytesOut, want: l.remoteWant, voter: !!c?.roster.includes(from) });
        this.onChange();
        return;
      }
      case 'ADMIT':
        if (c?.role !== 'LEADER' || c.roster.includes(from) || this.admitting.has(from)) return;
        this.admitQueue.add(from);
        this.note(`${from.slice(0, 8)} asks to become a standby replica`);
        if (this.autoAdmit) await this.admit(from);
        return;
      case 'TRAIN':
        this.onTrain?.(from, e.body);
        return;
      default:
        return;
    }
  }
  onTrain?: (from: string, b: Body<'TRAIN'>) => void;
  private async onState(l: PeerLink, h: Body<'STATE'>, data: string) {
    const from = l.remote!;
    const c = this.consensus;
    if (h.purpose === 'frame') {
      // Voters render their own committed state. Others accept a frame only
      // from the primary that signed it into the link (its authenticated id
      // is the frame's leader), validated and never older than the last.
      if (c?.isVoter) return;
      const f = JSON.parse(data);
      if (!f?.p2p || f.p2p.leader !== from || (c && !c.roster.includes(from))) {
        this.frameRejected++;
        return;
      }
      this.acceptFrame(f);
      this.onChange();
      return;
    }
    const t0 = now();
    if (h.purpose === 'install') {
      if (!c || !c.roster.includes(from) || h.term < c.term) return;
      await this.sim.call({ op: 'load', data, hash: h.head.hash });
      this.keep(h.head.hash, data, h.head.tick);
      this.installs.received++;
      this.installs.ms.push(now() - t0);
      await c.installed(h.head, h.term, now());
      this.note(`installed state tick ${h.head.tick} from ${from.slice(0, 8)}`);
      return;
    }
    if (h.purpose === 'join') {
      // The primary admits this peer: start from its committed state. Only a
      // peer that asked to become a replica (and keeps durable storage)
      // accepts; observers and training workers are never converted.
      if (!this.joinWanted || (c && c.isVoter)) return;
      if (!h.head.roster.includes(from)) return;
      if (!this.storage.durable) {
        this.note('cannot become a replica: storage is not durable');
        return;
      }
      await this.sim.call({ op: 'load', data, hash: h.head.hash });
      const p = JSON.parse(data);
      this.keep(h.head.hash, data, h.head.tick);
      const rec = this.rec!;
      rec.model = modelName(p.world);
      rec.radius = p.regions[0].radius;
      rec.seed = p.regions[0].seed;
      const durable: Durable = { term: h.term, votedFor: null, committed: h.head, accepted: { head: h.head, term: h.term }, paused: false };
      rec.durable = durable;
      await this.persist(durable);
      this.startConsensus();
      this.joinWanted = false;
      this.broadcastStatus();
      this.note(`joined as replica at tick ${h.head.tick}; waiting for the roster change`);
    }
  }
  /** Primary: admit a peer as a standby replica (state transfer, then roster change). */
  async admit(peer: string) {
    const c = this.consensus;
    const l = this.links.get(peer);
    if (c?.role !== 'LEADER' || !l) throw Error('Only the primary host admits replicas');
    if (this.admitting.has(peer) || c.roster.includes(peer)) return;
    this.admitting.add(peer);
    try {
      await this.admitNow(c, l, peer);
    } finally {
      this.admitting.delete(peer);
    }
  }
  private async admitNow(c: Consensus, l: PeerLink, peer: string) {
    const h = c.d.committed;
    const s = this.cache.get(h.hash);
    if (!s) throw Error('committed state not in memory');
    const sent = Date.now();
    await l.sendState('join', h, c.term, s.data);
    // The roster changes only after the joiner reports (STATUS) that it
    // durably holds this head: a peer that cannot keep a checkpoint, or that
    // refused the state, must never become a voter (a ghost voter would
    // shrink the effective majority).
    const deadline = now() + 20000;
    for (;;) {
      const st = this.peers.get(peer);
      if (st && st.at >= sent && st.seq >= h.seq && st.storage === 'indexeddb') break;
      if (now() > deadline || !this.links.has(peer)) throw Error(`${peer.slice(0, 8)} did not confirm a durable copy of the world: not admitted`);
      await new Promise((r) => setTimeout(r, 100));
    }
    if (c.role !== 'LEADER') throw Error('No longer the primary host');
    for (let i = 0; i < 40; i++) {
      try {
        await c.proposeRoster([...c.roster, peer], now());
        this.admitQueue.delete(peer);
        this.note(`roster change proposed: add ${peer.slice(0, 8)}`);
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    throw Error('Roster change could not be proposed (pending tick)');
  }
  async removeVoter(peer: string) {
    const c = this.consensus;
    if (c?.role !== 'LEADER') throw Error('Only the primary host changes the roster');
    for (let i = 0; i < 40; i++) {
      try {
        await c.proposeRoster(c.roster.filter((x) => x !== peer), now());
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    throw Error('Roster change could not be proposed');
  }
  async transfer(peer: string) {
    await this.consensus?.transfer(peer, now());
  }
  async setPaused(paused: boolean) {
    await this.consensus?.setPaused(paused);
  }
  private statusTimer = 0;
  private async pump() {
    const t = now();
    if (this.consensus) await this.consensus.tick(t).catch((e) => this.note('consensus: ' + String(e.message).slice(0, 100)));
    if (t - this.statusTimer > 1000) {
      this.statusTimer = t;
      if (this.joinWanted && Math.floor(t / 1000) % 3 === 0) for (const l of this.links.values()) if (l.state === 'authenticated' && l.remoteWant === 'voter') l.send('ADMIT', { want: 'voter' });
      this.broadcastStatus();
      this.onChange();
    }
  }
  status(): Status {
    const c = this.consensus;
    const h = c?.d.committed;
    return {
      role: this.role,
      term: c?.term ?? this.frame?.p2p?.term ?? 0,
      tick: h?.tick ?? this.frame?.regions[0].tick ?? 0,
      seq: h?.seq ?? this.frame?.p2p?.seq ?? 0,
      leader: this.leader,
      health: this.health.replace(/[^\x20-\x7e]/g, '').slice(0, 80),
      paused: c?.d.paused ?? false,
      storage: (this.storage.kind + (this.storageError ? ' failed' : '')).slice(0, 80),
      tps: this.tps,
      fps: Math.min(999, Math.max(0, this.fps)),
      links: Math.min(64, this.links.size),
    };
  }
  fps = 0;
  get tps() {
    const t = now();
    const n = this.committedAt.filter((x) => x > t - 10000).length;
    return Math.round((n / 10) * 100) / 100;
  }
  private broadcastStatus() {
    const s = this.status();
    for (const l of this.links.values()) if (l.state === 'authenticated') l.send('STATUS', s);
  }
  /** Graceful shutdown: hand over if primary, say goodbye, stop timers. */
  async shutdown(reason = 'shutdown') {
    const c = this.consensus;
    if (c?.role === 'LEADER') {
      const target = c.roster.find((id) => id !== this.me.id && this.links.has(id));
      if (target) {
        await c.transfer(target, now());
        const t0 = now();
        while (c.role === 'LEADER' && now() - t0 < 3000) await new Promise((r) => setTimeout(r, 50));
      }
    }
    await c?.stepDown(now());
    for (const l of this.links.values()) l.close(reason);
    await this.signal?.leave();
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }
  async exportBackup() {
    const d = this.rec?.durable;
    if (!d) throw Error('This peer holds no committed state');
    const s = this.cache.get(d.committed.hash) ?? (await this.storage.state(d.committed.hash));
    if (!s) throw Error('Committed state not available');
    return JSON.stringify(await makeBackup(this.rec!, { hash: d.committed.hash, world: this.rec!.world, tick: d.committed.tick, data: s.data, savedAt: Date.now() }));
  }
  diagnostics() {
    const c = this.consensus;
    const q = (a: number[]) => {
      const s = [...a].sort((x, y) => x - y);
      return s.length ? { n: s.length, p50: +s[s.length >> 1].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1) } : { n: 0 };
    };
    const links = [...this.links.values()];
    return {
      peer: this.me.id,
      world: this.rec?.world ?? null,
      role: this.role,
      health: this.health,
      term: c?.term ?? null,
      leader: this.leader,
      roster: c?.roster ?? [],
      committed: c?.d.committed ?? null,
      accepted: c?.d.accepted ?? null,
      paused: c?.d.paused ?? null,
      consensus: c?.stats ?? null,
      tps: this.tps,
      stepMs: q(this.sim.stepMs),
      commitLatencyMs: q(this.commitLatency),
      installs: { ...this.installs, ms: q(this.installs.ms) },
      framesSent: this.framesSent,
      frameBytes: this.frameBytes,
      frameRejected: this.frameRejected,
      frameTick: this.frame?.regions[0].tick ?? null,
      links: links.map((l) => ({ peer: l.remote, want: l.remoteWant, route: l.route, rtt: l.rtt, connectMs: Math.round(l.connectMs), authMs: Math.round(l.authMs), bytesIn: l.bytesIn, bytesOut: l.bytesOut, msgsIn: l.msgsIn, msgsOut: l.msgsOut })),
      bytesIn: links.reduce((n, l) => n + l.bytesIn, 0),
      bytesOut: links.reduce((n, l) => n + l.bytesOut, 0),
      workerPulse: { ...this.sim.pulse, stalled: this.sim.stalled },
      mainLag: this.mainLag,
      hiddenMs: Math.round(this.hiddenMs + (this.hiddenSince !== null ? now() - this.hiddenSince : 0)),
      storage: { kind: this.storage.kind, durable: this.storage.durable, error: this.storageError, quarantined: this.quarantined },
      signal: this.signal ? { requests: this.signal.requests, failures: this.signal.failures, lastError: this.signal.lastError } : null,
      admitQueue: [...this.admitQueue],
      ledTerms: this.ledTerms,
    };
  }
}
