// BENCHMARK ONLY (M2R.1): the M2R planner worker, kept to measure the
// memory of the old design next to the bundled worker
// (scripts/host/planner-worker.mjs). Never used by the Dedicated Host.
//
// Voyage planning worker thread (vessels-2, M2R). Loads the headless
// planner through its own Vite SSR loader, then answers one request at a
// time: { id, req } → { id, result, cpuMs }. It receives plain request data
// and returns plain route data; it holds no world state between requests
// and can never write to the host's world.
import { parentPort, workerData } from 'node:worker_threads';
import { createServer } from 'vite';

const fault = workerData?.fault ?? '';
const loader = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { planVoyage } = await loader.ssrLoadModule('/src/transport/plan.ts');
const { worldOf } = await loader.ssrLoadModule('/src/biosphere/authority.ts');
await loader.close();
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
