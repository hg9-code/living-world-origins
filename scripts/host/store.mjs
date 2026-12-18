import {
  realpathSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  openSync,
  fsyncSync,
  closeSync,
  statSync,
} from 'node:fs';
import { vaultPath, requireOk } from './security.mjs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const DatabaseSync = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;
if (!DatabaseSync)
  throw Error(
    'Dedicated hosts require Node.js 24. Browser gameplay can still use Node 20.19.2.',
  );

export { requireOk };
export const hash = (s) => createHash('sha256').update(s).digest('hex');

export class WorldSnapshotTransfer {
  // Read only, for pre-vault worlds. A legacy record never confers authority.
  static async legacy(path, engine) {
    const db = new DatabaseSync(join(path, 'world.sqlite'), { readOnly: true });
    try {
      const row = db
        .prepare('SELECT * FROM commits ORDER BY seq DESC LIMIT 1')
        .get();
      const valid = [row?.primaryCopy, row?.mirror].find(
        (x) => x && hash(x) === row.digest,
      );
      requireOk(valid, 'Invalid legacy checkpoint');
      const s = JSON.parse(valid).snapshot;
      await engine.restore(s);
      return s;
    } finally {
      db.close();
    }
  }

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
    const root = realpathSync(dir);
    const vault = join(vaultPath(dir), hash(root) + '.sqlite');
    // Keep ownership even if the operator renames a live world directory.
    this.authorityLock = new DatabaseSync(vault + '.lock');
    this.authorityLock.exec('BEGIN IMMEDIATE');
    // SQLite super-journal commits both files atomically in rollback-journal mode.
    db.prepare('ATTACH DATABASE ? AS vault').run(vault);
    db.exec(`PRAGMA main.journal_mode=DELETE;
      PRAGMA vault.journal_mode=DELETE;
      PRAGMA vault.synchronous=FULL;
      CREATE TABLE IF NOT EXISTS vault.head(id INTEGER PRIMARY KEY CHECK(id=1), root TEXT, scope TEXT, seq INTEGER, digest TEXT, payload TEXT);`);
    this.root = root;
    this.scope = scope;
    this.head = db.prepare('SELECT * FROM vault.head WHERE id=1').get();
    this.row = db
      .prepare('SELECT * FROM commits ORDER BY seq DESC LIMIT 1')
      .get();
    const old = db.prepare('SELECT name FROM scope').get();
    requireOk(!old || old.name === scope, 'Different authority scope');
    if (this.head) {
      requireOk(
        this.head.root === root && this.head.scope === scope,
        'Authority binding mismatch',
      );
      requireOk(
        !this.row || this.row.seq <= this.head.seq,
        'Vault behind journal',
      );
    } else
      requireOk(
        !this.row,
        'Missing authority binding. Refusing copied or legacy world; use fork for a new ID',
      );
    if (!old) db.prepare('INSERT INTO scope VALUES(?)').run(scope);
  }
  async load(engine) {
    if (!this.head) return null;
    const { digest, payload, seq } = this.head;
    const local = this.row?.seq === seq ? this.row : null;
    for (const [source, copy] of [
      ['journal', local?.primaryCopy],
      ['mirror', local?.mirror],
      ['vault', payload],
    ]) {
      if (!copy || hash(copy) !== digest) continue;
      const state = JSON.parse(copy);
      requireOk(
        state.format === 2 &&
          Number.isSafeInteger(state.term) &&
          state.term >= 1 &&
          typeof state.paused === 'boolean',
        'Invalid commit metadata',
      );
      await engine.restore(state.snapshot);
      this.current = state;
      this.recoveredFrom = source;
      return state;
    }
    throw Error('All copies of committed head damaged. Refusing rollback');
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
    state = { ...state, format: 2 };
    const text = JSON.stringify(state),
      db = this.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const latest = db.prepare('SELECT seq FROM vault.head WHERE id=1').get();
      requireOk(latest?.seq === this.head?.seq, 'Authority head changed');
      db.prepare(
        'INSERT INTO commits(seq,digest,primaryCopy,mirror) VALUES(?,?,?,?)',
      ).run((this.head?.seq ?? 0) + 1, hash(text), text, text);
      const seq = (this.head?.seq ?? 0) + 1;
      db.prepare('INSERT OR REPLACE INTO vault.head VALUES(1,?,?,?,?,?)').run(
        this.root,
        this.scope,
        seq,
        hash(text),
        text,
      );
      db.exec(
        'DELETE FROM commits WHERE seq < (SELECT max(seq) FROM commits)-2; COMMIT',
      );
      this.head = { seq };
      this.current = state;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  close() {
    this.db.close();
    this.lock.close();
    this.authorityLock.close();
  }
}
