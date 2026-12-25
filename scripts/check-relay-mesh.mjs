// Phase 12A.3-H1-P2P: the signaling relay's /mesh mailbox. The relay only
// pairs browsers: it never sees world state (bodies are AES-GCM sealed by the
// peers), bounds rooms, peers, messages and sizes, and refuses foreign origins.
import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const invalid = spawnSync(process.execPath, ['scripts/relay.mjs'], {
  env: { ...process.env, SIGNAL_HOST: '0.0.0.0', SIGNAL_CERT: '', SIGNAL_KEY: '', VOTER_KEYS: '' },
  encoding: 'utf8',
  timeout: 5000,
});
assert.equal(invalid.status, 1);
assert.match(invalid.stderr, /LAN signaling requires/);

const port = 18000 + Math.floor(Math.random() * 1000);
const relay = spawn(process.execPath, ['scripts/relay.mjs'], { env: { ...process.env, PORT: String(port), SIGNAL_HOST: '127.0.0.1', SIGNAL_CERT: '', SIGNAL_KEY: '', UI_ORIGIN: 'http://localhost:4173', VOTER_KEYS: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok, fail) => {
  relay.stdout.on('data', (d) => String(d).includes('ready') && ok());
  relay.on('exit', () => fail(Error('relay exited')));
  setTimeout(() => fail(Error('relay start timeout')), 5000);
});
const base = `http://127.0.0.1:${port}/mesh`;
const call = async (body, origin = 'http://localhost:4173') => {
  const r = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
  return { status: r.status, cors: r.headers.get('access-control-allow-origin'), json: r.ok ? await r.json() : null };
};
const room = 'ab'.repeat(20);
const A = 'a'.repeat(32), B = 'b'.repeat(32);
let pass = 0;
const check = async (name, f) => {
  await f();
  pass++;
  console.log('PASS', name);
};
try {
  await check('announce lists the peers of a room', async () => {
    assert.deepEqual((await call({ room, op: 'announce', from: A })).json.peers, [A]);
    const r = await call({ room, op: 'announce', from: B });
    assert.deepEqual(r.json.peers.sort(), [A, B]);
    assert.equal(r.cors, 'http://localhost:4173');
  });
  await check('post and poll deliver sealed bodies to the addressee only', async () => {
    const id = (await call({ room, op: 'post', from: A, to: B, kind: 'offer', body: 'iv.cipher-text_1' })).json.id;
    assert.ok(id > 0);
    assert.deepEqual((await call({ room, op: 'poll', me: A, since: 0 })).json.messages, []);
    const m = (await call({ room, op: 'poll', me: B, since: 0 })).json.messages;
    assert.equal(m.length, 1);
    assert.equal(m[0].body, 'iv.cipher-text_1');
    assert.deepEqual((await call({ room, op: 'poll', me: B, since: id })).json.messages, []);
  });
  await check('acknowledged messages free the room quota', async () => {
    const r3 = 'ef'.repeat(20);
    await call({ room: r3, op: 'announce', from: A });
    let last = 0;
    for (let i = 0; i < 300; i++) {
      const p = await call({ room: r3, op: 'post', from: A, to: B, kind: 'offer', body: 'n' + i });
      assert.equal(p.status, 200, 'post ' + i);
      last = p.json.id;
      if (i % 50 === 49) assert.equal((await call({ room: r3, op: 'poll', me: B, since: last })).status, 200);
    }
  });
  await check('malformed input is refused', async () => {
    for (const bad of [
      { room: 'xyz', op: 'announce', from: A },
      { room, op: 'announce', from: 'not-a-peer' },
      { room, op: 'post', from: A, to: A, kind: 'offer', body: 'x' },
      { room, op: 'post', from: A, to: B, kind: 'state', body: 'x' },
      { room, op: 'post', from: A, to: B, kind: 'offer', body: '{"plain":"json"}' },
      { room, op: 'post', from: A, to: B, kind: 'offer', body: 'x'.repeat(60001) },
      { room, op: 'poll', me: B, since: -1 },
      { room, op: 'drop', from: A },
      { room: 'cd'.repeat(20), op: 'poll', me: A, since: 0 },
    ])
      assert.notEqual((await call(bad)).status, 200, JSON.stringify(bad).slice(0, 80));
  });
  await check('foreign origins get no CORS grant', async () => {
    const r = await call({ room, op: 'announce', from: A }, 'https://evil.example');
    assert.equal(r.status, 409);
    assert.equal(r.cors, null);
  });
  await check('rooms are bounded (16 peers, 128 messages)', async () => {
    const r2 = 'cd'.repeat(20);
    for (let i = 0; i < 16; i++) assert.equal((await call({ room: r2, op: 'announce', from: i.toString(16).padStart(32, '0') })).status, 200);
    assert.notEqual((await call({ room: r2, op: 'announce', from: 'f'.repeat(32) })).status, 200);
    for (let i = 0; i < 128; i++) assert.equal((await call({ room: r2, op: 'post', from: A, to: B, kind: 'offer', body: 'm' + i })).status, 200);
    assert.notEqual((await call({ room: r2, op: 'post', from: A, to: B, kind: 'offer', body: 'overflow' })).status, 200);
  });
  await check('leave removes the peer', async () => {
    await call({ room, op: 'leave', from: A });
    assert.deepEqual((await call({ room, op: 'announce', from: B })).json.peers, [B]);
  });
  console.log(`relay mesh: ${pass}/7 PASS`);
} finally {
  relay.kill();
}
