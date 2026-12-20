// Voyage planning worker thread (vessels-2; bundled since M2R.1). Imports
// the prebuilt planner core (dist-host/planner-core.mjs, plain JavaScript
// from scripts/host/bundle-planner.mjs): no Vite loader and no TypeScript
// transpilation at runtime. Answers one request at a time:
// { id, req } → { id, result, cpuMs }. It receives plain request data and
// returns plain route data; it holds no world state between requests
// (besides the pure terrain caches of `worldOf`) and can never write to
// the host's world.
import { parentPort, workerData } from 'node:worker_threads';

const fault = workerData?.fault ?? '';
const { planVoyage, worldOf } = await import(workerData?.bundle ?? new URL('../../dist-host/planner-core.mjs', import.meta.url).href);
const cpu = () => {
  const u = typeof process.threadCpuUsage === 'function' ? process.threadCpuUsage() : process.cpuUsage();
  return (u.user + u.system) / 1000;
};

parentPort.on('message', ({ id, req }) => {
  // Fault injection for the host checks only (workerData.fault).
  if (fault === 'crash') throw new Error('injected planner crash');
  if (fault === 'hang') for (;;);
  const c0 = cpu();
  const w = worldOf(req.world.radius, req.world.seed, req.world.model);
  const result = planVoyage(w, req);
  parentPort.postMessage({ id, result, cpuMs: Math.round((cpu() - c0) * 10) / 10 });
});
parentPort.postMessage({ ready: true });
