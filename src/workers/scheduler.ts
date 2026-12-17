export const profiles = {
  LOW_MOBILE: {
    workers: 3,
    training: 1,
    duty: 12,
    capacity: 64,
    batch: 1,
    model: 100000,
    save: 50,
  },
  MID_MOBILE: {
    workers: 3,
    training: 1,
    duty: 35,
    capacity: 256,
    batch: 2,
    model: 160000,
    save: 125,
  },
  DESKTOP_INTEGRATED: {
    workers: 3,
    training: 1,
    duty: 90,
    capacity: 512,
    batch: 4,
    model: 300000,
    save: 300,
  },
  DESKTOP_HIGH: {
    workers: 4,
    training: 2,
    duty: 180,
    capacity: 1024,
    batch: 4,
    model: 500000,
    save: 500,
  },
};
export type Profile = keyof typeof profiles;
export type Mode = 'disabled' | 'auto' | 'manual';
export type Metric =
  | 'frame'
  | 'simulation'
  | 'inference'
  | 'loading'
  | 'write'
  | 'throughput'
  | 'queue'
  | 'utilization'
  | 'heap'
  | 'overhead';
export class ComputePerformanceMonitor {
  #samples = new Map<Metric, number[]>();
  private recording = true;
  get enabled() {
    return this.recording;
  }
  set enabled(value: boolean) {
    this.recording = value;
    if (!value) this.#samples.clear();
  }
  add(key: Metric, v: number) {
    if (!this.enabled || !Number.isFinite(v) || v < 0) return;
    const a = this.#samples.get(key) ?? [];
    if (a.length >= 60) a.shift();
    a.push(v);
    this.#samples.set(key, a);
  }
  mean(key: Metric) {
    const a = this.#samples.get(key);
    return a?.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
  }
  get fps() {
    const ms = this.mean('frame');
    return ms ? 1000 / ms : 0;
  }
}
export class AdaptiveTrainingScheduler {
  profile: Profile | 'AUTO' = 'AUTO';
  mode: Mode = 'disabled';
  hidden = false;
  pressure = false;
  scenePaused = false;
  frameMs = 0;
  #window = -Infinity;
  #spent = 0;
  constructor(
    readonly monitor: ComputePerformanceMonitor,
    readonly mobile = false,
  ) {}
  get selected(): Profile {
    if (this.profile !== 'AUTO') return this.profile;
    const ms = this.frameMs || this.monitor.mean('frame');
    if (!ms || ms > 30) return 'LOW_MOBILE';
    if (this.mobile) return ms < 23 ? 'MID_MOBILE' : 'LOW_MOBILE';
    return ms < 18 &&
      this.monitor.mean('throughput') > 10000 &&
      this.monitor.mean('overhead') < 2
      ? 'DESKTOP_HIGH'
      : 'DESKTOP_INTEGRATED';
  }
  get limits() {
    return profiles[this.selected];
  }
  get reason() {
    if (this.mode === 'disabled') return 'disabled';
    if (this.hidden) return 'hidden';
    if (this.pressure) return 'memory';
    if (this.frameMs > 42 || this.monitor.mean('frame') > 42) return 'frames';
    if (
      (!this.scenePaused &&
        (this.monitor.mean('simulation') > 35 ||
          this.monitor.mean('inference') > 20)) ||
      this.monitor.mean('queue') > 1
    )
      return 'latency';
    if (
      this.mobile &&
      this.mode === 'auto' &&
      (!this.frameMs || this.frameMs > 25)
    )
      return 'mobile';
    return '';
  }
  allowance(now: number) {
    if (now - this.#window >= 1000) {
      this.#spent = 0;
      this.#window = now;
    }
    if (this.reason) return 0;
    const busy =
      this.monitor.mean('utilization') > 0.65 ||
      this.monitor.mean('overhead') > 5;
    const budget = Math.min(
      this.limits.duty,
      this.mobile ? 35 : Infinity,
      busy ? 10 : Infinity,
    );
    return Math.max(
      0,
      Math.floor(Math.min(this.mobile ? 3 : 8, budget - this.#spent)),
    );
  }
  charge(elapsed: number) {
    this.#spent += Math.max(1, elapsed);
  }
}
