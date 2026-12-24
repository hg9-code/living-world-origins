// Phase 12A.3-H1-P2P: browser world authority by majority consensus.
//
// One world, a fixed roster of voter peers (identified by their public
// keys), and one authoritative state chain: committed heads. A head is the
// sealed world snapshot at some tick (`hash`) plus the voter roster. The
// leader (PRIMARY_HOST) proposes ONE next head at a time:
//   - a tick: the deterministic `engine.advance` of the base head; every
//     voter replays it independently and acknowledges only on an identical
//     hash (or, after a replay mismatch, installs the leader's state after
//     full structural validation, and the mismatch is counted);
//   - a roster change: one voter added or removed (majorities of both the
//     old and the new roster must acknowledge);
//   - an authority change, first thing after an election: every region's
//     owner becomes the new leader and its authority epoch increments
//     (`engine.transfer`, replayed and verified like a tick; no time passes).
// A proposal is COMMITTED once a majority of voters has stored it durably.
// Only committed heads are shown to observers.
//
// Safety (Raft rules, adapted to a single-entry log):
//   - terms are authority epochs; each voter persists (term, votedFor)
//     before answering and grants at most one vote per term;
//   - a vote goes only to a candidate whose last accepted head is at least
//     as recent (term of acceptance, then sequence) as the voter's own;
//   - a leader needs a majority of the roster; without it nothing commits,
//     and a leader that hears no majority within `leaseMs` steps down;
//   - voters ignore election requests while they hear a live leader
//     (unless the leader itself hands over: manual transfer);
//   - pre-vote: a voter raises its term only after a majority confirms it
//     could win, so an isolated or restarted voter cannot disrupt the world.
// Liveness is best effort: with fewer than a majority of voters reachable
// the world pauses. Candidacy order is deterministic (roster rank), never
// FPS or wall-clock speed.
//
// Pure and headless: storage, network, state machine and time are injected.

export type Head = {
  /** Committed entries so far (ticks and roster changes). */
  seq: number;
  /** World tick of the snapshot. */
  tick: number;
  /** SHA-256 of the sealed snapshot data. */
  hash: string;
  /** Voter peer ids; order is the deterministic candidacy rank. */
  roster: string[];
};
export type Accepted = { head: Head; term: number };
export type Durable = {
  term: number;
  votedFor: string | null;
  committed: Head;
  accepted: Accepted;
  paused: boolean;
};
export type Kind = 'tick' | 'roster' | 'authority';
export type Msg =
  | { t: 'PRE_VOTE_REQ'; term: number; last: Accepted }
  | { t: 'PRE_VOTE'; term: number; granted: boolean }
  | { t: 'VOTE_REQ'; term: number; last: Accepted; transfer: boolean }
  | { t: 'VOTE'; term: number; granted: boolean }
  | {
      t: 'APPEND';
      term: number;
      commit: Head;
      base: Head;
      next: Head | null;
      kind: Kind | null;
      paused: boolean;
    }
  | { t: 'ACK'; term: number; head: Head; ok: boolean; need: 'none' | 'base' | 'replay' }
  | { t: 'TIMEOUT_NOW'; term: number };

/** The replicated state machine: the world engine plus durable checkpoints. */
export interface Machine {
  /** Whether the full state of `head` is held locally. */
  has(head: Head): boolean;
  /** Deterministic next tick of `base`; returns the new snapshot hash. */
  advance(base: Head): Promise<string>;
  /** Deterministic authority change of `base` to `leader` (owners, epochs); returns the new hash. */
  authority(base: Head, leader: string): Promise<string>;
  /** Persist durable consensus state (atomic with any snapshot it names). */
  persist(d: Durable): Promise<void>;
}
export interface Network {
  send(to: string, m: Msg): void;
}
export type Role = 'LEADER' | 'CANDIDATE' | 'FOLLOWER' | 'NON_VOTER';
export type Timing = {
  /** Ticks are proposed at most this often (ms). */
  tickMs: number;
  /** Heartbeat interval while idle or paused (ms). */
  beatMs: number;
  /** Election timeout of the rank-0 voter (ms); rank r waits base + r·step. */
  electionMs: number;
  electionStepMs: number;
  /** A leader without majority contact for this long steps down (ms). */
  leaseMs: number;
};
export const defaultTiming: Timing = { tickMs: 250, beatMs: 250, electionMs: 2400, electionStepMs: 900, leaseMs: 2000 };

export const majority = (n: number) => Math.floor(n / 2) + 1;
export const sameHead = (a: Head, b: Head) =>
  a.seq === b.seq && a.tick === b.tick && a.hash === b.hash && a.roster.join() === b.roster.join();
/** Is accepted `a` at least as recent as `b` (term of acceptance, then sequence)? */
export const atLeast = (a: Accepted, b: Accepted) => a.term > b.term || (a.term === b.term && a.head.seq >= b.head.seq);
/** A roster change adds or removes exactly one voter and keeps at least one. */
export function rosterStep(from: string[], to: string[]) {
  if (!to.length || new Set(to).size !== to.length) return false;
  const added = to.filter((x) => !from.includes(x)),
    removed = from.filter((x) => !to.includes(x));
  return added.length + removed.length === 1;
}

export type Events = {
  /** A head became committed (fires once per head, in order). */
  committed?: (h: Head, term: number) => void;
  /** Role or term changed. */
  role?: (r: Role, term: number, leader: string | null) => void;
  /** The leader must send its full state of `head` to `to` (missing base or replay mismatch). */
  install?: (to: string, head: Head, term: number, reason: 'base' | 'replay') => void;
  /** Diagnostics. */
  log?: (s: string) => void;
};

export class Consensus {
  role: Role = 'NON_VOTER';
  leader: string | null = null;
  d: Durable;
  /** Counters for diagnostics and tests. */
  stats = { elections: 0, won: 0, commits: 0, stepDowns: 0, replayMismatches: 0, installs: 0, refusedAppends: 0, votesGranted: 0, votesRefused: 0 };
  private votes = new Set<string>();
  private preVotes: Set<string> | null = null;
  private preTerm = 0;
  private inflight: { head: Head; base: Head; kind: Kind; acks: Set<string>; sent: number } | null = null;
  private contact = new Map<string, number>();
  /** When the current leader was last heard (monotonic ms). */
  heardLeader = -Infinity;
  private electionAt = Infinity;
  private nextTick = 0;
  private lastBeat = -Infinity;
  private transferTo: { id: string; at: number } | null = null;
  /** A new leader first commits its authority change. */
  private needAuthority = false;
  private busy = false;
  private chain: Promise<void> = Promise.resolve();
  /** Eligibility to lead, decided by the host (storage healthy, state loaded, not observer-only). */
  eligible = () => true;
  /** A voter whose durable state was lost or corrupted must not vote until repaired. */
  canVote = () => true;

  constructor(
    readonly self: string,
    durable: Durable,
    private machine: Machine,
    private net: Network,
    private ev: Events = {},
    readonly timing: Timing = defaultTiming,
  ) {
    this.d = structuredClone(durable);
    this.role = this.isVoter ? 'FOLLOWER' : 'NON_VOTER';
  }
  get roster() {
    return this.d.committed.roster;
  }
  get isVoter() {
    return this.roster.includes(this.self);
  }
  get rank() {
    return Math.max(0, this.roster.indexOf(this.self));
  }
  get term() {
    return this.d.term;
  }
  /** Start (or restart) the election timer from `now`. */
  start(now: number) {
    this.resetElection(now);
  }
  private resetElection(now: number) {
    this.electionAt = this.isVoter ? now + this.timing.electionMs + this.rank * this.timing.electionStepMs : Infinity;
  }
  private setRole(r: Role, leader: string | null) {
    const changed = r !== this.role || leader !== this.leader;
    this.role = r;
    this.leader = leader;
    if (changed) this.ev.role?.(r, this.d.term, leader);
  }
  private async save() {
    await this.machine.persist(this.d);
  }
  /** Serialize every input: one handler at a time per node. */
  private run<T>(f: () => Promise<T>): Promise<T> {
    const p = this.chain.then(f);
    this.chain = p.then(
      () => undefined,
      () => undefined,
    );
    return p;
  }
  private async becomeFollower(term: number, leader: string | null, now: number) {
    const stepped = this.role === 'LEADER';
    if (term > this.d.term) {
      this.d.term = term;
      this.d.votedFor = null;
      await this.save();
    }
    this.inflight = null;
    this.transferTo = null;
    if (stepped) this.stats.stepDowns++;
    this.setRole(this.isVoter ? 'FOLLOWER' : 'NON_VOTER', leader);
    this.resetElection(now);
  }

  /** Timers: elections, heartbeats, proposals, lease. Call often (e.g. every 50 ms). */
  tick(now: number) {
    return this.run(() => this.onTick(now));
  }
  private async onTick(now: number) {
    this.clock = now;
    if (this.role === 'LEADER') {
      const heard = this.roster.filter((id) => id === this.self || now - (this.contact.get(id) ?? -Infinity) < this.timing.leaseMs).length;
      if (heard < majority(this.roster.length)) {
        this.ev.log?.('lease lost: stepping down (term ' + this.d.term + ')');
        await this.becomeFollower(this.d.term, null, now);
        return;
      }
      if (this.transferTo && now - this.transferTo.at > this.timing.electionMs) {
        this.ev.log?.('transfer to ' + this.transferTo.id + ' timed out; leading again');
        this.transferTo = null;
      }
      if (this.inflight && now - this.inflight.sent > this.timing.leaseMs) {
        // Resend the same proposal (lost message or slow replica).
        this.inflight.sent = now;
        this.broadcastAppend();
      }
      if (!this.inflight && !this.busy && this.needAuthority) {
        await this.proposeAuthority(now);
        return;
      }
      if (!this.inflight && !this.transferTo && !this.d.paused && !this.busy && now >= this.nextTick && this.eligible()) {
        await this.proposeTick(now);
        return;
      }
      if (now - this.lastBeat >= this.timing.beatMs) {
        this.lastBeat = now;
        this.broadcastAppend();
      }
      return;
    }
    if (this.isVoter && now >= this.electionAt && this.eligible()) await this.preCampaign(now);
  }
  /** Pre-vote round: ask whether a campaign at term+1 could win, without changing the term. */
  private async preCampaign(now: number) {
    this.resetElection(now);
    this.preTerm = this.d.term + 1;
    this.preVotes = new Set([this.self]);
    if (this.role === 'CANDIDATE') this.setRole('FOLLOWER', null);
    for (const id of this.roster) if (id !== this.self) this.net.send(id, { t: 'PRE_VOTE_REQ', term: this.preTerm, last: this.d.accepted });
    if (this.preVotes.size >= majority(this.roster.length)) {
      this.preVotes = null;
      await this.campaign(now, false);
    }
  }
  private async campaign(now: number, transfer: boolean) {
    this.d.term++;
    this.d.votedFor = this.self;
    await this.save();
    this.stats.elections++;
    this.votes = new Set([this.self]);
    this.setRole('CANDIDATE', null);
    this.resetElection(now);
    this.ev.log?.('campaign term ' + this.d.term + (transfer ? ' (transfer)' : ''));
    for (const id of this.roster) if (id !== this.self) this.net.send(id, { t: 'VOTE_REQ', term: this.d.term, last: this.d.accepted, transfer });
    if (this.votes.size >= majority(this.roster.length)) this.win(now);
  }
  private win(now: number) {
    this.stats.won++;
    this.setRole('LEADER', this.self);
    this.contact.clear();
    for (const id of this.roster) this.contact.set(id, now);
    this.inflight = null;
    this.nextTick = now;
    this.lastBeat = -Infinity;
    this.needAuthority = true;
    this.ev.log?.('leader term ' + this.d.term);
  }
  /** Propose the next tick from the latest accepted head (which may be uncommitted). */
  private async proposeTick(now: number) {
    this.busy = true;
    try {
      const base = this.d.accepted.head;
      const hash = await this.machine.advance(base);
      if (this.role !== 'LEADER') return;
      const next: Head = { seq: base.seq + 1, tick: base.tick + 1, hash, roster: base.roster };
      await this.acceptOwn(next, 'tick', now);
    } finally {
      this.busy = false;
    }
  }
  private async proposeAuthority(now: number) {
    this.busy = true;
    try {
      const base = this.d.accepted.head;
      const hash = await this.machine.authority(base, this.self);
      if (this.role !== 'LEADER') return;
      this.needAuthority = false;
      await this.acceptOwn({ seq: base.seq + 1, tick: base.tick, hash, roster: base.roster }, 'authority', now);
    } finally {
      this.busy = false;
    }
  }
  /** Leader: propose a roster change (one voter added or removed). */
  proposeRoster(to: string[], now: number) {
    return this.run(async () => {
      if (this.role !== 'LEADER' || this.inflight || this.busy) throw Error('Not ready to change the roster');
      const base = this.d.accepted.head;
      if (!sameHead(base, this.d.committed)) throw Error('Wait for the pending tick to commit');
      if (!rosterStep(base.roster, to)) throw Error('Add or remove exactly one voter');
      await this.acceptOwn({ seq: base.seq + 1, tick: base.tick, hash: base.hash, roster: to }, 'roster', now);
    });
  }
  private async acceptOwn(next: Head, kind: Kind, now: number) {
    const base = this.d.accepted.head;
    this.d.accepted = { head: next, term: this.d.term };
    await this.save();
    if (this.role !== 'LEADER') return;
    this.inflight = { head: next, base, kind, acks: new Set([this.self]), sent: now };
    this.broadcastAppend();
    this.lastBeat = now;
    await this.maybeCommit(now);
  }
  private appendFor(): Extract<Msg, { t: 'APPEND' }> {
    const f = this.inflight;
    return { t: 'APPEND', term: this.d.term, commit: this.d.committed, base: f?.base ?? this.d.accepted.head, next: f?.head ?? null, kind: f?.kind ?? null, paused: this.d.paused };
  }
  private broadcastAppend() {
    const m = this.appendFor();
    for (const id of this.targets()) this.net.send(id, m);
  }
  /** Voters removed by a committed roster change, still told until they learn it. */
  private departed = new Map<string, number>();
  private clock = 0;
  private targets() {
    const all = new Set(this.roster);
    for (const [id, until] of this.departed) if (until > this.clock) all.add(id);
    else this.departed.delete(id);
    if (this.inflight) for (const id of this.inflight.head.roster) all.add(id);
    all.delete(this.self);
    return [...all];
  }
  private async maybeCommit(now: number) {
    const f = this.inflight;
    if (!f || this.role !== 'LEADER') return;
    const old = this.d.committed.roster,
      neu = f.head.roster;
    const okOld = old.filter((id) => f.acks.has(id)).length >= majority(old.length);
    const okNew = neu.filter((id) => f.acks.has(id)).length >= majority(neu.length);
    if (!okOld || !okNew) return;
    this.inflight = null;
    await this.commit(f.head, now);
  }
  private async commit(h: Head, now: number) {
    for (const id of this.d.committed.roster) if (!h.roster.includes(id) && id !== this.self) this.departed.set(id, now + 15000);
    this.clock = now;
    this.d.committed = h;
    await this.save();
    this.stats.commits++;
    this.ev.committed?.(h, this.d.term);
    this.nextTick = now + this.timing.tickMs;
    // Tell followers at once (they learn the commit point from APPEND).
    this.lastBeat = now;
    for (const id of this.targets()) this.net.send(id, { t: 'APPEND', term: this.d.term, commit: h, base: h, next: null, kind: null, paused: this.d.paused });
    if (!h.roster.includes(this.self)) {
      this.ev.log?.('removed from the roster: stepping down');
      await this.becomeFollower(this.d.term, null, now);
      this.setRole('NON_VOTER', null);
    }
  }

  /** Network input from an authenticated peer `from`. */
  receive(from: string, m: Msg, now: number) {
    return this.run(() => this.onMessage(from, m, now));
  }
  private async onMessage(from: string, m: Msg, now: number) {
    // Only roster members (current or in the pending change) take part.
    // A voter being added learns of it from the leader's roster proposal.
    const pendingRoster = this.inflight?.head.roster ?? [];
    const joining = m.t === 'APPEND' && !this.isVoter && !!m.next?.roster.includes(this.self) && m.base.roster.includes(from);
    if (!this.roster.includes(from) && !pendingRoster.includes(from) && !joining) return;
    switch (m.t) {
      case 'PRE_VOTE_REQ': {
        const live = this.role === 'LEADER' || now - this.heardLeader < this.timing.electionMs;
        const granted = !live && this.canVote() && m.term > this.d.term && this.roster.includes(from) && atLeast(m.last, this.d.accepted);
        this.net.send(from, { t: 'PRE_VOTE', term: m.term, granted });
        return;
      }
      case 'PRE_VOTE': {
        if (!this.preVotes || m.term !== this.preTerm || !m.granted || this.role === 'LEADER') return;
        this.preVotes.add(from);
        if (this.preVotes.size >= majority(this.roster.length)) {
          this.preVotes = null;
          await this.campaign(now, false);
        }
        return;
      }
      case 'VOTE_REQ': {
        const live = this.role === 'LEADER' || now - this.heardLeader < this.timing.electionMs;
        if (live && !m.transfer && m.term > this.d.term) {
          // Leader stickiness: a disruptive or partitioned candidate cannot
          // depose a leader this voter still hears.
          this.stats.votesRefused++;
          this.net.send(from, { t: 'VOTE', term: this.d.term, granted: false });
          return;
        }
        if (m.term > this.d.term) await this.becomeFollower(m.term, null, now);
        const grant =
          m.term === this.d.term &&
          this.canVote() &&
          (this.d.votedFor === null || this.d.votedFor === from) &&
          this.roster.includes(from) &&
          atLeast(m.last, this.d.accepted);
        if (grant) {
          this.d.votedFor = from;
          await this.save();
          this.resetElection(now);
          this.stats.votesGranted++;
        } else this.stats.votesRefused++;
        this.net.send(from, { t: 'VOTE', term: this.d.term, granted: grant });
        return;
      }
      case 'VOTE': {
        if (m.term > this.d.term) return this.becomeFollower(m.term, null, now);
        if (this.role !== 'CANDIDATE' || m.term !== this.d.term || !m.granted) return;
        this.votes.add(from);
        if (this.votes.size >= majority(this.roster.length)) this.win(now);
        return;
      }
      case 'TIMEOUT_NOW': {
        if (m.term !== this.d.term || from !== this.leader || !this.isVoter || !this.eligible()) return;
        this.heardLeader = -Infinity;
        await this.campaign(now, true);
        return;
      }
      case 'APPEND':
        return this.onAppend(from, m, now);
      case 'ACK': {
        if (m.term > this.d.term) return this.becomeFollower(m.term, null, now);
        if (this.role !== 'LEADER' || m.term !== this.d.term) return;
        this.contact.set(from, now);
        this.clock = now;
        if (this.departed.has(from) && m.ok && !m.head.roster.includes(from) && m.head.seq >= this.d.committed.seq) this.departed.delete(from);
        const f = this.inflight;
        if (m.ok && f && sameHead(m.head, f.head)) {
          f.acks.add(from);
          await this.maybeCommit(now);
        } else if (!m.ok && m.need !== 'none') {
          // Missing base: send the proposal's base; replay mismatch: send the
          // committed head (the replica then holds the next proposal's base).
          const target = m.need === 'base' && f ? f.base : this.d.committed;
          if (m.need === 'replay') this.stats.replayMismatches++;
          this.stats.installs++;
          this.ev.install?.(from, target, this.d.term, m.need);
        }
        if (this.transferTo?.id === from && m.ok && sameHead(m.head, this.d.committed) && !this.inflight)
          this.net.send(from, { t: 'TIMEOUT_NOW', term: this.d.term });
        return;
      }
    }
  }
  private async onAppend(from: string, m: Extract<Msg, { t: 'APPEND' }>, now: number) {
    if (m.term < this.d.term) {
      this.stats.refusedAppends++;
      this.net.send(from, { t: 'ACK', term: this.d.term, head: this.d.accepted.head, ok: false, need: 'none' });
      return;
    }
    if (m.term > this.d.term || this.role !== 'FOLLOWER' || this.leader !== from) await this.becomeFollower(m.term, from, now);
    this.heardLeader = now;
    this.resetElection(now);
    if (this.d.paused !== m.paused) {
      this.d.paused = m.paused;
      await this.save();
    }
    // Catch up by deterministic replay when a few ticks behind.
    await this.catchUp(m.base, m.term);
    // Learn the commit point when this voter holds that head.
    if (m.commit.seq > this.d.committed.seq && (sameHead(m.commit, this.d.accepted.head) || this.machine.has(m.commit))) {
      // A newer accepted head (the proposal in flight) stays accepted.
      if (!sameHead(m.commit, this.d.accepted.head) && m.commit.seq >= this.d.accepted.head.seq) this.d.accepted = { head: m.commit, term: m.term };
      this.d.committed = m.commit;
      await this.save();
      this.ev.committed?.(m.commit, m.term);
      if (this.role === 'FOLLOWER' && !this.isVoter) this.setRole('NON_VOTER', from);
      else if (this.role === 'NON_VOTER' && this.isVoter) {
        this.setRole('FOLLOWER', from);
        this.resetElection(now);
      }
    }
    if (!m.next || !m.kind) {
      this.net.send(from, { t: 'ACK', term: this.d.term, head: this.d.accepted.head, ok: true, need: 'none' });
      return;
    }
    if (sameHead(this.d.accepted.head, m.next)) {
      this.net.send(from, { t: 'ACK', term: this.d.term, head: m.next, ok: true, need: 'none' });
      return;
    }
    // The base must be held: the accepted head, or an older committed head
    // (an uncommitted accepted head of a deposed leader is discarded).
    if (!sameHead(this.d.accepted.head, m.base) && !this.machine.has(m.base)) {
      this.net.send(from, { t: 'ACK', term: this.d.term, head: this.d.accepted.head, ok: false, need: 'base' });
      return;
    }
    if (m.kind === 'authority') {
      if (m.next.tick !== m.base.tick || m.next.seq !== m.base.seq + 1 || m.next.roster.join() !== m.base.roster.join()) {
        this.stats.refusedAppends++;
        return;
      }
      const hash = await this.machine.authority(m.base, from);
      if (hash !== m.next.hash) {
        this.stats.replayMismatches++;
        this.net.send(from, { t: 'ACK', term: this.d.term, head: this.d.accepted.head, ok: false, need: 'replay' });
        return;
      }
    } else if (m.kind === 'roster') {
      if (m.next.tick !== m.base.tick || m.next.hash !== m.base.hash || m.next.seq !== m.base.seq + 1 || !rosterStep(m.base.roster, m.next.roster)) {
        this.stats.refusedAppends++;
        return;
      }
    } else {
      if (m.next.seq !== m.base.seq + 1 || m.next.tick !== m.base.tick + 1 || m.next.roster.join() !== m.base.roster.join()) {
        this.stats.refusedAppends++;
        return;
      }
      const hash = await this.machine.advance(m.base);
      if (hash !== m.next.hash) {
        this.stats.replayMismatches++;
        this.net.send(from, { t: 'ACK', term: this.d.term, head: this.d.accepted.head, ok: false, need: 'replay' });
        return;
      }
    }
    if (m.term !== this.d.term) return;
    this.d.accepted = { head: m.next, term: m.term };
    await this.save();
    this.net.send(from, { t: 'ACK', term: this.d.term, head: m.next, ok: true, need: 'none' });
  }
  /**
   * Replay up to `maxCatchUp` ticks from the accepted head to reach `target`
   * (same roster, ticks only). On an identical hash the voter now holds
   * `target`; otherwise it asks the leader for the state.
   */
  private async catchUp(target: Head, term: number) {
    const from = this.d.accepted.head;
    if (this.machine.has(target) || sameHead(from, target)) return;
    const gap = target.tick - from.tick;
    if (gap < 1 || gap > Consensus.maxCatchUp || target.seq - from.seq !== gap || target.roster.join() !== from.roster.join() || !this.machine.has(from)) return;
    let cur = from;
    for (let i = 0; i < gap; i++) {
      const hash = await this.machine.advance(cur);
      cur = { seq: cur.seq + 1, tick: cur.tick + 1, hash, roster: cur.roster };
    }
    if (cur.hash === target.hash && term === this.d.term) {
      this.d.accepted = { head: target, term };
      await this.save();
    }
  }
  static maxCatchUp = 8;
  /** Follower: the leader's full state of `head` was installed and verified (after `install`). */
  installed(head: Head, term: number, now: number) {
    return this.run(async () => {
      if (term !== this.d.term || this.role === 'LEADER') return;
      this.stats.installs++;
      if (head.seq >= this.d.accepted.head.seq || !this.machine.has(this.d.accepted.head)) {
        this.d.accepted = { head, term };
        await this.save();
      }
      this.resetElection(now);
    });
  }
  /** Leader: graceful handover to a caught-up voter. */
  transfer(to: string, now: number) {
    return this.run(async () => {
      if (this.role !== 'LEADER' || !this.roster.includes(to) || to === this.self) throw Error('Transfer needs a leader and another voter');
      this.transferTo = { id: to, at: now };
      this.ev.log?.('transfer to ' + to + ' requested');
    });
  }
  /** Leader: pause or resume the world (replicated in APPEND). */
  setPaused(paused: boolean) {
    return this.run(async () => {
      if (this.role !== 'LEADER') throw Error('Only the primary host pauses the world');
      this.d.paused = paused;
      await this.save();
      this.broadcastAppend();
    });
  }
  /** Voluntary stop (graceful shutdown): stop leading, keep durable state. */
  stepDown(now: number) {
    return this.run(async () => {
      if (this.role === 'LEADER') await this.becomeFollower(this.d.term, null, now);
      this.electionAt = Infinity;
    });
  }
}
