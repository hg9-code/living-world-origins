import { pinned, validate, envelope, type Review } from '../workers/protocol';
import { stride } from '../workers/codec';
import { decode } from '../workers/models';
import {
  AdaptiveTrainingScheduler,
  ComputePerformanceMonitor,
} from '../workers/scheduler';
import { WorkerPool } from '../workers/pool';
import { browserWorker } from '../workers/browser';
import { exact } from './wire';

export function experiences(text: string) {
  const b = JSON.parse(text);
  if (
    !exact(b, 'version observation action policy episode seed count rows') ||
    b.version !== 1 ||
    b.observation !== 1 ||
    b.action !== 1 ||
    b.policy !== pinned ||
    b.seed !== 460000000 ||
    b.episode !== 1 ||
    !Array.isArray(b.rows) ||
    b.count !== b.rows.length / stride ||
    !Number.isInteger(b.count) ||
    b.count < 1 ||
    b.count > 8 ||
    !b.rows.every(Number.isFinite)
  )
    throw Error('Experience schema');
  const rows = new Float64Array(b.rows);
  validate(
    { ...envelope(1, 1, 1, 'batch', rows), type: 'result' },
    'simulation',
    false,
  );
  for (let i = 0; i < rows.length; i += stride)
    if (rows[i] !== 2 || rows[i + 1] !== 1 || Math.abs(rows[i + 4]) > 1000)
      throw Error('Experience provenance');
  return b.count;
}
export async function compatible(
  text: string,
  episodes: number,
  steps: number,
  hash: string,
) {
  const { model, id } = await decode(text);
  if (
    id !== hash ||
    model.episode !== 7500 + episodes ||
    model.steps !== 178535 + steps ||
    steps < episodes ||
    steps > 48 * episodes ||
    model.config.seed !== 713 ||
    model.config.episodes !== 12000 ||
    model.config.alpha !== 0.1 ||
    model.config.gamma !== 0.94 ||
    !exact(
      model,
      'modelVersion algorithm observationVersion actionVersion config episode steps table validation',
    ) ||
    !exact(model.config, 'episodes seed alpha gamma') ||
    JSON.stringify({ model, sha256: id }) !== text
  )
    throw Error('Candidate mismatch');
}
export type Result = {
  text: string;
  steps: number;
  elapsed: number;
  util: number;
  review: Review;
};
export class Compute {
  pool = new WorkerPool(browserWorker, 1);
  scheduler = new AdaptiveTrainingScheduler(
    new ComputePerformanceMonitor(),
    matchMedia('(pointer:coarse)').matches,
  );
  constructor(readonly base: string) {
    this.scheduler.mode = 'auto';
  }
  async run(episodes: number, progress: (done: number) => void) {
    const worker = this.pool.create('training');
    try {
      await worker.ready();
      await worker.run('restore', this.base);
      let p = await worker.run('resume', null);
      const start = performance.now();
      while (p.episode < 7500 + episodes) {
        this.scheduler.hidden = document.hidden;
        const memory = (
          performance as Performance & {
            memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
          }
        ).memory;
        this.scheduler.pressure =
          !!memory && memory.usedJSHeapSize > memory.jsHeapSizeLimit * 0.8;
        const ms = this.scheduler.allowance(performance.now());
        if (worker.state === 'terminated') throw Error('Cancelled');
        if (!ms) {
          await new Promise((r) => setTimeout(r, 80));
          continue;
        }
        const begin = performance.now();
        p = await worker.run('train', {
          episodes: Math.min(
            this.scheduler.mobile ? 2 : 16,
            7500 + episodes - p.episode,
          ),
          ms,
        });
        this.scheduler.charge(performance.now() - begin);
        progress(p.episode - 7500);
      }
      const elapsed = performance.now() - start;
      const text = await worker.run('checkpoint', null);
      const review = await worker.run('evaluate', {
        candidate: text,
        incumbent: this.base,
      });
      return {
        text,
        review,
        steps: p.steps - 178535,
        elapsed,
        util: worker.utilization,
      };
    } finally {
      worker.terminate();
    }
  }
}
