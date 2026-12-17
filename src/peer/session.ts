import { Compute, compatible, experiences, type Result } from './jobs';
import { Transfer, digest, id, type Caps, type Packet } from './wire';
import { PeerNetwork } from './network';
import { pinned } from '../workers/protocol';
import { decode } from '../workers/models';
import { IndexedStore } from '../workers/storage';
type Job = {
  id: string;
  episodes: number;
  start: number;
  accepted: boolean;
  done: number;
  result?: { steps: number; hash: string };
  scores?: number[];
};
export class Session {
  net?: PeerNetwork;
  caps?: Caps;
  job?: Job;
  lastEpisodes = 32;
  transfer?: Transfer;
  replica = '';
  offered = false;
  requested = false;
  verified?: Result;
  compute: Compute;
  train = false;
  share = false;
  private seen = new Set<string>();
  private lastRequest = 0;
  private report = '';
  private verifying = false;
  private local = false;
  private deadline = 0;
  constructor(
    base: string,
    readonly log: (s: string) => void,
  ) {
    this.compute = new Compute(base);
  }
  connect(host: boolean, session: string) {
    this.net?.close();
    this.report = '';
    this.train = this.share = false;
    this.caps = undefined;
    this.seen.clear();
    this.lastRequest = 0;
    const net = (this.net = new PeerNetwork(
      host,
      session,
      (p) => this.receive(p),
      (reason) => {
        this.train = this.share = false;
        this.caps = undefined;
        this.requested = this.offered = false;
        this.transfer = undefined;
        this.deadline = 0;
        if (this.job && !this.local) this.cancel(false);
        this.log(reason);
      },
    ));
    return net;
  }
  setTraining(enabled: boolean) {
    if (!this.caps || this.net?.state !== 'open' || this.net.host) return;
    this.train = enabled;
    if (!enabled && !this.local) this.cancel();
    this.advertise();
  }
  advertise() {
    if (this.net?.wire.remote)
      this.net.send('CAPABILITIES', {
        train: this.train,
        share: this.share,
        slots: 1,
        algorithm: 'tabular-q-v1',
        base: pinned,
      });
  }
  tick() {
    if (this.job && Date.now() - this.job.start > 60000) {
      this.cancel();
      this.log('Job timeout');
    }
    if (
      (this.transfer && Date.now() - this.transfer.start > 15000) ||
      (this.deadline && Date.now() > this.deadline)
    )
      this.net?.close('Transfer timeout');
  }
  cancel(notify = true) {
    if (!this.job) return;
    if (notify && !this.local && this.net?.state === 'open')
      this.net.send('CANCEL', this.job.id);
    this.compute.pool.terminate();
    this.job = undefined;
    this.verifying = false;
    if (this.transfer?.header.kind === 'CANDIDATE') this.transfer = undefined;
    this.log('Interrupted • retry from Q1');
  }
  start(episodes: number, local = false) {
    if (![32, 256].includes(episodes)) throw Error('Invalid job size');
    if (this.job || this.transfer) throw Error('Busy');
    if (!local && (!this.net?.host || !this.caps?.train))
      throw Error('Connect a willing helper');
    this.local = local;
    const job = (this.job = {
      id: id(),
      episodes,
      start: Date.now(),
      accepted: local,
      done: 0,
    });
    this.log(local ? 'Local training' : 'Assigned ' + episodes);
    if (local) void this.execute(job);
    else {
      this.lastEpisodes = episodes;
      this.net!.send('REQUEST', { job: job.id, episodes, base: pinned });
    }
  }
  private async execute(job: Job) {
    const net = this.net;
    try {
      let last = 0;
      const r = await this.compute.run(job.episodes, (done) => {
        if (this.job !== job) return;
        job.done = done;
        if (!this.local && Date.now() - last > 300) {
          last = Date.now();
          net!.send('PROGRESS', { job: job.id, done });
        }
      });
      if (this.job !== job) return;
      this.metrics(r);
      if (!this.local) {
        net!.send('RESULT', {
          job: job.id,
          steps: r.steps,
          hash: r.review.hash,
        });
        net!.send('EVALUATION', {
          job: job.id,
          passed: r.review.passed,
          success: r.review.candidate.success,
        });
        await this.sendFile('CANDIDATE', r.text, job.id);
      }
      if (this.job === job) this.job = undefined;
    } catch {
      if (this.job === job) {
        this.cancel();
        this.log('Training failed');
      }
    }
  }
  private metrics(r: Result) {
    this.log(
      'Updates ' +
        r.steps +
        ' in ' +
        Math.round(r.elapsed) +
        ' ms • ' +
        Math.round((1000 * r.steps) / r.elapsed) +
        '/s • worker ' +
        Math.round(r.util * 100) +
        '%',
    );
  }
  async sendFile(
    kind: 'EXPERIENCE' | 'CANDIDATE' | 'CHECKPOINT',
    text: string,
    job: string = id(),
  ) {
    const net = this.net;
    if (!net || net.state !== 'open' || text.length > 100000)
      throw Error('Transfer unavailable');
    const hash = await digest(text);
    if (
      net !== this.net ||
      net.state !== 'open' ||
      (kind === 'CANDIDATE' && job !== this.job?.id)
    )
      return;
    if (
      kind === 'EXPERIENCE' &&
      (!this.share || !this.caps?.share || !net.host)
    )
      throw Error('Both peers must enable sharing');
    net.send(kind, { job, bytes: text.length, hash });
    for (let offset = 0; offset < text.length; offset += 4096)
      net.send('CHUNK', {
        job,
        offset,
        data: text.slice(offset, offset + 4096),
      });
  }
  request() {
    if (!this.offered || this.requested)
      throw Error('Wait for a checkpoint offer');
    this.requested = true;
    this.deadline = Date.now() + 15000;
    this.net!.send('GET', pinned);
  }
  async persist(replica: boolean) {
    const text = replica ? this.replica : this.verified?.text;
    if (!text || (!replica && !this.verified?.review.passed))
      throw Error('No eligible model');
    const store = new IndexedStore(),
      slot = replica ? 'replica' : 'peer';
    await store.write(slot, text, replica ? undefined : this.verified?.review);
    if ((await store.read(slot)) !== text) throw Error('Readback failed');
    this.log(
      replica
        ? 'Replica saved and verified'
        : 'Reviewed candidate saved • inactive',
    );
  }
  private async receive(p: Packet) {
    const n = this.net!,
      j = this.job;
    const require = (v: unknown) => {
      if (!v) throw Error('Unexpected state');
    };
    switch (p.kind) {
      case 'HELLO':
        require(p.payload === (n.host ? 'helper' : 'host'));
        this.advertise();
        return;
      case 'CAPABILITIES':
        this.caps = p.payload;
        this.log('Capabilities received');
        return;
      case 'REQUEST': {
        const { job, episodes } = p.payload;
        require(!n.host && !this.seen.has(job) && this.seen.size < 32);
        this.seen.add(job);
        if (
          !this.caps ||
          j ||
          !this.train ||
          Date.now() - this.lastRequest < 2000 ||
          document.hidden
        ) {
          n.send('REJECT', job);
          return;
        }
        this.lastRequest = Date.now();
        this.local = false;
        this.job = {
          id: job,
          episodes,
          start: Date.now(),
          accepted: true,
          done: 0,
        };
        n.send('ACCEPT', job);
        this.log('Accepted ' + episodes);
        void this.execute(this.job);
        return;
      }
      case 'CANCEL':
        if (!this.local && j?.id === p.payload) this.cancel(false);
        return;
      case 'REJECT':
      case 'ACCEPT':
        require(n.host && !this.local && j?.id === p.payload && !j.accepted);
        if (p.kind === 'REJECT') {
          this.job = undefined;
          this.log('Job rejected');
        } else j!.accepted = true;
        return;
      case 'PROGRESS':
      case 'RESULT':
      case 'EVALUATION':
        require(n.host && !this.local && j?.id === p.payload.job && j.accepted);
        if (p.kind === 'PROGRESS') {
          require(
            !j!.result &&
              p.payload.done >= j!.done &&
              p.payload.done <= j!.episodes,
          );
          j!.done = p.payload.done;
        }
        if (p.kind === 'RESULT') {
          require(!j!.result);
          j!.result = p.payload;
        }
        if (p.kind === 'EVALUATION') {
          require(j!.result && !j!.scores);
          j!.scores = p.payload.success;
        }
        return;
      case 'OFFER':
        this.offered = true;
        this.log('Q1 offered');
        return;
      case 'GET':
        require(this.report === n.wire.session);
        this.report = '';
        await this.sendFile('CHECKPOINT', this.compute.base);
        return;
      case 'CANDIDATE':
      case 'CHECKPOINT':
      case 'EXPERIENCE':
        require(!this.transfer);
        if (p.kind === 'CHECKPOINT') require(this.requested);
        if (p.kind === 'EXPERIENCE')
          require(!n.host && this.share && this.caps?.share);
        if (p.kind === 'CANDIDATE')
          require(
            n.host &&
              !this.local &&
              !this.verifying &&
              j?.id === p.payload.job &&
              j.scores,
          );
        this.transfer = new Transfer(p);
        return;
      case 'CHUNK': {
        const t = this.transfer!;
        const text = await t.add(p.payload);
        if (!text || n !== this.net || this.transfer !== t) return;
        this.transfer = undefined;
        this.log(
          t.header.kind +
            ' ' +
            text.length +
            ' bytes in ' +
            (Date.now() - t.start) +
            ' ms',
        );
        if (t.header.kind === 'EXPERIENCE') {
          require(this.share);
          this.log('Validated transitions ' + experiences(text));
          return;
        }
        if (t.header.kind === 'CHECKPOINT') {
          require(
            text === this.compute.base && (await decode(text)).id === pinned,
          );
          this.requested = this.offered = false;
          this.deadline = 0;
          this.replica = text;
          this.log('Replica verified');
          return;
        }
        require(j && this.job === j && p.payload.job === j.id);
        await compatible(text, j!.episodes, j!.result!.steps, j!.result!.hash);
        if (j !== this.job) return;
        this.log('Returned in ' + (Date.now() - j!.start) + ' ms • verifying');
        this.verifying = true;
        void this.verify(j!, text);
        return;
      }
      case 'ERROR':
        this.log('Remote error');
        return;
      default:
        throw Error('Unexpected packet');
    }
  }
  private async verify(j: Job, text: string) {
    try {
      const r = await this.compute.run(j.episodes, () => {});
      if (j !== this.job) return;
      if (
        text !== r.text ||
        JSON.stringify(j.scores) !== JSON.stringify(r.review.candidate.success)
      )
        throw Error('Replay mismatch');
      this.verifying = false;
      this.verified = r;
      this.job = undefined;
      this.log(
        'Verified candidate ' +
          r.review.hash.slice(0, 10) +
          ' • ' +
          (r.review.passed ? 'passed • inactive' : 'rejected') +
          ' • ' +
          r.review.candidate.success.join(' / ') +
          ' • violations ' +
          r.review.candidate.violations,
      );
    } catch {
      if (j === this.job) this.net?.close('Verification failed');
    }
  }
  offer() {
    if (!this.caps || !this.net) throw Error('Connect first');
    this.report = this.net.wire.session;
    this.net.send('OFFER', pinned);
  }
}
