// Memory of one planner worker (M2R.1 benchmark): run in a fresh process
// per measurement. kind = bundled (scripts/host/planner-worker.mjs, the
// Dedicated Host's worker) or vite (the M2R worker, kept in
// scripts/bench/legacy-planner-worker.mjs for this comparison only).
// Prints JSON: process RSS before the worker, once it is ready and after
// one search; the worker's own V8 heap (getHeapStatistics); start-up time.
//   node scripts/bench/planner-memory.mjs <bundled|vite> <request.json>
import { readFileSync } from 'node:fs';
import { WorkerPlanner } from '../host/planner-pool.mjs';

const [kind, file] = process.argv.slice(2);
const req = JSON.parse(readFileSync(file, 'utf8'));
const script = kind === 'vite' ? new URL('./legacy-planner-worker.mjs', import.meta.url) : undefined;
const mb = (b) => Math.round((b / 1048576) * 10) / 10;
global.gc?.();
const base = process.memoryUsage().rss;
const pool = new WorkerPlanner({ workers: 1, script });
const t0 = performance.now();
// Start the worker and wait until it has loaded its planner.
const slot = pool.spawn();
while (!slot.ready) await new Promise((r) => setTimeout(r, 5));
const startMs = performance.now() - t0;
await new Promise((r) => setTimeout(r, 50));
const ready = process.memoryUsage().rss;
const heapReady = (await pool.memory())[0];
pool.submit(req);
await pool.settle([req.id]);
const r = pool.result(req.id);
const after = process.memoryUsage().rss;
const heapAfter = (await pool.memory())[0];
console.log(
  JSON.stringify({
    kind,
    ok: r.ok,
    searchMs: Math.round(r.ms),
    startMs: Math.round(startMs),
    rssBaseMB: mb(base),
    rssReadyMB: mb(ready),
    rssAfterMB: mb(after),
    workerRssReadyMB: mb(ready - base),
    workerRssAfterMB: mb(after - base),
    workerHeapReadyMB: mb(heapReady.usedHeap),
    workerHeapAfterMB: mb(heapAfter.usedHeap),
    workerHeapTotalAfterMB: mb(heapAfter.totalHeap),
  }),
);
await pool.close();
