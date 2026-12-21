import { randomUUID } from 'node:crypto';
import { WorldSnapshotTransfer, requireOk } from './store.mjs';
export class CommittedStateReplication {
  constructor(store, engine) {
    this.store = store;
    this.engine = engine;
  }
  async install(response, proposal) {
    const snapshot =
      response.snapshot ?? proposal ?? this.store?.current?.snapshot;
    if (!this.store) return;
    requireOk(snapshot?.hash === response.hash, 'Missing committed frame');
    if (
      this.store.current?.snapshot.hash === snapshot.hash &&
      this.store.current.term === response.term &&
      this.store.current.paused === response.paused
    )
      return;
    // warm = restore and validate, then the next tick's read-only sense
    // queries (S2R): a standby that is elected steps warm, not cold.
    if (this.engine.warm) this.warmMs = Math.round(await this.engine.warm(snapshot));
    else await this.engine.restore(snapshot);
    this.store.save({ snapshot, term: response.term, paused: response.paused });
  }
}
export class HostMigrationManager {
  constructor(host) {
    this.host = host;
  }
  async migrate(target, manual) {
    const h = this.host;
    requireOk(h.isLeader, 'Standby');
    if (manual) WorldSnapshotTransfer.export(h.file, h.store.current.snapshot);
    await h.exchange({ op: 'migrate', target, manual });
  }
}
export class StandbySimulationHost {
  boot = randomUUID();
  bytes = 0;
  transferMs = 0;
  ready = false;
  constructor(config) {
    Object.assign(this, config);
    this.replication = new CommittedStateReplication(this.store, this.engine);
    this.migration = new HostMigrationManager(this);
  }
  get isLeader() {
    return (
      this.ready &&
      this.remote?.leader === this.id &&
      this.remote.boot === this.boot &&
      this.remote.quorum
    );
  }
  async exchange(command, proposal) {
    const prev = this.remote;
    const body = JSON.stringify({
      ...command,
      protocol: 2,
      seat: this.id,
      boot: this.boot,
      term: prev?.term,
      round: prev?.round,
      vote: prev?.candidate,
      hash: this.store?.current?.snapshot.hash,
      manual: command.op === 'beat' ? this.manual : command.manual,
    });
    const start = performance.now();
    this.ready = false;
    const res = await fetch(this.url + '/member', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + this.key },
      body,
      signal: AbortSignal.timeout(1500),
      redirect: 'error',
    });
    requireOk(res.ok, 'Coordinator refused ' + command.op);
    const chunks = [];
    let size = 0;
    for await (const part of res.body) {
      size += part.byteLength;
      requireOk(size <= 150000, 'Oversized coordinator response');
      chunks.push(part);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    this.bytes += Buffer.byteLength(body) + Buffer.byteLength(raw);
    const next = JSON.parse(raw);
    if (next.snapshot) this.transferMs = performance.now() - start;
    if (this.imported) {
      requireOk(
        next.hash === this.imported.hash &&
          next.pending?.manual &&
          next.pending.target === this.id,
        'Transfer file is not the pending commit',
      );
      next.snapshot = this.imported;
    }
    await this.replication.install(next, proposal);
    this.imported = null;
    this.remote = next;
    this.ready = true;
  }
  async pulse() {
    await this.exchange({ op: 'beat' });
    if (this.isLeader && !this.remote.paused) {
      const proposal = await this.engine.advance(this.store.current.snapshot);
      await this.exchange({ op: 'commit', next: proposal.hash }, proposal);
    }
  }
}
