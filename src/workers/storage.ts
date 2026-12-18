import { requireWebCrypto } from '../webcrypto';
import { decode, type Entry } from './models';
import type { Review } from './protocol';
export interface ComputeNode {
  version: 1;
  slots: number;
  maxBytes: number;
}
export interface TrainingJob {
  version: 1;
  job: number;
  seed: number;
  episodes: number;
  checkpoint?: string;
}
export interface TrainingJobScheduler {
  allowance(now: number): number;
  charge(ms: number): void;
}
export interface ModelUpdate {
  version: 1;
  job: number;
  hash: string;
  reference: string;
  review?: Review;
}
export interface CheckpointStore {
  write(slot: Slot, text: string, review?: Review): Promise<void>;
  read(slot: Slot): Promise<string>;
}
type Slot = 'approved' | 'candidate' | 'replica' | 'peer';
type RecordV1 = {
  version: 1;
  slot: Slot;
  checkpoint: string;
  review?: Entry['review'];
  checksum: string;
};
async function digest(v: unknown) {
  const buffer = await requireWebCrypto().digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(v)),
  );
  return Array.from(new Uint8Array(buffer)).join('-');
}
export async function seal(
  slot: Slot,
  checkpoint: string,
  review?: Review,
): Promise<RecordV1> {
  if (checkpoint.length > 500000) throw Error('Storage budget exceeded');
  const { id } = await decode(checkpoint);
  if (review && review.hash !== id) throw Error('Review mismatch');
  const body = { version: 1 as const, slot, checkpoint, review };
  return { ...body, checksum: await digest(body) };
}
export async function recover(records: RecordV1[], slot: Slot) {
  for (const r of records) {
    try {
      if (r.version !== 1 || r.slot !== slot) continue;
      if ((await seal(slot, r.checkpoint, r.review)).checksum === r.checksum)
        return r.checkpoint;
    } catch {
      continue;
    }
  }
  throw Error('No valid local checkpoint');
}
export class IndexedStore implements CheckpointStore {
  private async open() {
    return new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('origins-local-v1', 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore('versions');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(Error('Storage blocked'));
    });
  }
  async write(slot: Slot, text: string, review?: Review) {
    const entry = await seal(slot, text, review);
    // WebCrypto awaits cannot keep an IndexedDB transaction alive.
    // Rotate only a verified predecessor that still matches at commit.
    const good = await this.read(slot).catch(() => undefined);
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('versions', 'readwrite');
        const store = tx.objectStore('versions'),
          prior = store.get(slot);
        prior.onsuccess = () => {
          if (good && prior.result?.checkpoint === good && good !== text)
            store.put(prior.result, slot + '-previous');
          store.put(entry, slot);
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () =>
          reject(tx.error ?? Error('Storage quota or transaction failure'));
      });
    } finally {
      db.close();
    }
  }
  async read(slot: Slot) {
    const db = await this.open();
    try {
      const versions = await new Promise<RecordV1[]>((resolve, reject) => {
        const tx = db.transaction('versions', 'readonly');
        const store = tx.objectStore('versions');
        const a = store.get(slot),
          b = store.get(slot + '-previous');
        tx.oncomplete = () => resolve([a.result, b.result].filter(Boolean));
        tx.onabort = () => reject(tx.error);
      });
      return await recover(versions, slot);
    } finally {
      db.close();
    }
  }
}
