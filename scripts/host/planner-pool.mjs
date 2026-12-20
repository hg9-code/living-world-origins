// Worker-thread voyage planner for the Dedicated Host (vessels-2, M2R).
// Implements the `PlanExecutor` interface of src/transport/planner.ts:
// requests are queued by (due tick, id), run in a bounded pool of worker
// threads, and finished results wait until the host's tick reads them
// (`resolvePlans` accepts them only for the vessel state they were planned
// for). A job that exceeds `timeoutMs` terminates its worker and fails; a
// crashed worker is replaced and its job retried once, then failed.
// Cancelled work is dropped when it finishes.
import { Worker } from 'node:worker_threads';

export class WorkerPlanner {
  constructor({ workers = 1, timeoutMs = 60000, fault = '' } = {}) {
    if (!Number.isInteger(workers) || workers < 1 || workers > 4) throw new Error('planner workers must be 1–4');
    this.size = workers;
    this.timeoutMs = timeoutMs;
    this.fault = fault;
    this.pool = [];
    this.queue = [];
    this.done = new Map();
    this.known = new Set();
    this.cancelled = new Set();
    this.retried = new Set();
    this.waiters = [];
    this.closed = false;
    this.s = { kind: 'workers', submitted: 0, finished: 0, failed: 0, timeouts: 0, cancelled: 0, crashes: 0, queued: 0, running: 0, searchMs: [], queueMs: [], cpuMs: [], maxSliceMs: 0 };
  }
  spawn() {
    const slot = { worker: new Worker(new URL('./planner-worker.mjs', import.meta.url), { workerData: { fault: this.fault } }), ready: false, job: null, timer: null };
    slot.worker.on('message', (m) => {
      if (m.ready) {
        slot.ready = true;
        return this.pump();
      }
      const job = slot.job;
      if (!job || job.req.id !== m.id) return;
      clearTimeout(slot.timer);
      slot.job = null;
      this.finish(job, { ...m.result, ms: m.result.ms }, m.cpuMs);
      this.pump();
    });
    slot.worker.on('error', () => this.lost(slot, 'crash'));
    slot.worker.on('exit', () => this.lost(slot, 'exit'));
    this.pool.push(slot);
    return slot;
  }
  lost(slot, why) {
    if (!this.pool.includes(slot)) return;
    clearTimeout(slot.timer);
    this.pool = this.pool.filter((x) => x !== slot);
    const job = slot.job;
    slot.job = null;
    if (job && why !== 'timeout') {
      this.s.crashes++;
      if (!this.retried.has(job.req.id)) {
        this.retried.add(job.req.id);
        this.queue.unshift(job);
      } else this.finish(job, failed(job.req.id, 'planner worker failed'));
    }
    if (!this.closed) this.pump();
  }
  finish(job, result, cpuMs) {
    if (this.cancelled.has(job.req.id)) {
      this.cancelled.delete(job.req.id);
    } else {
      this.done.set(job.req.id, result);
      this.s.finished++;
      if (!result.ok) this.s.failed++;
      this.s.searchMs.push(result.ms);
      if (cpuMs !== undefined) this.s.cpuMs.push(cpuMs);
    }
    this.notify();
  }
  pump() {
    if (this.closed) return;
    while (this.pool.length < Math.min(this.size, this.queue.length + this.pool.filter((x) => x.job).length)) this.spawn();
    for (const slot of this.pool) {
      if (!slot.ready || slot.job || !this.queue.length) continue;
      const job = this.queue.shift();
      if (this.cancelled.has(job.req.id)) {
        this.cancelled.delete(job.req.id);
        continue;
      }
      slot.job = job;
      this.s.queueMs.push(Math.round((performance.now() - job.at) * 10) / 10);
      slot.timer = setTimeout(() => {
        // Too long: stop that thread (the search cannot be interrupted
        // otherwise), fail the job and start a fresh worker.
        this.s.timeouts++;
        const j = slot.job;
        slot.job = null;
        this.lost(slot, 'timeout');
        slot.worker.terminate();
        if (j) this.finish(j, failed(j.req.id, 'planning timeout'));
      }, this.timeoutMs);
      slot.worker.postMessage({ id: job.req.id, req: job.req });
    }
  }
  submit(req) {
    if (this.known.has(req.id)) return;
    this.known.add(req.id);
    this.s.submitted++;
    this.queue.push({ req: structuredClone(req), at: performance.now() });
    this.queue.sort((a, b) => a.req.due - b.req.due || Number(a.req.id.split('-')[1]) - Number(b.req.id.split('-')[1]));
    this.pump();
  }
  result(id) {
    return this.done.get(id);
  }
  forget(id) {
    const queued = this.queue.length;
    this.queue = this.queue.filter((x) => x.req.id !== id);
    if (this.queue.length < queued) this.s.cancelled++;
    else if (this.pool.some((x) => x.job?.req.id === id)) {
      this.cancelled.add(id);
      this.s.cancelled++;
    }
    this.done.delete(id);
    this.known.delete(id);
    this.notify();
  }
  settle(ids) {
    const pending = () => (ids ? ids.some((id) => this.known.has(id) && !this.done.has(id)) : this.queue.length > 0 || this.pool.some((x) => x.job));
    if (!pending()) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => (pending() ? this.waiters.push(check) : resolve());
      this.waiters.push(check);
    });
  }
  notify() {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }
  stats() {
    return { ...this.s, queued: this.queue.length, running: this.pool.filter((x) => x.job).length, searchMs: [...this.s.searchMs], queueMs: [...this.s.queueMs], cpuMs: [...this.s.cpuMs] };
  }
  async close() {
    this.closed = true;
    const pool = this.pool;
    this.pool = [];
    for (const slot of pool) clearTimeout(slot.timer);
    await Promise.all(pool.map((slot) => slot.worker.terminate()));
  }
}
const failed = (id, reason) => ({ id, ok: false, reason, waypoints: [], metres: 0, expanded: 0, repairs: 0, poses: 0, ms: 0 });
