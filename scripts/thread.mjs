import { workerData, parentPort } from 'node:worker_threads';
import { createServer } from 'vite';
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { runtime } = await vite.ssrLoadModule('/src/workers/runtime.ts');
const { transfers } = await vite.ssrLoadModule('/src/workers/protocol.ts');
const handle = runtime(workerData);
parentPort.on('message', async (packet) => {
  const reply = await handle(packet);
  parentPort.postMessage(reply, transfers(reply.payload));
});
