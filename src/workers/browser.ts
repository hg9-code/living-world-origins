import { requireWebCrypto } from '../webcrypto';
import type { Factory } from './pool';
export const browserWorker: Factory = (role, receive, fail) => {
  requireWebCrypto();
  const worker = new Worker(new URL('./entry.ts', import.meta.url), {
    type: 'module',
    name: role,
  });
  worker.onmessage = (e) => receive(e.data);
  worker.onerror = (e) => fail(Error(e.message));
  worker.onmessageerror = () => fail(Error('Unreadable worker message'));
  return {
    post: (packet, list) => worker.postMessage(packet, list),
    close: () => worker.terminate(),
  };
};
