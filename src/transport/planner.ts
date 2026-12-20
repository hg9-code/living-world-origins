// Voyage planning executors (vessels-2, Phase 12A.1R.2-OPT.4R.4-M2R).
//
// The host files planning requests in the world (`Planet.transport.plans`)
// and accepts results only through `resolvePlans`, which checks them
// against the vessel's current state. An executor runs the searches away
// from the authoritative tick and never touches world state:
//
//   - `InlinePlanner` (this file): on the host thread in time slices of a
//     few milliseconds between event-loop turns (`setTimeout(0)`), one
//     request at a time in priority order (earliest due tick, then id).
//     Headless; also usable in a browser.
//   - `scripts/host/planner-pool.mjs`: a pool of Node worker threads with
//     the same interface (the Dedicated Host).
//
// Both are idempotent by request id (a restarted host re-submits the
// requests it finds in its checkpoint), drop cancelled work, and turn a
// search that exceeds `timeoutMs` of executor time into a failed result.
import { worldOf } from "../biosphere/authority";
import { planner, type PlanRequest, type PlanResult } from "./plan";

export interface PlanExecutor {
  /** Queue a request (ignored if it is queued, running or finished). */
  submit(req: PlanRequest): void;
  /** A finished result, if any (kept until `forget`). */
  result(id: string): PlanResult | undefined;
  /** Cancel queued or running work and drop a result. */
  forget(id: string): void;
  /** Resolves when the given (or all) requests are finished. For drivers and tests, never in a tick. */
  settle(ids?: string[]): Promise<void>;
  stats(): PlannerStats;
  close(): Promise<void>;
}
export type PlannerStats = {
  kind: string;
  submitted: number;
  finished: number;
  failed: number;
  timeouts: number;
  cancelled: number;
  queued: number;
  running: number;
  /** Executor time per finished search (ms) and queue wait (ms). */
  searchMs: number[];
  queueMs: number[];
  /** Longest single slice on the host thread (ms; inline only). */
  maxSliceMs: number;
};

const key = (q: PlanRequest) => [q.due, Number(q.id.split("-")[1])] as const;
const before = (a: PlanRequest, b: PlanRequest) => {
  const x = key(a),
    y = key(b);
  return x[0] - y[0] || x[1] - y[1];
};

export class InlinePlanner implements PlanExecutor {
  private queue: { req: PlanRequest; at: number }[] = [];
  private current: { req: PlanRequest; job: ReturnType<typeof planner>; started: number } | null = null;
  private done = new Map<string, PlanResult>();
  private known = new Set<string>();
  private waiters: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private s: PlannerStats = { kind: "inline", submitted: 0, finished: 0, failed: 0, timeouts: 0, cancelled: 0, queued: 0, running: 0, searchMs: [], queueMs: [], maxSliceMs: 0 };

  constructor(
    readonly sliceMs = 8,
    readonly timeoutMs = 60000,
  ) {}

  submit(req: PlanRequest) {
    if (this.known.has(req.id)) return;
    this.known.add(req.id);
    this.s.submitted++;
    this.queue.push({ req: structuredClone(req), at: performance.now() });
    this.queue.sort((a, b) => before(a.req, b.req));
    this.wake();
  }
  result(id: string) {
    return this.done.get(id);
  }
  forget(id: string) {
    if (this.current?.req.id === id) {
      this.current = null;
      this.s.cancelled++;
    }
    const n = this.queue.length;
    this.queue = this.queue.filter((x) => x.req.id !== id);
    if (this.queue.length < n) this.s.cancelled++;
    this.done.delete(id);
    this.known.delete(id);
    this.notify();
  }
  settle(ids?: string[]) {
    const pending = () => (ids ? ids.some((id) => this.known.has(id) && !this.done.has(id)) : !!this.queue.length || !!this.current);
    if (!pending()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const check = () => {
        if (pending()) this.waiters.push(check);
        else resolve();
      };
      this.waiters.push(check);
    });
  }
  stats() {
    return { ...this.s, queued: this.queue.length, running: this.current ? 1 : 0, searchMs: [...this.s.searchMs], queueMs: [...this.s.queueMs] };
  }
  async close() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.queue = [];
    this.current = null;
  }

  private wake() {
    if (!this.timer) this.timer = setTimeout(() => this.slice(), 0);
  }
  private notify() {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }
  /** One slice of work (at most `sliceMs`), then yield to the event loop. */
  private slice() {
    this.timer = null;
    const t0 = performance.now();
    if (!this.current) {
      const next = this.queue.shift();
      if (!next) return this.notify();
      const { req } = next;
      this.s.queueMs.push(Math.round((t0 - next.at) * 10) / 10);
      const w = worldOf(req.world.radius, req.world.seed, req.world.model);
      this.current = { req, job: planner(w, req), started: t0 };
    }
    const c = this.current;
    let r: PlanResult | null;
    try {
      r = c.job.step(this.sliceMs);
    } catch (e) {
      r = { id: c.req.id, ok: false, reason: "planner error: " + String((e as Error).message ?? e).slice(0, 48), waypoints: [], metres: 0, expanded: 0, repairs: 0, poses: 0, ms: 0 };
    }
    this.s.maxSliceMs = Math.max(this.s.maxSliceMs, performance.now() - t0);
    if (!r && performance.now() - c.started > this.timeoutMs) {
      this.s.timeouts++;
      r = { id: c.req.id, ok: false, reason: "planning timeout", waypoints: [], metres: 0, expanded: 0, repairs: 0, poses: 0, ms: performance.now() - c.started };
    }
    if (r) {
      this.done.set(c.req.id, r);
      this.s.finished++;
      if (!r.ok) this.s.failed++;
      this.s.searchMs.push(r.ms);
      this.current = null;
      this.notify();
    }
    if (this.current || this.queue.length) this.wake();
    else this.notify();
  }
}
