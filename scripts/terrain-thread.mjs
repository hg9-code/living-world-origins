// Node worker thread running the terrain runtime (tests and benchmarks).
import { parentPort } from 'node:worker_threads';
import { createServer } from 'vite';
const vite = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { terrainRuntime } = await vite.ssrLoadModule('/src/biosphere/terrain-runtime.ts');
const { transfers } = await vite.ssrLoadModule('/src/workers/protocol.ts');
const handle = terrainRuntime();
parentPort.on('message', (packet) => {
  const reply = handle(packet);
  parentPort.postMessage(reply, transfers(reply.payload));
});
