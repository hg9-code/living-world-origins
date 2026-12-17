import { browserWorker } from '../src/workers/browser';
import { WorkerPool } from '../src/workers/pool';
import { TrainingSession, simulate } from '../src/workers/runtime';
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
document.querySelector('button').onclick = async function () {
  this.disabled = true;
  const output = document.querySelector('pre');
  const pool = new WorkerPool(browserWorker, 3);
  try {
    const sims = [pool.create('simulation'), pool.create('simulation')];
    const trainer = pool.create('training');
    await Promise.all(pool.list().map((w) => w.ready()));
    const work = Array.from({ length: 24 }, (_, i) => ({
      seed: 510000000 + i,
      rounds: 80,
    }));
    const reference = work.map((w) => simulate(w.seed, w.rounds));
    const rows = [];
    for (let rep = 0; rep < 3; rep++)
      for (const workers of [0, 1, 2])
        for (const enabled of [false, true]) {
          output.textContent = JSON.stringify(rows) + '\nRunning…';
          const times = [await frame()];
          let running = true;
          function sample(t) {
            if (running) {
              times.push(t);
              requestAnimationFrame(sample);
            }
          }
          requestAnimationFrame(sample);
          const results = [];
          async function train() {
            let p = await trainer.run('start', 713);
            while (p.episode < 1000)
              p = await trainer.run('train', {
                episodes: Math.min(64, 1000 - p.episode),
                ms: 15,
              });
            await trainer.run('stop', null);
          }
          if (workers) {
            await Promise.all([
              ...sims.slice(0, workers).map(async (w, j) => {
                for (let i = j; i < work.length; i += workers)
                  results[i] = await w.run('simulate', work[i]);
              }),
              enabled ? train() : null,
            ]);
          } else {
            for (const w of work) results.push(simulate(w.seed, w.rounds));
            if (enabled) {
              const job = new TrainingSession();
              job.start(713);
              while (job.progress().episode < 1000)
                job.train({
                  episodes: Math.min(64, 1000 - job.progress().episode),
                  ms: 15,
                });
            }
          }
          await frame();
          await frame();
          running = false;
          if (reference.some((s, i) => s !== results[i]))
            throw Error('Replay mismatch');
          const intervals = times.slice(1).map((t, i) => t - times[i]);
          rows.push({ rep, workers, enabled, intervals });
        }
    output.textContent = JSON.stringify(rows);
  } catch (e) {
    output.textContent = 'Error ' + e;
  } finally {
    pool.terminate();
    this.disabled = false;
  }
};
