// Durable checkpoints of a P2P world in the browser (IndexedDB).
//
// One object store holds world records (consensus state: term, vote,
// committed and accepted heads, roster keys), another the sealed world
// snapshots by hash. `commit` writes the consensus record, the snapshots it
// names and the pruning of older snapshots in ONE readwrite transaction:
// IndexedDB transactions are atomic, so a crash leaves either the previous
// or the new checkpoint, never a mix. Every snapshot read is verified
// against its SHA-256; a corrupt record is reported and never used.
// The browser may evict storage (quota, user action, private mode): the
// node requests persistence where supported and reports the result. A
// world is also replicated on every voter peer and can be exported.
import { digest } from '../peer/fields';
import type { Durable } from './consensus';

export type WorldRecord = {
  world: string;
  /** Signaling room secret (base64url); kept local, never sent to the relay. */
  invite: string;
  model: string;
  radius: number;
  seed: number;
  created: number;
  /** Consensus state; null for an observer. */
  durable: Durable | null;
  /** Public keys (SPKI, base64) of every voter ever in the roster, by peer id. */
  keys: Record<string, string>;
  /** The role this browser chose for the world (kept across restarts). */
  want?: 'voter' | 'observer' | 'trainer';
};
export type StateRecord = { hash: string; world: string; tick: number; data: string; savedAt: number };
export type StoredIdentity = { publicKey: CryptoKey; privateKey: CryptoKey; spki: string };
export type Estimate = { usage: number | null; quota: number | null; persisted: boolean | null };

export interface WorldStorage {
  readonly kind: 'indexeddb' | 'memory';
  readonly durable: boolean;
  identity(): Promise<StoredIdentity | undefined>;
  saveIdentity(i: StoredIdentity): Promise<void>;
  worlds(): Promise<WorldRecord[]>;
  saveWorld(w: WorldRecord): Promise<void>;
  removeWorld(world: string): Promise<void>;
  /** Atomic: world record + new snapshots + prune snapshots not in `keep`. */
  commit(w: WorldRecord, states: StateRecord[], keep: string[]): Promise<void>;
  /** A verified snapshot, `undefined` if absent; throws `Corrupt` on a hash mismatch. */
  state(hash: string): Promise<StateRecord | undefined>;
  estimate(): Promise<Estimate>;
  requestPersist(): Promise<boolean | null>;
}
export class CorruptState extends Error {
  constructor(readonly hash: string) {
    super('Corrupt checkpoint ' + hash.slice(0, 12));
  }
}
async function verified(r: StateRecord | undefined) {
  if (!r) return undefined;
  if (typeof r.data !== 'string' || (await digest(r.data)) !== r.hash) throw new CorruptState(r.hash);
  return r;
}
async function estimate(): Promise<Estimate> {
  const s = globalThis.navigator?.storage;
  const e = await s?.estimate?.().catch(() => undefined);
  const persisted = (await s?.persisted?.().catch(() => null)) ?? null;
  return { usage: e?.usage ?? null, quota: e?.quota ?? null, persisted };
}

const DB = 'origins-p2p-v1';
export class IdbStorage implements WorldStorage {
  readonly kind = 'indexeddb' as const;
  readonly durable = true;
  private constructor(private db: IDBDatabase) {}
  static open(name = DB): Promise<IdbStorage> {
    return new Promise((ok, fail) => {
      if (!globalThis.indexedDB) return fail(Error('IndexedDB unavailable'));
      const q = indexedDB.open(name, 1);
      q.onupgradeneeded = () => {
        q.result.createObjectStore('meta');
        q.result.createObjectStore('worlds', { keyPath: 'world' });
        q.result.createObjectStore('states', { keyPath: 'hash' }).createIndex('world', 'world');
      };
      q.onsuccess = () => {
        const db = q.result;
        db.onversionchange = () => db.close();
        ok(new IdbStorage(db));
      };
      q.onerror = () => fail(q.error ?? Error('IndexedDB open failed'));
      q.onblocked = () => fail(Error('IndexedDB blocked by another tab'));
    });
  }
  private tx<T>(stores: string[], mode: IDBTransactionMode, f: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
    return new Promise((ok, fail) => {
      let t: IDBTransaction;
      try {
        t = this.db.transaction(stores, mode, { durability: 'strict' } as IDBTransactionOptions);
      } catch (e) {
        return fail(e);
      }
      let req: IDBRequest<T> | void;
      try {
        req = f(t);
      } catch (e) {
        t.abort();
        return fail(e);
      }
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = () => fail(t.error ?? Error('IndexedDB write failed'));
      t.onabort = () => fail(t.error ?? Error('IndexedDB transaction aborted'));
    });
  }
  identity() {
    return this.tx<StoredIdentity>(['meta'], 'readonly', (t) => t.objectStore('meta').get('identity'));
  }
  async saveIdentity(i: StoredIdentity) {
    await this.tx(['meta'], 'readwrite', (t) => void t.objectStore('meta').put(i, 'identity'));
  }
  async worlds() {
    return (await this.tx<WorldRecord[]>(['worlds'], 'readonly', (t) => t.objectStore('worlds').getAll())) ?? [];
  }
  async saveWorld(w: WorldRecord) {
    await this.tx(['worlds'], 'readwrite', (t) => void t.objectStore('worlds').put(w));
  }
  async removeWorld(world: string) {
    await this.tx(['worlds', 'states'], 'readwrite', (t) => {
      t.objectStore('worlds').delete(world);
      const idx = t.objectStore('states').index('world').openCursor(IDBKeyRange.only(world));
      idx.onsuccess = () => {
        const c = idx.result;
        if (c) {
          c.delete();
          c.continue();
        }
      };
    });
  }
  async commit(w: WorldRecord, states: StateRecord[], keep: string[]) {
    const keepSet = new Set(keep);
    await this.tx(['worlds', 'states'], 'readwrite', (t) => {
      const st = t.objectStore('states');
      for (const s of states) st.put(s);
      t.objectStore('worlds').put(w);
      const cur = st.index('world').openCursor(IDBKeyRange.only(w.world));
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) return;
        if (!keepSet.has((c.value as StateRecord).hash)) c.delete();
        c.continue();
      };
    });
  }
  async state(hash: string) {
    return verified(await this.tx<StateRecord>(['states'], 'readonly', (t) => t.objectStore('states').get(hash)));
  }
  estimate = estimate;
  async requestPersist() {
    const s = globalThis.navigator?.storage;
    if (!s?.persist) return null;
    return s.persist().catch(() => null);
  }
  /** Test hook: overwrite a stored snapshot's data without fixing its hash. */
  async tamper(hash: string) {
    const r = await this.tx<StateRecord>(['states'], 'readonly', (t) => t.objectStore('states').get(hash));
    if (!r) return false;
    await this.tx(['states'], 'readwrite', (t) => void t.objectStore('states').put({ ...r, data: r.data.replace(/"tick":(\d+)/, (_m, n) => '"tick":' + (Number(n) + 1)) }));
    return true;
  }
}

/** Non-durable fallback when IndexedDB is unavailable: such a peer can observe, never vote. */
export class MemoryStorage implements WorldStorage {
  readonly kind = 'memory' as const;
  readonly durable = false;
  private id?: StoredIdentity;
  private w = new Map<string, WorldRecord>();
  private s = new Map<string, StateRecord>();
  async identity() {
    return this.id;
  }
  async saveIdentity(i: StoredIdentity) {
    this.id = i;
  }
  async worlds() {
    return [...this.w.values()].map((x) => structuredClone(x));
  }
  async saveWorld(w: WorldRecord) {
    this.w.set(w.world, structuredClone(w));
  }
  async removeWorld(world: string) {
    this.w.delete(world);
    for (const [k, v] of this.s) if (v.world === world) this.s.delete(k);
  }
  async commit(w: WorldRecord, states: StateRecord[], keep: string[]) {
    for (const s of states) this.s.set(s.hash, { ...s });
    this.w.set(w.world, structuredClone(w));
    const k = new Set(keep);
    for (const [h, v] of this.s) if (v.world === w.world && !k.has(h)) this.s.delete(h);
  }
  async state(hash: string) {
    return verified(this.s.get(hash));
  }
  estimate = estimate;
  async requestPersist() {
    return null;
  }
}

/** Backup file: one committed world state, its consensus head and roster keys. */
export type Backup = { format: 'origins-p2p-backup'; version: 1; world: string; model: string; radius: number; seed: number; head: Durable['committed']; term: number; keys: Record<string, string>; data: string; hash: string; exported: string };
export async function makeBackup(w: WorldRecord, s: StateRecord): Promise<Backup> {
  if (!w.durable) throw Error('Only a replica holds committed state');
  if (s.hash !== w.durable.committed.hash) throw Error('Backup must be the committed head');
  return { format: 'origins-p2p-backup', version: 1, world: w.world, model: w.model, radius: w.radius, seed: w.seed, head: w.durable.committed, term: w.durable.term, keys: w.keys, data: s.data, hash: s.hash, exported: new Date().toISOString() };
}
export async function readBackup(text: string): Promise<Backup> {
  if (text.length > 200000) throw Error('Backup too large');
  const b = JSON.parse(text) as Backup;
  if (b?.format !== 'origins-p2p-backup' || b.version !== 1 || typeof b.data !== 'string' || typeof b.hash !== 'string') throw Error('Not an Origins P2P backup');
  if ((await digest(b.data)) !== b.hash || b.head?.hash !== b.hash) throw Error('Backup integrity check failed');
  return b;
}
