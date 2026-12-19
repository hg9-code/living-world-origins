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
/**
 * Terrain patch workers (Phase 12A.1R.2-OPT.2). Unlike the learning roles
 * they do not require Web Crypto: terrain presentation must keep working on
 * insecure LAN origins where crypto.subtle is unavailable.
 */
export const terrainWorker: Factory = (role, receive, fail) => {
  const worker = new Worker(
    new URL('../biosphere/terrain-worker.ts', import.meta.url),
    { type: 'module', name: role },
  );
  worker.onmessage = (e) => receive(e.data);
  worker.onerror = (e) => fail(Error(e.message || 'Terrain worker error'));
  worker.onmessageerror = () => fail(Error('Unreadable worker message'));
  return {
    post: (packet, list) => worker.postMessage(packet, list),
    close: () => worker.terminate(),
  };
};
