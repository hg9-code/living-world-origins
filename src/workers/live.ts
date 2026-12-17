import type { Choice } from '../rl/policy';
import { type Frame, pinned } from './protocol';
import { width } from './codec';
import type { WorkerPool } from './pool';
import type { AdaptiveTrainingScheduler } from './scheduler';

export class LiveSession {
  readonly simulation;
  readonly inference;
  private history: (Choice | null)[][] = [];
  private checkpoint = '';
  private epoch = 0;
  private capacity = 0;
  private current!: Frame;
  private approval = '';
  private busy = false;
  private pending = false;
  private onFrame: (frame: Frame) => void = () => {};
  private timer?: ReturnType<typeof setTimeout>;
  paused = false;
  get frame() {
    return this.current;
  }
  constructor(
    pool: WorkerPool,
    readonly scheduler: AdaptiveTrainingScheduler,
    private base: string,
    private fault: (message: string) => void,
  ) {
    this.simulation = pool.create('simulation');
    this.inference = pool.create('inference');
  }
  async open(text = this.base, approval = pinned) {
    await Promise.all([this.simulation.ready(), this.inference.ready()]);
    return this.reset(text, approval);
  }
  private async initialize(text: string, approval: string) {
    const t = performance.now();
    if (approval !== pinned)
      await this.inference.run('load', {
        checkpoint: this.base,
        approval: pinned,
      });
    await this.inference.run('load', { checkpoint: text, approval });
    this.scheduler.monitor.add('loading', performance.now() - t);
    this.current = await this.simulation.run('open', {
      seed: 460000000,
      capacity: this.capacity,
    });
  }
  async reset(
    text = this.checkpoint || this.base,
    approval = this.approval || pinned,
  ) {
    if (this.pending) throw Error('Reset pending');
    this.pending = true;
    try {
      while (this.busy) await new Promise((resolve) => setTimeout(resolve, 10));
      this.capacity = this.scheduler.limits.capacity;
      await this.initialize(text, approval);
      this.history = [];
      this.checkpoint = text;
      this.approval = approval;
      this.epoch++;
      this.onFrame(this.current);
      return this.current;
    } finally {
      this.pending = false;
    }
  }
  private async decisions() {
    const { active, senses } = this.current;
    const actions: (Choice | null)[] = [null, null, null, null];
    const batch = this.scheduler.limits.batch;
    for (let i = 0; i < active.length; i += batch) {
      const ids = active.slice(i, i + batch);
      const rows = new Float64Array(ids.length * width);
      ids.forEach((id, j) =>
        rows.set(senses.subarray(id * width, (id + 1) * width), j * width),
      );
      const result = await this.inference.run('infer', { ids, senses: rows });
      if (result.length !== ids.length) throw Error('Inference count');
      ids.forEach((id, j) => (actions[id] = result[j]));
    }
    return actions;
  }
  async advance() {
    const start = performance.now();
    const actions = await this.decisions();
    const m = this.scheduler.monitor;
    m.add('inference', performance.now() - start);
    this.current = await this.simulation.run('step', {
      round: this.current.round,
      actions,
      epoch: this.epoch,
    });
    this.history.push(actions);
    m.add('simulation', this.simulation.lastMs);
    m.add('overhead', this.simulation.overhead);
    return this.current;
  }
  private async recover() {
    const history = this.history.slice();
    for (const lane of [this.simulation, this.inference])
      if (lane.state === 'failed') await lane.recover();
    await this.initialize(this.checkpoint, this.approval);
    this.history = [];
    for (const expected of history) {
      await this.advance();
      if (this.history.at(-1)!.some((a, i) => a !== expected[i]))
        throw Error('Recovery divergence');
    }
  }
  start(onFrame: (frame: Frame) => void) {
    this.onFrame = onFrame;
    let due = performance.now() + 360;
    const tick = async () => {
      if (
        !this.paused &&
        !this.pending &&
        this.current.round < 180 &&
        this.current.view.bodies.some((b) => b.active)
      ) {
        this.busy = true;
        try {
          onFrame(await this.advance());
        } catch (error) {
          try {
            await this.recover();
            onFrame(this.current);
            this.fault('Recovered worker');
          } catch {
            this.paused = true;
            this.fault('Replay stopped: ' + String(error));
          }
        } finally {
          this.busy = false;
        }
      }
      due = Math.max(performance.now(), due + 360);
      this.timer = setTimeout(tick, due - performance.now());
    };
    this.timer = setTimeout(tick, 360);
  }
  close() {
    clearTimeout(this.timer);
  }
}
