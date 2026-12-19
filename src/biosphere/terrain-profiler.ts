// Development-only terrain profiler (Phase 12A.1R.2-OPT.1).
//
// Disabled by default: every hook is a single boolean check, and no timing,
// allocation or world state changes when it is off. Enable it with the URL
// parameter `?profile=terrain`, `terrainProfiler.enable()` in a console, or
// directly in a Node benchmark. It only observes: it never alters terrain,
// LOD decisions, queues or simulation state.
//
// All durations are CPU wall-clock milliseconds from `performance.now()`.
// Render-call timings include whatever the WebGL driver does synchronously
// (buffer uploads, shader compilation); they are NOT direct GPU timings.

const CAP = 20000;

type Series = { values: number[]; total: number; count: number };

export type Summary = {
  count: number;
  total: number;
  median: number;
  min: number;
  max: number;
  p95: number | null;
};

function summarise(s: Series): Summary {
  const v = [...s.values].sort((a, b) => a - b);
  const at = (q: number) => v[Math.min(v.length - 1, Math.floor(q * v.length))];
  return {
    count: s.count,
    total: s.total,
    median: v.length ? at(0.5) : NaN,
    min: v.length ? v[0] : NaN,
    max: v.length ? v[v.length - 1] : NaN,
    // A 95th percentile needs at least 20 samples to mean anything.
    p95: v.length >= 20 ? at(0.95) : null,
  };
}

class TerrainProfiler {
  enabled = false;
  private series = new Map<string, Series>();
  private counters = new Map<string, number>();
  private waiting: number[] = [];
  /** Live terrain buffer bytes on the CPU side (positions, colours, …). */
  liveBytes = 0;
  peakBytes = 0;

  enable() {
    this.enabled = true;
  }
  disable() {
    this.enabled = false;
  }
  /** Clear timings. Byte accounting follows live patches, so it is only
   * cleared with `all` (when no profiled patch is alive any more). */
  reset(all = false) {
    this.series.clear();
    this.counters.clear();
    this.waiting = [];
    if (all) {
      this.liveBytes = 0;
      this.peakBytes = 0;
    }
  }
  /** Record one duration (ms) or value for a named stage. */
  record(stage: string, value: number) {
    if (!this.enabled) return;
    let s = this.series.get(stage);
    if (!s) this.series.set(stage, (s = { values: [], total: 0, count: 0 }));
    s.count++;
    s.total += value;
    if (s.values.length < CAP) s.values.push(value);
  }
  count(name: string, n = 1) {
    if (!this.enabled) return;
    this.counters.set(name, (this.counters.get(name) ?? 0) + n);
  }
  bytes(delta: number) {
    if (!this.enabled) return;
    this.liveBytes += delta;
    this.peakBytes = Math.max(this.peakBytes, this.liveBytes);
  }
  /** A patch requested at `requestedAt` was inserted into the scene. */
  inserted(requestedAt: number) {
    if (this.enabled) this.waiting.push(requestedAt);
  }
  /** Called after a frame was rendered: closes request → first frame. */
  frameRendered(now = performance.now()) {
    if (!this.enabled || !this.waiting.length) return;
    for (const t of this.waiting)
      this.record("latency.requestToFirstFrame", now - t);
    this.count("frames.withNewPatches");
    this.waiting = [];
  }
  summary() {
    const stages: Record<string, Summary> = {};
    for (const [k, s] of [...this.series].sort()) stages[k] = summarise(s);
    return {
      enabled: this.enabled,
      stages,
      counters: Object.fromEntries([...this.counters].sort()),
      liveBytes: this.liveBytes,
      peakBytes: this.peakBytes,
    };
  }
}

export const terrainProfiler = new TerrainProfiler();

/** Time a function only when profiling is enabled. */
export function timed<T>(stage: string, f: () => T): T {
  if (!terrainProfiler.enabled) return f();
  const t = performance.now();
  try {
    return f();
  } finally {
    terrainProfiler.record(stage, performance.now() - t);
  }
}
