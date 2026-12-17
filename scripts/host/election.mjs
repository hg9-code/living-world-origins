import { requireOk } from './store.mjs';
import { randomUUID } from 'node:crypto';
export const members = ['A', 'B', 'W'];
export const ttl = 2200;
export class HostAuthorityTransfer {
  static apply(s, target, manual) {
    requireOk(['A', 'B'].includes(target) && target !== s.leader && !s.pending);
    return {
      ...s,
      term: s.term + 1,
      leader: null,
      boot: null,
      pending: { target, manual, hash: s.snapshot.hash, started: Date.now() },
    };
  }
}
// Single durable sequencer. A heartbeat never grants a write token.
export class HostElectionIntegration {
  live = new Map();
  votes = new Set();
  candidate = null;
  constructor(store, engine, now = () => performance.now()) {
    this.store = store;
    this.engine = engine;
    this.now = now;
    this.round = randomUUID();
  }
  get state() {
    return this.store.current;
  }
  active(id) {
    const e = this.live.get(id);
    return e && this.now() - e.time < ttl ? e : null;
  }
  get quorum() {
    return members.filter((id) => this.active(id)).length >= 2;
  }
  authorized(id, boot, term) {
    const s = this.state;
    return !!(
      s.leader === id &&
      s.boot === boot &&
      s.term === term &&
      this.active(id)?.boot === boot &&
      this.quorum
    );
  }
  reset() {
    this.round = randomUUID();
    this.votes.clear();
    this.candidate = null;
  }
  fence() {
    const s = this.state;
    if (s.leader && !this.authorized(s.leader, s.boot, s.term)) {
      this.store.save({ ...s, leader: null, boot: null, term: s.term + 1 });
      this.reset();
    }
  }
  async beat(id, m) {
    requireOk(
      members.includes(id) &&
        typeof m.boot === 'string' &&
        /^[a-f0-9-]{36}$/.test(m.boot),
    );
    this.fence();
    const existing = this.active(id);
    requireOk(!existing || existing.boot === m.boot, 'Seat occupied');
    if (!existing) this.votes.delete(id);
    this.live.set(id, {
      boot: m.boot,
      time: this.now(),
      hash: m.hash,
      manual: m.manual,
    });
    const s = this.state;
    if (!s.leader && this.quorum) {
      const eligible = (x) => {
        const peer = this.active(x);
        return (
          peer &&
          peer.hash === s.snapshot.hash &&
          (!s.pending ||
            (s.pending.target === x &&
              (!s.pending.manual || peer.manual === s.snapshot.hash)))
        );
      };
      const target = ['A', 'B'].find(eligible);
      const boot = this.active(target)?.boot;
      if (!target || target !== this.candidate || this.candidateBoot !== boot) {
        this.reset();
        this.candidate = target;
        this.candidateBoot = boot;
      }
      if (target && m.round === this.round && m.vote === target)
        this.votes.add(id);
      if (
        target &&
        this.votes.has(target) &&
        [...this.votes].filter((x) => this.active(x)).length >= 2
      ) {
        const snapshot = await this.engine.transfer(s.snapshot, boot);
        requireOk(this.quorum && eligible(target));
        this.store.save({
          ...s,
          leader: target,
          term: s.term + 1,
          boot,
          snapshot,
          pending: null,
          lastHandoff: s.pending ? Date.now() - s.pending.started : null,
        });
        this.reset();
      }
    }
    return this.reply(id, m.hash);
  }
  reply(id, known) {
    const { snapshot, ...meta } = this.state;
    return {
      ...meta,
      quorum: this.quorum,
      round: this.round,
      candidate: this.candidate,
      hash: snapshot.hash,
      snapshot: id !== 'W' && known !== snapshot.hash ? snapshot : undefined,
    };
  }
  async request(id, m) {
    if (m.op === 'beat') return this.beat(id, m);
    this.fence();
    const s = this.state;
    if (m.op === 'cancel') {
      requireOk(
        s.pending &&
          this.quorum &&
          this.active(id)?.boot === m.boot &&
          id !== s.pending.target &&
          id !== 'W' &&
          m.term === s.term,
      );
      this.store.save({ ...s, pending: null, term: s.term + 1 });
      this.reset();
      return this.reply(id, m.hash);
    }
    requireOk(
      this.authorized(id, m.boot, m.term) && m.hash === s.snapshot.hash,
      'Fenced',
    );
    if (m.op === 'commit') {
      // Replay verified work. Never accept arbitrary private or safety state.
      const next = await this.engine.advance(s.snapshot);
      requireOk(
        !s.paused &&
          next.hash === m.next &&
          this.authorized(id, m.boot, m.term),
      );
      this.store.save({ ...s, snapshot: next });
    } else if (m.op === 'migrate') {
      requireOk(m.manual === true || this.active(m.target));
      this.store.save(
        HostAuthorityTransfer.apply(s, m.target, m.manual === true),
      );
      this.reset();
    } else if (['pause', 'resume'].includes(m.op)) {
      this.store.save({ ...s, paused: m.op === 'pause' });
    } else throw Error('Unknown action');
    return this.reply(id, m.next ?? m.hash);
  }
}
