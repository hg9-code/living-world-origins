// One trusted rendezvous process. No simulation or policy execution.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const hash = (s) => createHash('sha256').update(s).digest('hex');
const token = () => randomBytes(24).toString('hex');
const guard = (x) => {
  if (!x) throw Error('Rejected');
};
const rooms = new Map();
function exchange({ op, room, text }) {
  for (const [k, v] of rooms) if (v.until < Date.now()) rooms.delete(k);
  if (op === 'offer') {
    guard(rooms.size < 64);
    room = token();
  }
  const entry =
    op === 'offer' ? { until: Date.now() + 600000 } : rooms.get(room);
  guard(entry);
  if (op === 'offer' || op === 'answer') {
    guard(typeof text === 'string' && text.length <= 32000 && !entry[op]);
    const { type, version, sdp, session } = JSON.parse(text);
    guard(
      type === op &&
        version === 1 &&
        typeof session === 'string' &&
        /^[a-f0-9-]{36}$/.test(session) &&
        typeof sdp === 'string' &&
        sdp.startsWith('v=0') &&
        sdp.includes('m=application') &&
        !/m=(audio|video)/.test(sdp),
    );
    if (op === 'answer') guard(entry.session === session);
    entry.session = session;
    entry[op] = text;
    rooms.set(room, entry);
    return { room };
  }
  guard(op === 'read' || op === 'poll');
  const result = op === 'read' ? entry.offer : entry.answer;
  if (op === 'poll' && result) rooms.delete(room);
  return { text: result ?? '' };
}
const keys = (process.env.VOTER_KEYS ?? '').split(',');
const enabled =
  keys.length === 3 &&
  new Set(keys).size === 3 &&
  keys.every((k) => k.length >= 32);
function openLedger() {
  const sqlite = process.getBuiltinModule?.('node:sqlite');
  if (!sqlite) {
    console.error(
      'Voting requires node:sqlite. Use Node.js 24 or unset VOTER_KEYS for signaling only.',
    );
    process.exit(1);
  }
  const db = new sqlite.DatabaseSync(
    process.env.LEDGER ??
      join(tmpdir(), 'origins-' + hash(JSON.stringify(keys)) + '.sqlite'),
  );
  db.exec(
    'CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, value TEXT)',
  );
  return db;
}
const db = enabled ? openLedger() : undefined;
const get = db?.prepare('SELECT value FROM ledger WHERE id=1');
const put = db?.prepare('INSERT OR REPLACE INTO ledger VALUES(1,?)');
const membership = hash(JSON.stringify(keys));
function elect({ key, boot, op, term, vote, snapshot, installed }) {
  const seat = keys.indexOf(key),
    now = Date.now();
  guard(
    enabled &&
      seat >= 0 &&
      typeof boot === 'string' &&
      /^[0-9a-f-]{36}$/.test(boot),
  );
  const record = get.get();
  const s = record
    ? JSON.parse(record.value)
    : {
        membership,
        term: 0,
        votes: {},
        live: [null, null, null],
        leader: null,
        revision: 0,
      };
  guard(s.membership === membership);
  const active = (i) => s.live[i]?.at > now - 3000;
  const me = s.live[seat];
  guard(!active(seat) || me.boot === boot);
  if (op === 'leave') {
    if (me?.boot === boot) s.live[seat] = null;
  } else if (op === 'beat') s.live[seat] = { at: now, boot };
  else guard(op === 'commit' && active(seat));
  const present = [0, 1, 2].filter(active);
  if (
    s.leader === null ||
    !active(s.leader) ||
    s.leaderBoot !== s.live[s.leader].boot ||
    present.length < 2
  ) {
    if (
      s.leader !== null ||
      !active(s.candidate) ||
      s.candidateBoot !== s.live[s.candidate]?.boot
    ) {
      s.term++;
      s.votes = {};
      s.leader = null;
      s.candidate = present[0] ?? null;
      s.candidateBoot = s.live[s.candidate]?.boot;
    }
    if (
      op === 'beat' &&
      term === s.term &&
      vote === s.candidate &&
      s.candidate !== null
    )
      s.votes[seat] = vote;
    if (present.filter((i) => s.votes[i] === s.candidate).length >= 2) {
      s.leader = s.candidate;
      s.leaderBoot = s.candidateBoot;
    }
  }
  if (op === 'commit') {
    guard(
      s.leader === seat &&
        s.leaderBoot === boot &&
        term === s.term &&
        present.length >= 2,
    );
    guard(
      typeof snapshot?.data === 'string' &&
        snapshot.data.length <= 64000 &&
        hash(snapshot.data) === snapshot.hash,
    );
    const p = JSON.parse(snapshot.data);
    guard(
      p.revision === s.revision + 1 &&
        p.version === 1 &&
        (!s.session || p.session === s.session),
    );
    s.revision = p.revision;
    s.session = p.session;
    s.snapshot = snapshot;
  }
  put.run(JSON.stringify(s));
  return {
    seat,
    term: s.term,
    leader: s.leader,
    candidate: s.candidate,
    count: present.length,
    revision: s.revision,
    snapshot:
      op === 'beat' && s.leader === seat && installed !== s.term
        ? s.snapshot
        : undefined,
  };
}
const origin = process.env.UI_ORIGIN ?? 'http://localhost:4173';
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  try {
    guard(
      req.method === 'POST' &&
        (!req.headers.origin || req.headers.origin === origin) &&
        req.headers['content-type'] === 'application/json',
    );
    let data = '';
    req.setEncoding('utf8');
    for await (const part of req) {
      data += part;
      guard(data.length < 100000);
    }
    guard(req.url === '/vote' || req.url === '/signal');
    let result;
    if (req.url === '/vote') {
      guard(db);
      db.exec('BEGIN IMMEDIATE');
      try {
        result = elect(JSON.parse(data));
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    } else result = exchange(JSON.parse(data));
    res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(result));
  } catch {
    res.writeHead(409).end('{}');
  }
}).listen(Number(process.env.PORT ?? 8787), '127.0.0.1', () =>
  console.log(
    'Rendezvous ready. Voting enabled',
    enabled,
    server.address().port,
  ),
);
