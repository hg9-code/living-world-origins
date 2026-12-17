import { createServer } from 'vite';
import { nodePort } from './node-port.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { WorkerPool } = await vite.ssrLoadModule('/src/workers/pool.ts');
const { simulate, TrainingSession } = await vite.ssrLoadModule(
  '/src/workers/runtime.ts',
);
const pool = new WorkerPool(nodePort, 3);
const hash = (v) => createHash('sha256').update(v).digest('hex');
const path = 'runs/local';
mkdirSync(path, { recursive: true });
async function train(worker, total, seed) {
  let progress = await worker.run('start', seed);
  while (progress.episode < total)
    progress = await worker.run('train', {
      episodes: Math.min(64, total - progress.episode),
      ms: 15,
    });
  await worker.run('pause', null);
  const text = await worker.run('checkpoint', null);
  await worker.run('stop', null);
  return { text, progress };
}
try {
  if (process.argv[2] === 'train') {
    const lanes = [pool.create('training'), pool.create('training')];
    await Promise.all(lanes.map((w) => w.ready()));
    const results = await Promise.all(
      lanes.map((w, i) => train(w, 1500, 713 + i)),
    );
    const base = readFileSync('public/models/q1.json', 'utf8');
    for (const [i, result] of results.entries()) {
      const { text, progress } = result;
      const review = await lanes[i].run('evaluate', {
        candidate: text,
        incumbent: base,
      });
      const file = path + '/' + hash(text);
      writeFileSync(file + '.json', text);
      writeFileSync(file + '.review.json', JSON.stringify(review, null, 2));
      console.log(
        file,
        progress,
        review.candidate.success,
        'passed',
        review.passed,
      );
    }
  } else {
    const sim = [pool.create('simulation'), pool.create('simulation')];
    const learning = pool.create('training');
    await Promise.all(pool.list().map((w) => w.ready()));
    const samples = [];
    const work = Array.from({ length: 24 }, (_, i) => ({
      seed: 510000000 + i,
      rounds: 80,
    }));
    const transfer = [];
    for (const length of [0, 320, 32768]) {
      const times = [];
      for (let i = 0; i < 32; i++) {
        const start = performance.now();
        await sim[0].run('probe', new Float64Array(length));
        times.push(performance.now() - start);
      }
      transfer.push({
        bytes: length * 8,
        roundTripMs: times.reduce((x, y) => x + y) / times.length,
      });
    }
    const reference = work.map(({ seed, rounds }) => simulate(seed, rounds));
    let expected = '';
    for (let rep = 0; rep < 3; rep++)
      for (const workers of [0, 1, 2])
        for (const enabled of [false, true]) {
          let local = new TrainingSession();
          const start = performance.now();
          let training = enabled && workers ? train(learning, 1000, 713) : null;
          const states = [];
          if (!workers) {
            for (const { seed, rounds } of work)
              states.push(simulate(seed, rounds));
            if (enabled) {
              local.start(713);
              while (local.progress().episode < 1000)
                local.train({
                  episodes: Math.min(64, 1000 - local.progress().episode),
                  ms: 15,
                });
              training = Promise.resolve({
                progress: local.progress(),
                text: await local.save(),
              });
            }
          } else {
            await Promise.all(
              sim.slice(0, workers).map(async (w, j) => {
                for (let i = j; i < work.length; i += workers)
                  states[i] = await w.run('simulate', work[i]);
              }),
            );
          }
          const simTime = performance.now() - start;
          const result = await training;
          const elapsedMs = performance.now() - start;
          if (states.some((s, i) => s !== reference[i]))
            throw Error('Replay mismatch');
          if (result) {
            expected ||= hash(result.text);
            if (expected !== hash(result.text))
              throw Error('Training mismatch');
          }
          const rounds = states.reduce(
            (n, s) => n + JSON.parse(s).actions.length,
            0,
          );
          samples.push({
            rep,
            simulationWorkers: workers,
            enabled,
            rounds,
            elapsedMs,
            simTime,
            roundsPerSecond: (1000 * rounds) / elapsedMs,
            updates: result?.progress.steps ?? 0,
            updatesPerSecond:
              (1000 * (result?.progress.steps ?? 0)) / elapsedMs,
            rss: process.memoryUsage().rss,
          });
        }
    const report = {
      cpu: cpus()[0].model,
      node: process.version,
      work,
      transfer,
      samples,
      expected,
    };
    writeFileSync(path + '/benchmark.json', JSON.stringify(report, null, 2));
    console.table(samples);
    console.table(transfer);
  }
} finally {
  pool.terminate();
  await vite.close();
}
