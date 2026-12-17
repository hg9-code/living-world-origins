import { Worker } from 'node:worker_threads';
export function nodePort(role, receive, fail) {
  const w = new Worker(new URL('./thread.mjs', import.meta.url), {
    workerData: role,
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
