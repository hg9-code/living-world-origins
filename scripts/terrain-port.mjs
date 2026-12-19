import { Worker } from 'node:worker_threads';
// Worker factory for the terrain role backed by a Node worker thread.
export function terrainNodePort(role, receive, fail) {
  const w = new Worker(new URL('./terrain-thread.mjs', import.meta.url), {
    execArgv: [],
  });
  let stopped = false;
  w.on('message', receive);
  w.on('error', fail);
  w.on('exit', (code) => {
    if (!stopped) fail(Error('Worker exited ' + code));
  });
  return {
    post: (value, list) => w.postMessage(value, list),
    close() {
      stopped = true;
      void w.terminate();
    },
  };
}
