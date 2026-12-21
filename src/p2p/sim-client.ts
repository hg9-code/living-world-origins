// Main-thread handle of the simulation worker: request/response with
// timeouts, step-time statistics and pulse-gap (throttling) monitoring.
export type Pulse = { last: number; maxGap: number; gaps: number };
export class SimClient {
  private w: Worker;
  private seq = 0;
  private waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  readonly stepMs: number[] = [];
  pulse: Pulse = { last: performance.now(), maxGap: 0, gaps: 0 };
  onPulse?: () => void;
  stalled = false;
  constructor() {
    this.w = new Worker(new URL('./sim-worker.ts', import.meta.url), { type: 'module', name: 'authoritative-simulation' });
    this.w.onmessage = ({ data }) => {
      if ('pulse' in data) {
        const now = performance.now();
        const gap = now - this.pulse.last;
        if (gap > 1000) this.pulse.gaps++;
        this.pulse.maxGap = Math.max(this.pulse.maxGap, gap);
        this.pulse.last = now;
        this.onPulse?.();
        return;
      }
      const p = this.waiting.get(data.id);
      if (!p) return;
      this.waiting.delete(data.id);
      clearTimeout(p.timer);
      if (data.ok) p.ok(data.result);
      else p.fail(Error(data.error));
    };
    this.w.onerror = (e) => {
      this.stalled = true;
      for (const p of this.waiting.values()) p.fail(Error('Simulation worker error: ' + e.message));
      this.waiting.clear();
    };
  }
  call<T>(req: Record<string, unknown>, timeout = 60000): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((ok, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        this.stalled = true;
        fail(Error('Simulation worker timeout (' + req.op + ')'));
      }, timeout);
      this.waiting.set(id, { ok: ok as (v: unknown) => void, fail, timer });
      this.w.postMessage({ id, req });
    });
  }
  async advance(hash: string) {
    const t0 = performance.now();
    const r = await this.call<{ hash: string; data: string }>({ op: 'advance', hash });
    this.stepMs.push(performance.now() - t0);
    if (this.stepMs.length > 600) this.stepMs.shift();
    return r;
  }
  terminate() {
    this.w.terminate();
  }
}
