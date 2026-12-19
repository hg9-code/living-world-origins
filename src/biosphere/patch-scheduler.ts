// Frame-independent terrain patch scheduler (Phase 12A.1R.2-OPT.2).
//
// A persistent priority queue of wanted patches, dispatched to a bounded set
// of terrain workers (WorkerManager, one job in flight each). Dispatch is
// event-driven: a worker's completion (or readiness) immediately starts the
// next queued job, so generation continues between rendered frames and does
// not depend on requestAnimationFrame. There is no polling and no busy-wait.
//
// The render loop only updates the wanted set and priorities (update()) and
// commits finished results under its own budget (ready()/take()).
//
// Stale results are dropped, never applied: each request carries a request
// id, the patch key and a generation epoch; a result is accepted only if it
// is the current request for a key that is still wanted in the same epoch.
// In-flight jobs are never cancelled (a build takes milliseconds; killing a
// worker costs far more).
//
// Without workers (Node, tests, no Worker support, repeated worker failure,
// ?terrainWorkers=0) the same queue is drained on the main thread through
// the same pure builder under a time budget: the fallback.
//
// OPT.2R: the same queue also carries prop jobs (instance matrices for a
// shown patch, pure prop builder). Terrain and props share one bounded
// worker pool and one ranking, so props never add workers or starve a
// refinement: terrain P0/P1 always rank ahead of props (P2 near, P3 far).
//
// Three-free and DOM-free. Presentation only.
import type { PatchArrays, PatchInput } from "./patch-build";
import type { PropArrays, PropGroup, PropInput } from "./prop-build";
import { WorkerManager, type Factory } from "../workers/pool";
import type {
  PatchReply,
  PatchRequest,
  PropsReply,
  PropsRequest,
} from "../workers/protocol";

/** 0 sibling completes a visible refinement · 1 near · 2 visible · 3 predictive */
export type Priority = 0 | 1 | 2 | 3;
type JobBase = { key: string; priority: Priority; distance: number };
export type PatchJob = JobBase &
  (
    | { kind?: "patch"; input: PatchInput }
    | { kind: "props"; input: PropInput }
  );
export type Ready = {
  key: string;
  kind: "patch" | "props";
  /** Terrain result (kind 'patch'). */
  arrays: PatchArrays;
  /** Prop result (kind 'props'). */
  props?: PropArrays;
  priority: Priority;
  distance: number;
  requestId: number;
  requestedAt: number;
  dispatchedAt: number;
  receivedAt: number;
  /** Build time measured where the build ran (worker or main thread). */
  buildMs: number;
  via: "worker" | "main";
};
type Entry = PatchJob & { seq: number; requestedAt: number; failures: number };
type Slot = {
  manager: WorkerManager;
  ready: boolean;
  dead: boolean;
};
type Flight = {
  entry: Entry;
  slot: Slot;
  epoch: number;
  dispatchedAt: number;
};

export type SchedulerOptions = {
  world: { seed: number; geography: string; terrain?: string; collision?: string; radius: number };
  /** Worker reply contents (OPT.4): geomorph data only, or builder arrays. */
  render?: "full" | "geomorph";
  /** Main-thread builder (fallback and inline mode): the pure builder. */
  build: (input: PatchInput) => PatchArrays;
  /** Main-thread prop builder (fallback): the pure prop builder. */
  buildProps?: (input: PropInput) => PropArrays;
  /** Worker factory; without it (or with workers 0) the main thread builds. */
  factory?: Factory;
  workers?: number;
  /** Per-job worker timeout. */
  timeoutMs?: number;
  /** Queued (not in-flight) requests kept; the lowest-ranked are dropped. */
  capacity?: number;
  /** A waiting request rises one priority class per `agingMs`. */
  agingMs?: number;
  /** Consecutive worker failures before falling back to the main thread. */
  maxFailures?: number;
  now?: () => number;
  /** Called when a fallback becomes active (diagnostics). */
  onFallback?: (reason: string) => void;
};

export class PatchScheduler {
  mode: "workers" | "main" = "main";
  fallbackReason = "";
  epoch = 1;
  readonly stats = {
    requested: 0,
    dispatched: 0,
    completed: 0,
    stale: 0,
    cancelled: 0,
    overflow: 0,
    duplicates: 0,
    failures: 0,
    retries: 0,
    restarts: 0,
    workerMs: 0,
    mainBuilds: 0,
    maxQueue: 0,
    maxReady: 0,
    /** Prop jobs completed (worker or main thread) and their build time. */
    props: 0,
    propsMs: 0,
  };
  #queue = new Map<string, Entry>();
  #flight = new Map<number, Flight>();
  #flightKey = new Map<string, number>();
  #ready = new Map<string, Ready>();
  #wanted = new Set<string>();
  #slots: Slot[] = [];
  #seq = 0;
  #request = 0;
  #consecutive = 0;
  #disposed = false;
  #born: number;
  readonly capacity: number;
  readonly agingMs: number;
  readonly maxFailures: number;
  readonly timeoutMs: number;
  #now: () => number;

  constructor(private options: SchedulerOptions) {
    this.capacity = options.capacity ?? 256;
    this.agingMs = options.agingMs ?? 1500;
    this.maxFailures = options.maxFailures ?? 3;
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.#now = options.now ?? (() => performance.now());
    this.#born = this.#now();
    const count = options.workers ?? 0;
    if (options.factory && count > 0) {
      this.mode = "workers";
      try {
        for (let i = 0; i < count; i++) this.#spawn(i + 1);
      } catch (e) {
        this.#fallback("worker start failed: " + String(e));
      }
    } else if (count > 0) this.fallbackReason = "no worker support";
    else if (options.factory) this.fallbackReason = "workers disabled";
  }

  #spawn(id: number) {
    const slot: Slot = {
      manager: new WorkerManager(id, "terrain", this.options.factory!, 1),
      ready: false,
      dead: false,
    };
    this.#slots.push(slot);
    this.#awaitReady(slot);
  }
  #awaitReady(slot: Slot) {
    slot.manager.ready().then(
      () => {
        if (this.#disposed) return;
        slot.ready = true;
        this.pump();
      },
      (e) => {
        this.#consecutive++;
        this.#slotFailed(slot, e);
      },
    );
  }

  get workers() {
    return this.#slots.filter((s) => !s.dead).length;
  }
  /** Workers that finished initialising and accept jobs. */
  get workersReady() {
    return this.#slots.filter((s) => !s.dead && s.ready).length;
  }
  /** Mean busy fraction of live workers since they started. */
  utilization() {
    const live = this.#slots.filter((s) => !s.dead);
    if (!live.length) return 0;
    return live.reduce((a, s) => a + s.manager.utilization, 0) / live.length;
  }
  get queued() {
    return this.#queue.size;
  }
  get inflight() {
    return this.#flight.size;
  }
  get readyCount() {
    return this.#ready.size;
  }
  /** Built, wanted, waiting to be committed. */
  isReady(key: string) {
    return this.#ready.has(key);
  }
  /** Requested and not yet committed (queued, in flight or ready). */
  isPending(key: string) {
    return (
      this.#queue.has(key) || this.#flightKey.has(key) || this.#ready.has(key)
    );
  }

  // Lower is better: aged priority class, then distance, then arrival.
  #rank(e: Entry, now: number) {
    return Math.max(0, e.priority - Math.floor((now - e.requestedAt) / this.agingMs));
  }
  #better(a: Entry, b: Entry, now: number) {
    const ra = this.#rank(a, now),
      rb = this.#rank(b, now);
    if (ra !== rb) return ra < rb;
    if (a.distance !== b.distance) return a.distance < b.distance;
    return a.seq < b.seq;
  }
  #pick(now: number, terrainFirst = false) {
    let best: Entry | undefined;
    for (const e of this.#queue.values()) {
      if (terrainFirst && best && (best.kind === "props") !== (e.kind === "props")) {
        if (best.kind === "props") best = e;
        continue;
      }
      if (!best || this.#better(e, best, now)) best = e;
    }
    return best;
  }

  /**
   * Replaces the wanted set and priorities (called once per render frame).
   * Queued requests that are no longer wanted are dropped; finished results
   * that are no longer wanted are released. Returns the number cancelled.
   */
  update(jobs: PatchJob[]) {
    if (this.#disposed) return 0;
    const now = this.#now();
    const next = new Set<string>();
    for (const j of jobs) {
      if (next.has(j.key)) this.stats.duplicates++;
      next.add(j.key);
    }
    let cancelled = 0;
    for (const k of this.#queue.keys())
      if (!next.has(k)) {
        this.#queue.delete(k);
        cancelled++;
      }
    for (const k of this.#ready.keys())
      if (!next.has(k)) {
        this.#ready.delete(k);
        this.stats.stale++;
      }
    this.#wanted = next;
    for (const j of jobs) {
      const r = this.#ready.get(j.key);
      if (r) {
        r.priority = j.priority;
        r.distance = j.distance;
        continue;
      }
      if (this.#flightKey.has(j.key)) continue; // never request twice
      const e = this.#queue.get(j.key);
      if (e) {
        e.priority = j.priority;
        e.distance = j.distance;
        continue;
      }
      this.#queue.set(j.key, {
        ...j,
        seq: ++this.#seq,
        requestedAt: now,
        failures: 0,
      });
      this.stats.requested++;
    }
    // Fill idle workers first, then bound what stays queued.
    this.pump();
    if (this.#queue.size > this.capacity) {
      const order = [...this.#queue.values()].sort((a, b) =>
        this.#better(a, b, now) ? -1 : 1,
      );
      for (const e of order.slice(this.capacity)) {
        this.#queue.delete(e.key);
        this.stats.overflow++;
      }
    }
    this.stats.cancelled += cancelled;
    this.stats.maxQueue = Math.max(this.stats.maxQueue, this.#queue.size);
    this.pump();
    return cancelled;
  }

  /** Starts queued jobs on every idle worker. Event-driven; never loops idle. */
  pump() {
    if (this.mode !== "workers" || this.#disposed) return;
    const now = this.#now();
    for (const slot of this.#slots) {
      if (!this.#queue.size) return;
      const m = slot.manager;
      if (slot.dead || !slot.ready || m.state !== "idle" || m.depth) continue;
      const e = this.#pick(now)!;
      this.#queue.delete(e.key);
      this.#dispatch(slot, e, now);
    }
  }
  #dispatch(slot: Slot, entry: Entry, now: number) {
    const id = ++this.#request;
    const { world } = this.options;
    this.#flight.set(id, { entry, slot, epoch: this.epoch, dispatchedAt: now });
    this.#flightKey.set(entry.key, id);
    this.stats.dispatched++;
    if (entry.kind === "props") {
      const q = entry.input;
      const request: PropsRequest = {
        key: entry.key,
        epoch: this.epoch,
        seed: world.seed,
        geography: world.geography,
        terrain: world.terrain ?? "relief-1",
        collision: world.collision ?? "trunks-1",
        face: q.face,
        a0: q.a0,
        a1: q.a1,
        b0: q.b0,
        b1: q.b1,
        layers: q.layers,
        lod: q.lod,
        radius: world.radius,
      };
      slot.manager
        .run("props", request, id, this.timeoutMs)
        .then(
          (reply) => this.#done(id, reply, slot.manager.lastMs),
          (e) => this.#failed(id, e),
        );
      return;
    }
    const request: PatchRequest = {
      key: entry.key,
      epoch: this.epoch,
      seed: world.seed,
      geography: world.geography,
      terrain: world.terrain ?? "relief-1",
      render: this.options.render ?? "geomorph",
      face: entry.input.face,
      a0: entry.input.a0,
      a1: entry.input.a1,
      b0: entry.input.b0,
      b1: entry.input.b1,
      res: entry.input.res,
      radius: world.radius,
    };
    slot.manager
      .run("patch", request, id, this.timeoutMs)
      .then(
        (reply) => this.#done(id, reply, slot.manager.lastMs),
        (e) => this.#failed(id, e),
      );
  }
  #done(id: number, reply: PatchReply | PropsReply, ms: number) {
    const f = this.#flight.get(id);
    if (!f) return;
    this.#flight.delete(id);
    if (this.#flightKey.get(f.entry.key) === id) this.#flightKey.delete(f.entry.key);
    if (this.#disposed) return;
    this.stats.completed++;
    this.stats.workerMs += ms;
    this.#consecutive = 0;
    const now = this.#now();
    // 1 request and world epoch · 2 ownership (same key, same grid) ·
    // 3 still wanted. Anything else is stale and released to the GC.
    const e = f.entry;
    const isProps = e.kind === "props";
    const valid =
      f.epoch === this.epoch &&
      reply.epoch === this.epoch &&
      reply.key === e.key &&
      (isProps ? "matrices" in reply : "res" in reply && reply.res === e.input.res) &&
      this.#wanted.has(e.key) &&
      !this.#ready.has(e.key);
    if (!valid) this.stats.stale++;
    else if (isProps) {
      const r = reply as PropsReply;
      let offset = 0;
      const groups: PropGroup[] = r.assets.map((asset, i) => {
        const g = {
          asset: asset as PropGroup["asset"],
          lod: r.lods[i] as PropGroup["lod"],
          offset,
          count: r.counts[i],
        };
        offset += r.counts[i];
        return g;
      });
      this.stats.props++;
      this.stats.propsMs += ms;
      this.#ready.set(e.key, {
        key: e.key,
        kind: "props",
        arrays: undefined as never,
        props: { groups, matrices: r.matrices, instances: r.instances },
        priority: e.priority,
        distance: e.distance,
        requestId: id,
        requestedAt: e.requestedAt,
        dispatchedAt: f.dispatchedAt,
        receivedAt: now,
        buildMs: ms,
        via: "worker",
      });
      this.stats.maxReady = Math.max(this.stats.maxReady, this.#ready.size);
    } else {
      reply = reply as PatchReply;
      this.#ready.set(f.entry.key, {
        key: f.entry.key,
        kind: "patch",
        arrays: {
          position: reply.position,
          normal: reply.normal,
          color: reply.color,
          splatA: reply.splatA,
          splatB: reply.splatB,
          index: reply.index,
          water: reply.water ?? undefined,
          ...(reply.material
            ? {
                geomorph: {
                  shadeNormal: reply.shadeNormal,
                  morph: reply.morph,
                  morphNormal: reply.morphNormal,
                },
                material: reply.material,
              }
            : {}),
          triangles: reply.triangles,
          samples: reply.samples,
        },
        priority: f.entry.priority,
        distance: f.entry.distance,
        requestId: id,
        requestedAt: f.entry.requestedAt,
        dispatchedAt: f.dispatchedAt,
        receivedAt: now,
        buildMs: ms,
        via: "worker",
      });
      this.stats.maxReady = Math.max(this.stats.maxReady, this.#ready.size);
    }
    this.pump();
  }
  #failed(id: number, error: unknown) {
    const f = this.#flight.get(id);
    if (!f) return;
    this.#flight.delete(id);
    if (this.#flightKey.get(f.entry.key) === id) this.#flightKey.delete(f.entry.key);
    if (this.#disposed) return;
    this.stats.failures++;
    this.#consecutive++;
    const e = f.entry;
    e.failures++;
    // Retry a still-wanted patch (on another or a restarted worker).
    if (this.#wanted.has(e.key) && e.failures < this.maxFailures && !this.#queue.has(e.key)) {
      this.#queue.set(e.key, e);
      this.stats.retries++;
    }
    if (f.slot.manager.state === "failed") this.#slotFailed(f.slot, error);
    else if (this.#consecutive >= this.maxFailures)
      this.#fallback("repeated worker errors: " + String(error));
    else this.pump();
  }
  #slotFailed(slot: Slot, error: unknown) {
    if (this.#disposed || slot.dead) return;
    slot.ready = false;
    if (this.#consecutive >= this.maxFailures) {
      this.#fallback("workers failed repeatedly: " + String(error));
      return;
    }
    if (slot.manager.state !== "failed") return;
    // Restart this worker (new generation); obsolete replies are ignored.
    this.stats.restarts++;
    slot.manager.recover().then(
      () => {
        if (this.#disposed) return;
        slot.ready = true;
        this.pump();
      },
      (e) => {
        this.#consecutive++;
        this.#slotFailed(slot, e);
      },
    );
  }
  #fallback(reason: string) {
    if (this.mode === "main") return;
    this.mode = "main";
    this.fallbackReason = reason;
    for (const s of this.#slots) {
      s.dead = true;
      s.manager.terminate();
    }
    // In-flight requests are re-queued for the main thread.
    for (const [id, f] of this.#flight) {
      this.#flight.delete(id);
      this.#flightKey.delete(f.entry.key);
      if (this.#wanted.has(f.entry.key) && !this.#queue.has(f.entry.key))
        this.#queue.set(f.entry.key, f.entry);
    }
    this.options.onFallback?.(reason);
  }

  /**
   * Main-thread mode: builds queued patches synchronously, best first, until
   * `budget` ms have passed since `started` (at least one unless `done`).
   * Returns the updated count of jobs done this frame.
   */
  drain(budget: number, started: number, done: number) {
    if (this.mode !== "main" || this.#disposed) return done;
    while (this.#queue.size) {
      if (done && this.#now() - started > budget) break;
      const now = this.#now();
      // The main thread has one budget: queued terrain first, props after
      // (the OPT.2 order). Workers rank both kinds together instead.
      const e = this.#pick(now, true)!;
      this.#queue.delete(e.key);
      let arrays: PatchArrays = undefined as never;
      let props: PropArrays | undefined;
      if (e.kind === "props") {
        if (!this.options.buildProps) continue;
        props = this.options.buildProps(e.input);
      } else arrays = this.options.build(e.input);
      const end = this.#now();
      if (!props) this.stats.mainBuilds++;
      if (props) {
        this.stats.props++;
        this.stats.propsMs += end - now;
      }
      this.#ready.set(e.key, {
        key: e.key,
        kind: e.kind ?? "patch",
        arrays,
        props,
        priority: e.priority,
        distance: e.distance,
        requestId: ++this.#request,
        requestedAt: e.requestedAt,
        dispatchedAt: now,
        receivedAt: end,
        buildMs: end - now,
        via: "main",
      });
      done++;
    }
    return done;
  }

  /** Finished results, best first (P0 first, then nearest). */
  ready(): Ready[] {
    return [...this.#ready.values()].sort((a, b) =>
      a.priority !== b.priority
        ? a.priority - b.priority
        : a.distance - b.distance || a.requestId - b.requestId,
    );
  }
  /** Removes a result once committed (or rejected by its owner). */
  take(key: string) {
    this.#ready.delete(key);
  }
  /** Rejected at commit time (patch ownership no longer valid). */
  reject(key: string) {
    if (this.#ready.delete(key)) this.stats.stale++;
  }

  /** Invalidates everything in flight (world switch); workers keep running. */
  reset() {
    this.epoch++;
    this.#queue.clear();
    this.#ready.clear();
    this.#wanted.clear();
    this.#flightKey.clear();
  }
  dispose() {
    this.#disposed = true;
    this.epoch++;
    for (const s of this.#slots) {
      s.dead = true;
      s.manager.terminate();
    }
    this.#queue.clear();
    this.#ready.clear();
    this.#flight.clear();
    this.#flightKey.clear();
    this.#wanted.clear();
  }
  /** Seconds since the scheduler started (for utilisation reports). */
  age() {
    return (this.#now() - this.#born) / 1000;
  }
}
