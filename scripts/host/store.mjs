import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  openSync,
  fsyncSync,
  closeSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const DatabaseSync = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
if (!DatabaseSync)
  throw Error(
    'Dedicated hosts require Node.js 24. Browser gameplay can still use Node 20.19.2.',
  );

export function requireOk(value, reason = 'Rejected') {
  if (!value) throw Error(reason);
}
export const hash = (s) => createHash('sha256').update(s).digest('hex');
export const revision = (s) => JSON.parse(s.data).revision;
export class WorldSnapshotTransfer {
  static export(path, s) {
    const tmp = path + '.' + randomUUID() + '.tmp';
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      writeFileSync(fd, JSON.stringify(s));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  }
  static async read(path, engine) {
    requireOk(statSync(path).size < 128000);
    const s = JSON.parse(readFileSync(path, 'utf8'));
    await engine.restore(s);
    return s;
  }
}
export class HostRecoveryManager {
  constructor(dir, scope) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // A process-lifetime SQLite writer lock is released by the OS even on a crash.
    this.lock = new DatabaseSync(join(dir, 'lock.sqlite'));
    this.lock.exec('BEGIN IMMEDIATE');
    const db = (this.db = new DatabaseSync(join(dir, 'world.sqlite')));
    db.exec(`PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS commits(seq INTEGER PRIMARY KEY, digest TEXT, primaryCopy TEXT, mirror TEXT);
 CREATE TABLE IF NOT EXISTS scope(name TEXT PRIMARY KEY);`);
    const old = db.prepare('SELECT name FROM scope').get();
    if (old) requireOk(old.name === scope, 'Different authority scope');
    else db.prepare('INSERT INTO scope VALUES(?)').run(scope);
    this.row = db
      .prepare('SELECT * FROM commits ORDER BY seq DESC LIMIT 1')
      .get();
  }
  async load(engine) {
    if (!this.row) return null;
    for (const copy of [this.row.primaryCopy, this.row.mirror]) {
      if (!copy || hash(copy) !== this.row.digest) continue;
      const state = JSON.parse(copy);
      await engine.restore(state.snapshot);
      this.current = state;
      return state;
    }
    throw Error('Committed head damaged. Refusing rollback');
  }
  save(state) {
    const prev = this.current;
    if (prev) {
      const a = JSON.parse(prev.snapshot.data),
        b = JSON.parse(state.snapshot.data);
      requireOk(
        a.session === b.session &&
          state.term >= prev.term &&
          b.revision >= a.revision &&
          b.regions[0].tick >= a.regions[0].tick &&
          (a.revision !== b.revision ||
            prev.snapshot.hash === state.snapshot.hash),
        'Stale checkpoint',
      );
    }
    const text = JSON.stringify(state),
      db = this.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        'INSERT INTO commits(digest,primaryCopy,mirror) VALUES(?,?,?)',
      ).run(hash(text), text, text);
      db.exec(
        'DELETE FROM commits WHERE seq < (SELECT max(seq) FROM commits)-2; COMMIT',
      );
      this.current = state;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  close() {
    this.db.close();
    this.lock.close();
  }
}
