import { spawn, spawnSync, execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  copyFileSync,
  writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

const root = mkdtempSync(join(tmpdir(), 'origins-security-'));
const vault = join(root, 'vault'),
  dir = join(root, 'world'),
  script = 'scripts/host/main.mjs';
const port = Number(process.env.TEST_PORT ?? 18970) + 10;
const env = { ...process.env, HOST_VAULT: vault };
const processes = new Set();
function cli(command, extra = [], options = env, offset = 0, ok = true) {
  const p = spawnSync(
    process.execPath,
    [script, command, '--port', String(port + offset), '--dir', dir, ...extra],
    { env: options, encoding: 'utf8', timeout: 8000 },
  );
  assert.equal(p.status, ok ? 0 : 1, p.stderr);
  if (!ok) return p.stderr;
  return JSON.parse(p.stdout);
}
async function launch(command, folder, args = [], options = env, offset = 0) {
  const p = spawn(
    process.execPath,
    [
      script,
      command,
      '--port',
      String(port + offset),
      '--dir',
      folder,
      '--ms',
      '100',
      ...args,
    ],
    { env: options, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  processes.add(p);
  p.once('exit', () => processes.delete(p));
  const [msg] = await Promise.race([
    once(p.stdout, 'data'),
    once(p, 'exit').then(() => {
      throw Error('Startup failed');
    }),
  ]);
  return { p, initial: JSON.parse(msg) };
}
const read = (path) => JSON.parse(JSON.parse(readFileSync(path, 'utf8')).data);
const quit = async (h, options = env, offset = 0) => {
  const end = once(h.p, 'exit');
  const receipt = cli('stop', [], options, offset);
  assert.equal(receipt.stopped, true);
  assert.equal((await end)[0], 0);
  return receipt;
};
try {
  assert.match(
    cli('start', ['--bind', '0.0.0.0'], env, 0, false),
    /LAN requires/,
  );
  assert.match(
    cli('standby', ['--coordinator', 'http://192.0.2.1:8790'], env, 0, false),
    /HTTPS/,
  );
  const original = await launch('start', dir);
  const denied = await fetch('http://127.0.0.1:' + port + '/control', {
    method: 'POST',
    headers: { 'X-Origins-Control': '1' },
    body: '{"cmd":"stop"}',
  });
  assert.equal(denied.status, 409);
  const exported = join(dir, 'transfer.json'),
    old = join(root, 'old.json');
  cli('save');
  copyFileSync(exported, old);
  await delay(350);
  cli('pause');
  cli('save');
  const stop = await quit(original);
  const db = new DatabaseSync(join(dir, 'world.sqlite'), { readOnly: true });
  assert.equal(
    db.prepare('select max(seq) as seq from commits').get().seq,
    stop.receipt.seq,
  );
  db.close();
  assert.match(
    cli('restore', ['--import', old], env, 0, false),
    /does not match/,
  );
  const bad = join(root, 'bad.json');
  writeFileSync(
    bad,
    JSON.stringify({ ...JSON.parse(readFileSync(exported)), hash: 'invalid' }),
  );
  assert.match(cli('restore', ['--import', bad], env, 0, false), /Invalid/);
  const restored = await launch('restore', dir, ['--import', exported]);
  assert.equal(restored.initial.session, stop.session);
  assert.equal(restored.initial.tick, stop.tick);
  await quit(restored);
  const fork = await launch('fork', join(root, 'fork'), ['--import', exported]);
  assert.notEqual(fork.initial.session, stop.session);
  assert.equal(fork.initial.paused, true);
  cli('save');
  assert.deepEqual(
    read(join(root, 'fork', 'transfer.json')).regions.map((r) => r.actors),
    read(exported).regions.map((r) => r.actors),
  );
  await quit(fork);
  const legacy = await launch('fork', join(root, 'legacy'), ['--from', dir]);
  assert.notEqual(legacy.initial.session, stop.session);
  await quit(legacy);
  console.log(
    'PASS control authentication, receipt, stale and damaged imports, restore, isolated forks',
  );
  const cert = join(root, 'cert.pem'),
    key = join(root, 'key.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  );
  const keys = Array.from({ length: 3 }, () => randomBytes(32).toString('hex'));
  const ca = { ...env, NODE_EXTRA_CA_CERTS: cert };
  const coordinator = await launch(
    'coordinator',
    join(root, 'coordinator'),
    ['--bind', '0.0.0.0'],
    { ...ca, HOST_CERT: cert, HOST_TLS_KEY: key, HOST_KEYS: keys.join(',') },
  );
  cli('status', [], env, 0, false);
  const remote = ['--coordinator', 'https://127.0.0.1:' + port];
  const a = await launch(
    'start',
    join(root, 'a'),
    remote,
    { ...ca, HOST_KEY: keys[0] },
    1,
  );
  const b = await launch(
    'standby',
    join(root, 'b'),
    remote,
    { ...ca, HOST_KEY: keys[1] },
    2,
  );
  await delay(1600);
  const status = cli('status', [], ca);
  assert.ok(status.tick > 0 && status.quorum);
  await quit(a, env, 1);
  await quit(b, env, 2);
  await quit(coordinator, ca);
  console.log(
    'PASS real TLS election and commits, untrusted certificate and insecure LAN refused',
    status.tick,
  );
} finally {
  for (const p of processes) p.kill();
}
