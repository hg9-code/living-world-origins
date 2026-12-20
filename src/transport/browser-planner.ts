// Browser voyage planner (vessels-2, M2R.1): a bounded pool of module Web
// Workers (plan-worker.ts) behind the same `PlanExecutor` interface as the
// Dedicated Host's worker threads, with a main-thread fallback.
//
// - Requests are queued by (due tick, id) and identified by their world
//   request id (`Plan-n`): deterministic, no Web Crypto needed.
// - A result is matched to the job its worker is running; anything else
//   (a late answer of a cancelled or timed-out job) is ignored and counted.
// - Results come back with transferred waypoint buffers.
// - A worker error (or a malformed message) replaces that worker and
//   retries the job once, then fails it. After `maxCrashes` worker
//   failures, or when module workers are unavailable, every remaining and
//   new request runs on the `InlinePlanner` (main-thread time slices); the
//   reason is reported in `stats().fallback`.
// - A job running longer than `timeoutMs` terminates its worker and fails.
// - Bounded: at most `maxQueue` queued requests (more fail at once with
//   "planner queue full") and `maxDone` unread results.
// Like every executor it never touches world state: the host (here the
// page's own authoritative engine) accepts or rejects results in
// `resolvePlans`.
import { InlinePlanner, type PlanExecutor, type PlannerStats } from "./planner";
import type { PlanRequest, PlanResult } from "./plan";
import type { V } from "../planet/geometry";

/** The subset of `Worker` the pool uses (a fake in tests). */
export type PlanWorker = {
  postMessage(m: unknown): void;
  terminate(): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent | Event) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
};
export type WorkerFactory = () => PlanWorker;
export type BrowserPlannerStats = PlannerStats & {
  crashes: number;
  ignored: number;
  workers: number;
  /** Why requests run on the main thread ('' while workers serve them). */
  fallback: string;
  /** Bytes of transferred waypoint buffers. */
  transferredBytes: number;
  /** Longest main-thread handler of a worker message (ms). */
  maxHandlerMs: number;
};

type Job = { req: PlanRequest; at: number; started: number; retried: boolean };
type Slot = { w: PlanWorker; ready: boolean; job: Job | null; timer: ReturnType<typeof setTimeout> | null };

const failed = (id: string, reason: string): PlanResult => ({ id, ok: false, reason, waypoints: [], metres: 0, expanded: 0, repairs: 0, poses: 0, ms: 0 });
const order = (a: PlanRequest, b: PlanRequest) => a.due - b.due || Number(a.id.split("-")[1]) - Number(b.id.split("-")[1]);

export const defaultPlanWorker: WorkerFactory = () =>
  new Worker(new URL("./plan-worker.ts", import.meta.url), { type: "module", name: "planner" }) as unknown as PlanWorker;

export class BrowserWorkerPlanner implements PlanExecutor {
  private pool: Slot[] = [];
  private queue: Job[] = [];
  private done = new Map<string, PlanResult>();
  private known = new Set<string>();
  private waiters: (() => void)[] = [];
  private inline: InlinePlanner | null = null;
  private s: BrowserPlannerStats = { kind: "browser-worker", submitted: 0, finished: 0, failed: 0, timeouts: 0, cancelled: 0, queued: 0, running: 0, searchMs: [], queueMs: [], maxSliceMs: 0, crashes: 0, ignored: 0, workers: 0, fallback: "", transferredBytes: 0, maxHandlerMs: 0 };
  readonly size: number;
  readonly timeoutMs: number;
  readonly maxQueue: number;
  readonly maxDone: number;
  readonly maxCrashes: number;
  private factory: WorkerFactory | null;
  private fault?: "crash" | "hang";

  constructor(o: { workers?: number; timeoutMs?: number; maxQueue?: number; maxDone?: number; maxCrashes?: number; factory?: WorkerFactory | null; fault?: "crash" | "hang" } = {}) {
    this.size = Math.max(1, Math.min(2, o.workers ?? 1));
    this.timeoutMs = o.timeoutMs ?? 60000;
    this.maxQueue = o.maxQueue ?? 16;
    this.maxDone = o.maxDone ?? 32;
    this.maxCrashes = o.maxCrashes ?? 3;
    this.fault = o.fault;
    this.factory = o.factory === undefined ? (typeof Worker === "function" ? defaultPlanWorker : null) : o.factory;
    if (!this.factory) this.fallBack("module workers unavailable");
  }

  submit(req: PlanRequest) {
    if (this.inline) return this.inline.submit(req);
    if (this.known.has(req.id)) return;
    this.known.add(req.id);
    this.s.submitted++;
    if (this.queue.length >= this.maxQueue) return this.finish({ req, at: 0, started: 0, retried: true }, failed(req.id, "planner queue full"));
    this.queue.push({ req: structuredClone(req), at: performance.now(), started: 0, retried: false });
    this.queue.sort((a, b) => order(a.req, b.req));
    this.pump();
  }
  result(id: string) {
    return this.done.get(id) ?? this.inline?.result(id);
  }
  forget(id: string) {
    this.inline?.forget(id);
    const n = this.queue.length;
    this.queue = this.queue.filter((j) => j.req.id !== id);
    if (this.queue.length < n) this.s.cancelled++;
    const slot = this.pool.find((x) => x.job?.req.id === id);
    if (slot) {
      // Its answer will no longer match a running job and is ignored.
      slot.job = null;
      if (slot.timer) clearTimeout(slot.timer);
      this.s.cancelled++;
      this.pump();
    }
    this.done.delete(id);
    this.known.delete(id);
    this.notify();
  }
  async settle(ids?: string[]) {
    const pending = () => (ids ? ids.some((id) => this.known.has(id) && !this.done.has(id)) : !!this.queue.length || this.pool.some((x) => x.job));
    if (pending())
      await new Promise<void>((resolve) => {
        const check = () => (pending() && !this.inline ? this.waiters.push(check) : resolve());
        this.waiters.push(check);
      });
    if (this.inline) await this.inline.settle(ids);
  }
  stats(): BrowserPlannerStats {
    const i = this.inline?.stats();
    return {
      ...this.s,
      kind: this.inline ? "browser-worker→inline" : "browser-worker",
      queued: this.queue.length + (i?.queued ?? 0),
      running: this.pool.filter((x) => x.job).length + (i?.running ?? 0),
      submitted: this.s.submitted + (i?.submitted ?? 0),
      finished: this.s.finished + (i?.finished ?? 0),
      failed: this.s.failed + (i?.failed ?? 0),
      timeouts: this.s.timeouts + (i?.timeouts ?? 0),
      searchMs: [...this.s.searchMs, ...(i?.searchMs ?? [])],
      queueMs: [...this.s.queueMs, ...(i?.queueMs ?? [])],
      maxSliceMs: i?.maxSliceMs ?? 0,
      workers: this.pool.length,
    };
  }
  async close() {
    for (const x of this.pool) {
      if (x.timer) clearTimeout(x.timer);
      x.w.terminate();
    }
    this.pool = [];
    this.queue = [];
    await this.inline?.close();
  }

  /** Main-thread fallback: hand every queued and running job to an InlinePlanner. */
  private fallBack(reason: string) {
    if (this.inline) return;
    this.s.fallback = reason;
    this.inline = new InlinePlanner();
    const jobs = [...this.pool.flatMap((x) => (x.job ? [x.job] : [])), ...this.queue];
    for (const x of this.pool) {
      if (x.timer) clearTimeout(x.timer);
      x.w.terminate();
    }
    this.pool = [];
    this.queue = [];
    for (const j of jobs) {
      this.known.delete(j.req.id);
      this.inline.submit(j.req);
    }
    this.notify();
  }
  private spawn() {
    let w: PlanWorker;
    try {
      w = this.factory!();
    } catch (e) {
      this.fallBack("worker start failed: " + String((e as Error)?.message ?? e).slice(0, 60));
      return null;
    }
    const slot: Slot = { w, ready: false, job: null, timer: null };
    w.onmessage = (e) => this.message(slot, e.data);
    w.onerror = (e) => {
      (e as Event).preventDefault?.();
      this.lost(slot);
    };
    w.onmessageerror = () => this.lost(slot);
    this.pool.push(slot);
    return slot;
  }
  private message(slot: Slot, m: { ready?: boolean; id?: string; result?: PlanResult; points?: ArrayBuffer; error?: string }) {
    const t0 = performance.now();
    if (m?.ready) {
      slot.ready = true;
      return this.pump();
    }
    const job = slot.job;
    if (!job || typeof m?.id !== "string" || m.id !== job.req.id) {
      // A late answer for cancelled or replaced work: never accepted.
      this.s.ignored++;
      return;
    }
    if (slot.timer) clearTimeout(slot.timer);
    slot.job = null;
    let r: PlanResult;
    if (m.error !== undefined || !m.result) r = failed(job.req.id, "planner error: " + (m.error ?? "no result"));
    else {
      const p = new Float64Array(m.points ?? new ArrayBuffer(0));
      this.s.transferredBytes += p.byteLength;
      const waypoints: V[] = [];
      for (let i = 0; i + 2 < p.length; i += 3) waypoints.push([p[i], p[i + 1], p[i + 2]]);
      r = { ...m.result, waypoints };
    }
    this.finish(job, r);
    this.s.maxHandlerMs = Math.max(this.s.maxHandlerMs, performance.now() - t0);
    this.pump();
  }
  private lost(slot: Slot) {
    if (!this.pool.includes(slot)) return;
    if (slot.timer) clearTimeout(slot.timer);
    this.pool = this.pool.filter((x) => x !== slot);
    slot.w.terminate();
    this.s.crashes++;
    const job = slot.job;
    slot.job = null;
    // Too many worker failures: the job (and the rest) go to the main thread.
    if (this.s.crashes >= this.maxCrashes) {
      if (job) this.queue.unshift(job);
      return this.fallBack(`${this.s.crashes} worker failures`);
    }
    if (job) {
      if (!job.retried) {
        job.retried = true;
        this.queue.unshift(job);
      } else this.finish(job, failed(job.req.id, "planner worker failed"));
    }
    this.pump();
  }
  private finish(job: Job, r: PlanResult) {
    if (!this.known.has(job.req.id)) return;
    this.done.set(job.req.id, r);
    while (this.done.size > this.maxDone) {
      const oldest = this.done.keys().next().value as string;
      this.done.delete(oldest);
      this.known.delete(oldest);
    }
    this.s.finished++;
    if (!r.ok) this.s.failed++;
    this.s.searchMs.push(Math.round(r.ms * 10) / 10);
    this.notify();
  }
  private pump() {
    if (this.inline) return;
    const busy = this.pool.filter((x) => x.job).length;
    while (this.pool.length < Math.min(this.size, this.queue.length + busy)) if (!this.spawn()) return;
    for (const slot of this.pool) {
      if (!slot.ready || slot.job || !this.queue.length) continue;
      const job = this.queue.shift()!;
      slot.job = job;
      job.started = performance.now();
      this.s.queueMs.push(Math.round((job.started - job.at) * 10) / 10);
      slot.timer = setTimeout(() => {
        // The search cannot be interrupted inside the worker: stop it.
        this.s.timeouts++;
        const j = slot.job;
        slot.job = null;
        this.pool = this.pool.filter((x) => x !== slot);
        slot.w.terminate();
        if (j) this.finish(j, failed(j.req.id, "planning timeout"));
        this.pump();
      }, this.timeoutMs);
      slot.w.postMessage({ id: job.req.id, req: job.req, ...(this.fault ? { fault: this.fault } : {}) });
    }
  }
  private notify() {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }
}

/**
 * The page's executor: module workers when available, else (or with
 * `?planner=inline`) the main-thread InlinePlanner.
 */
export function pagePlanner(mode: string | null): PlanExecutor {
  if (mode === "inline") return new InlinePlanner();
  return new BrowserWorkerPlanner();
}
