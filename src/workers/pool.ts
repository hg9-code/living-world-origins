import {
  envelope,
  transfers,
  validate,
  type Jobs,
  type Kind,
  type Role,
  type Envelope,
} from './protocol';
export type State =
  'initialising' | 'idle' | 'busy' | 'paused' | 'failed' | 'terminated';
export type Port = {
  post: (packet: Envelope, list: ArrayBuffer[]) => void;
  close: () => void;
};
export type Factory = (
  role: Role,
  receive: (packet: unknown) => void,
  failed: (error: Error) => void,
) => Port;
type Pending = {
  packet: Envelope;
  resolve: (output: never) => void;
  reject: (e: Error) => void;
  timeout: number;
};
export class WorkerManager {
  state: State = 'initialising';
  generation = 0;
  lastMs = 0;
  overhead = 0;
  jobs = 0;
  #seq = 0;
  #port?: Port;
  #queue: Pending[] = [];
  #current?: Pending;
  #start = 0;
  #used = 0;
  #paused = false;
  #born = performance.now();
  #timer?: ReturnType<typeof setTimeout>;
  constructor(
    readonly id: number,
    readonly role: Role,
    private factory: Factory,
    private limit = 4,
  ) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 64)
      throw Error('Queue limit');
    this.#spawn();
  }
  get depth() {
    return this.#queue.length + (this.#current ? 1 : 0);
  }
  get utilization() {
    return Math.min(
      1,
      this.#used / Math.max(1, performance.now() - this.#born),
    );
  }
  #spawn() {
    const g = ++this.generation;
    this.state = 'initialising';
    this.#paused = false;
    this.#port = this.factory(
      this.role,
      (p) => {
        if (g === this.generation) this.#receive(p);
      },
      (e) => {
        if (g === this.generation) this.#fail(e);
      },
    );
  }
  ready() {
    return this.run('ping', null);
  }
  run<K extends Kind>(
    kind: K,
    payload: Jobs[K][0],
    job = 1,
    timeout = 15000,
  ): Promise<Jobs[K][1]> {
    return new Promise((resolve, reject) => {
      if (this.state === 'terminated' || this.state === 'failed')
        throw Error('Worker unavailable');
      if (this.depth >= this.limit) throw Error('Backpressure');
      if (
        this.state === 'paused' &&
        kind !== 'resume' &&
        kind !== 'checkpoint' &&
        kind !== 'stop' &&
        kind !== 'restore' &&
        kind !== 'evaluate' &&
        kind !== 'ping'
      )
        throw Error('Paused');
      if (!Number.isFinite(timeout) || timeout < 1)
        throw Error('Invalid timeout');
      const packet = envelope(this.id, ++this.#seq, job, kind, payload);
      validate(packet, this.role, true);
      this.#queue.push({ packet, resolve, reject, timeout });
      this.#next();
    });
  }
  #next() {
    if (this.#current || !this.#queue.length) return;
    const p = (this.#current = this.#queue.shift()!);
    this.state = 'busy';
    this.#timer = setTimeout(
      () => this.#fail(Error('Worker timeout')),
      p.timeout,
    );
    this.#start = performance.now();
    try {
      this.#port!.post(p.packet, transfers(p.packet.payload));
    } catch (e) {
      this.#fail(Error(String(e)));
    }
  }
  #receive(value: unknown) {
    const current = this.#current;
    if (!current) return;
    try {
      validate(value, this.role, false);
      const p = current.packet;
      if (
        value.worker !== this.id ||
        value.id !== p.id ||
        value.job !== p.job ||
        value.kind !== p.kind
      )
        throw Error('Correlation mismatch');
      clearTimeout(this.#timer);
      this.#current = undefined;
      this.jobs++;
      this.lastMs = value.ms;
      this.#used += value.ms;
      this.overhead = Math.max(0, performance.now() - this.#start - value.ms);
      if (
        value.type === 'result' &&
        value.payload &&
        typeof value.payload === 'object' &&
        'stage' in value.payload
      )
        this.#paused = value.payload.stage === 'paused';
      this.state = this.#paused ? 'paused' : 'idle';
      if (value.type === 'error') current.reject(Error(String(value.payload)));
      else current.resolve(value.payload as never);
      this.#next();
    } catch (e) {
      this.#fail(Error(String(e)));
    }
  }
  #fail(error: Error) {
    if (this.state === 'terminated' || this.state === 'failed') return;
    this.state = 'failed';
    clearTimeout(this.#timer);
    this.#port?.close();
    this.#current?.reject(error);
    this.#current = undefined;
    this.#queue.splice(0).forEach((p) => p.reject(error));
  }
  cancel(job: number) {
    this.#queue = this.#queue.filter((p) => {
      if (p.packet.job !== job) return true;
      p.reject(Error('Cancelled'));
      return false;
    });
    if (this.#current?.packet.job === job) this.#fail(Error('Cancelled'));
  }
  async recover() {
    if (this.state !== 'failed') throw Error('Recovery requires failed worker');
    this.#spawn();
    await this.ready();
  }
  terminate() {
    this.#fail(Error('Terminated'));
    this.state = 'terminated';
  }
}
export class WorkerPool {
  #seq = 0;
  #workers = new Set<WorkerManager>();
  constructor(
    private factory: Factory,
    readonly limit: number,
  ) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 8)
      throw Error('Worker limit');
  }
  list() {
    return [...this.#workers].filter((w) => w.state !== 'terminated');
  }
  create(role: Role) {
    for (const w of this.#workers)
      if (w.state === 'terminated') this.#workers.delete(w);
    if (this.#workers.size >= this.limit) throw Error('Worker limit');
    const worker = new WorkerManager(++this.#seq, role, this.factory);
    this.#workers.add(worker);
    return worker;
  }
  terminate() {
    this.list().forEach((w) => w.terminate());
    this.#workers.clear();
  }
}
