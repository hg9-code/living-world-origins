// M2R.1 LAN demo server check (npm run test:lan-demo). Starts the real
// launcher (scripts/lan/demo.mjs) on this machine's LAN address (or
// 127.0.0.1 without one) with its own Dedicated Host and checks:
//  1. startup: the printed URL, the production build served with security
//     headers, /api/state from the host (one world: session, seed, regions,
//     NPCs, wildlife, vessels);
//  2. safety: Host-header check, no path traversal / dotfiles, read-only
//     API (no command path), the host port not reachable on the LAN
//     address, strict CLI (unknown option, public or wildcard bind);
//  3. two simultaneous event-stream viewers receive identical frames of the
//     same world (same bytes per revision), the arrival skew between them,
//     per-viewer rates; telemetry accepted, validated, rate limited;
//  4. reconnection: a viewer that drops and reconnects (Last-Event-ID) gets
//     the current frame at once, never an older one;
//  5. no duplicate authority: a second launcher reuses the running host; a
//     second host on the same world directory is refused; a taken web port
//     is reported;
//  6. shutdown: the second launcher leaves the host running; stopping the
//     first stops the host and saves the world; starting again resumes the
//     same world (same session, later tick), not a new one.
// This runs both "devices" on this one machine: it is not a physical LAN
// test (see docs/LAN_3D_DEMO.md for the manual device procedure).
//   node scripts/check-lan-demo.mjs [out.json]
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { lanAddresses } from './lan/net.mjs';

const out = process.argv[2];
const report = { checks: [], machine: { node: process.version } };
const pass = (name, detail = '') => {
  console.log('PASS', name, detail);
  report.checks.push({ name, detail });
};
const root = mkdtempSync(join(tmpdir(), 'origins-lan-'));
process.env.HOST_VAULT = join(root, 'vault');
const bind = lanAddresses()[0]?.address ?? '127.0.0.1';
report.bind = bind;
const webPort = Number(process.env.TEST_PORT ?? 18480);
const hostPort = webPort + 1;
const dir = join(root, 'world');
if (!existsSync('dist/index.html')) throw new Error('npm run build first');

// A demo world checkpoint: the launcher's own seed if present, else seed one.
let seed = 'runs/lan-demo-seed.json';
if (!existsSync(seed)) {
  seed = join(root, 'seed.json');
  const s = spawnSync(process.execPath, ['scripts/lan/seed-demo.mjs', seed], { encoding: 'utf8' });
  assert.equal(s.status, 0, s.stderr);
}

const launchers = [];
function launcher(...args) {
  const p = spawn(process.execPath, ['scripts/lan/demo.mjs', '--no-build', ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const l = { p, out: '', exited: null };
  p.stdout.on('data', (b) => (l.out += b));
  p.stderr.on('data', (b) => (l.out += b));
  p.on('exit', (code) => (l.exited = code));
  launchers.push(l);
  return l;
}
async function until(l, re, ms = 120000) {
  for (let t = 0; t < ms; t += 100) {
    const m = l.out.match(re);
    if (m) return m;
    if (l.exited !== null) throw new Error('launcher exited ' + l.exited + ': ' + l.out.slice(-600));
    await delay(100);
  }
  throw new Error('timeout waiting for ' + re + ': ' + l.out.slice(-600));
}
const exited = async (l, ms = 30000) => {
  for (let t = 0; t < ms && l.exited === null; t += 100) await delay(100);
  return l.exited;
};
/** Raw HTTP request (custom Host header allowed). */
function raw(method, path, { host, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = request({ host: bind, port: webPort, method, path, headers: { ...(host ? { Host: host } : {}), ...headers } }, (res) => {
      let data = '';
      res.on('data', (b) => (data += b));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}
/** An event-stream viewer: frames by revision with arrival times. */
function viewer(id, { rate = 4, lastEventId } = {}) {
  const v = { id, frames: new Map(), order: [], closed: false, events: 0 };
  const r = request({ host: bind, port: webPort, path: `/api/events?client=${id}&rate=${rate}&quality=DESKTOP_MEDIUM`, headers: lastEventId ? { 'Last-Event-ID': String(lastEventId) } : {} }, (res) => {
    v.status = res.statusCode;
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (ev === 'frame') {
          const f = JSON.parse(data);
          v.events++;
          v.frames.set(f.revision, { at: performance.now(), text: data, f });
          v.order.push(f.revision);
        }
      }
    });
    res.on('end', () => (v.closed = true));
  });
  r.on('error', () => (v.closed = true));
  r.end();
  v.close = () => r.destroy();
  return v;
}

try {
  // 0. Strict CLI.
  for (const [args, re] of [
    [['--bogus'], /Unknown option/],
    [['--bind', '8.8.8.8'], /not a private LAN/],
    [['--bind', '0.0.0.0'], /not a private LAN|never 0\.0\.0\.0/],
    [['--port', '70000'], /--port must be/],
  ]) {
    const r = spawnSync(process.execPath, ['scripts/lan/demo.mjs', '--no-build', '--host-port', String(hostPort + 7), ...args], { encoding: 'utf8', env: process.env });
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, re);
  }
  pass('strict CLI', 'unknown option, public bind 8.8.8.8, wildcard 0.0.0.0, bad port: refused with exit 1');

  // 1. Startup.
  const t0 = performance.now();
  const a = launcher('--bind', bind, '--port', String(webPort), '--host-port', String(hostPort), '--dir', dir, '--import', seed, '--ms', '250');
  const [, url] = await until(a, /Serving\s+(\S+)/);
  await until(a, /Open on any device/);
  assert.equal(url, `http://${bind}:${webPort}/`);
  assert.match(a.out, new RegExp(`http://${bind.replace(/\./g, '\\.')}:${webPort}/\\?demo=vehicles`));
  report.startupMs = Math.round(performance.now() - t0);
  const index = await raw('GET', '/?demo=planet');
  assert.equal(index.status, 200);
  assert.match(index.body, /<script type="module"/);
  for (const h of ['content-security-policy', 'x-content-type-options', 'referrer-policy', 'x-frame-options']) assert.ok(index.headers[h], h);
  const state = JSON.parse((await raw('GET', '/api/state')).body);
  const regions = state.regions;
  const vessels = regions.flatMap((r) => r.vessels ?? []);
  const wild = regions.flatMap((r) => r.wildlife ?? []);
  const npcs = regions.flatMap((r) => r.actors);
  assert.equal(regions.length, 6);
  assert.equal(vessels.length, 3);
  assert.ok(wild.length > 10 && npcs.some((x) => x.id === 'Kin-A1') && npcs.some((x) => x.id === 'Kin-C2'));
  assert.ok(vessels.some((v) => v.animals.length) && vessels.some((v) => v.cargo.length));
  pass('launcher starts host + LAN server and prints the real URL', `${url} in ${report.startupMs} ms; world ${state.session.slice(0, 8)} R${state.radius} seed ${state.seed}: ${npcs.length} NPCs, ${wild.length} wild animals, vessels ${vessels.map((v) => v.type + '(' + v.passengers.length + ' NPC, ' + v.animals.length + ' animal, ' + v.cargo.length + ' cargo)').join(', ')}`);

  // 2. Safety.
  assert.equal((await raw('GET', '/api/state', { host: 'evil.example:' + webPort })).status, 421);
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/.git/config', '/assets/../../package.json', '/%00']) {
    const r = await raw('GET', p);
    assert.ok([400, 404].includes(r.status) || (r.status === 200 && r.body.startsWith('<!')), p + ' ' + r.status);
    assert.ok(!r.body.includes('"devDependencies"'), p + ' leaked package.json');
  }
  assert.equal((await raw('POST', '/api/state', { body: '{}' })).status, 404);
  assert.equal((await raw('POST', '/control', { body: '{"cmd":"stop"}' })).status, 405);
  assert.equal((await raw('PUT', '/api/metrics', { body: '{}' })).status, 405);
  if (bind !== '127.0.0.1') {
    const refused = await new Promise((resolve) => {
      const s = connect({ host: bind, port: hostPort }, () => {
        s.destroy();
        resolve(false);
      });
      s.on('error', () => resolve(true));
    });
    assert.ok(refused, 'the Dedicated Host must not listen on the LAN address');
  }
  pass('LAN-only and read-only', `Host header spoof → 421; traversal/dotfiles never served; POST/PUT/control → 404/405; host port ${hostPort} ${bind !== '127.0.0.1' ? 'refused on ' + bind + ' (loopback only)' : 'loopback'}`);

  // 3. Two viewers.
  const v1 = viewer('v-check-one', { rate: 4 });
  const v2 = viewer('v-check-two', { rate: 4 });
  const v3 = viewer('v-check-slow', { rate: 1 });
  await delay(6000);
  assert.ok(v1.events >= 10 && v2.events >= 10, `frames ${v1.events}/${v2.events}`);
  const both = [...v1.frames.keys()].filter((r) => v2.frames.has(r));
  assert.ok(both.length >= 8);
  for (const r of both) assert.equal(v1.frames.get(r).text, v2.frames.get(r).text, 'same bytes for revision ' + r);
  const f1 = v1.frames.get(both.at(-1)).f;
  assert.equal(f1.session, state.session);
  assert.equal(f1.seed, state.seed);
  assert.ok(f1.regions[0].tick > state.regions[0].tick, 'world advanced');
  const skew = both.map((r) => Math.abs(v1.frames.get(r).at - v2.frames.get(r).at)).sort((x, y) => x - y);
  // Server → viewer delay: the lan.at stamp (server clock = this clock).
  const delays = both.map((r) => v1.frames.get(r).at - (v1.frames.get(r).f.lan.at - Date.now() + performance.now())).sort((x, y) => x - y);
  assert.ok(v3.events <= Math.ceil(v1.events / 2) + 1, `slow viewer ${v3.events} vs ${v1.events}`);
  report.sync = { frames: [v1.events, v2.events, v3.events], common: both.length, skewMs: { p50: skew[skew.length >> 1], max: skew.at(-1) }, frameBytes: v1.frames.get(both[0]).text.length };
  pass('two viewers share one world', `${both.length} common revisions, identical bytes (${(report.sync.frameBytes / 1024).toFixed(0)} KB each); arrival skew p50 ${skew[skew.length >> 1].toFixed(1)} ms, max ${skew.at(-1).toFixed(1)} ms; server→viewer p50 ${delays[delays.length >> 1].toFixed(1)} ms; rate-1 viewer got ${v3.events} vs ${v1.events}`);

  // Telemetry.
  const post = (body) => raw('POST', '/api/telemetry', { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  assert.equal((await post({ client: 'v-check-one', fps: 59.7, draws: 120, camera: 'follow', state: 'connected', fake: 'x' })).status, 204);
  assert.equal((await post({ client: 'v-nobody-123', fps: 1 })).status, 404);
  assert.equal((await post({ client: 'v-check-one', pad: 'x'.repeat(4000) })).status, 400);
  let limited = 0;
  for (let i = 0; i < 12; i++) if ((await post({ client: 'v-check-two', fps: i })).status === 429) limited++;
  assert.ok(limited >= 2);
  const m = JSON.parse((await raw('GET', '/api/metrics')).body);
  assert.equal(m.server.clients, 3);
  const one = m.clients.find((c) => c.id === 'v-check-one');
  assert.equal(one.telemetry.fps, 59.7);
  assert.equal(one.telemetry.fake, undefined);
  assert.ok(m.host.up && m.host.metrics.planner && m.host.metrics.regions.length === 6);
  pass('telemetry and metrics', `204 / unknown viewer 404 / oversize 400 / ${limited} of 12 rapid posts → 429; metrics: ${m.server.clients} viewers, host tick ${m.host.metrics.tick}, step p50 ${m.host.metrics.step.p50} ms, planner ${m.host.metrics.planner.kind}`);

  // 4. Reconnect.
  const lastRev = v1.order.at(-1);
  v1.close();
  await delay(1500);
  const v1b = viewer('v-check-one', { lastEventId: lastRev });
  await delay(300);
  assert.ok(v1b.order.length >= 1, 'current frame at once');
  assert.ok(v1b.order[0] >= lastRev, 'never older than what it had');
  assert.equal(v1b.frames.get(v1b.order[0]).f.session, state.session);
  const m2 = JSON.parse((await raw('GET', '/api/metrics')).body);
  assert.ok(m2.server.reconnects >= 1);
  pass('reconnect', `dropped at revision ${lastRev}, reconnected with Last-Event-ID: first frame revision ${v1b.order[0]} (same world), ${m2.server.reconnects} reconnect(s), ${m2.server.disconnects} disconnect(s)`);
  for (const v of [v1b, v2, v3]) v.close();

  // 5. No duplicate authority; port conflicts.
  const b = launcher('--bind', bind, '--port', String(webPort + 2), '--host-port', String(hostPort), '--dir', join(root, 'other'));
  await until(b, /Open on any device/);
  assert.match(b.out, /already running on 127\.0\.0\.1:\d+ .*not starting another/);
  assert.ok(!existsSync(join(root, 'other', 'world.sqlite')), 'no second world created');
  const dup = spawnSync(process.execPath, ['scripts/host/main.mjs', 'start', '--dir', dir, '--port', String(hostPort + 5)], { encoding: 'utf8', env: process.env, timeout: 60000 });
  assert.notEqual(dup.status, 0, 'second host on the same world directory');
  const c = launcher('--bind', bind, '--port', String(webPort), '--host-port', String(hostPort));
  assert.equal(await exited(c), 1);
  assert.match(c.out, /port \d+ on .* is not available \(already in use/);
  pass('one authoritative host', `second launcher reused the host (no new world); a second host on the same directory exited ${dup.status} (${(dup.stderr.trim().split('\n')[0] ?? '').slice(0, 60)}); taken web port reported`);

  // 6. Shutdown and resume.
  b.p.kill('SIGINT');
  assert.equal(await exited(b), 0);
  assert.ok(JSON.parse((await raw('GET', '/api/state')).body).session === state.session, 'host still serving after the second launcher stopped');
  const before = JSON.parse((await raw('GET', '/api/state')).body).regions[0].tick;
  a.p.kill('SIGINT');
  assert.equal(await exited(a), 0);
  assert.match(a.out, /world saved in/);
  const a2 = launcher('--bind', bind, '--port', String(webPort), '--host-port', String(hostPort), '--dir', dir);
  await until(a2, /Open on any device/);
  const again = JSON.parse((await raw('GET', '/api/state')).body);
  assert.equal(again.session, state.session, 'same world after restart');
  assert.ok(again.regions[0].tick >= before);
  assert.equal(again.regions.flatMap((r) => r.vessels ?? []).length, 3);
  a2.p.kill('SIGINT');
  assert.equal(await exited(a2), 0);
  pass('shutdown and resume', `second launcher stopped, host kept serving; first stopped host + saved; restart resumed world ${again.session.slice(0, 8)} at tick ${again.regions[0].tick} (≥ ${before})`);
} finally {
  for (const l of launchers) if (l.exited === null) l.p.kill('SIGKILL');
}
if (out) writeFileSync(out, JSON.stringify(report, null, 1));
console.log('check-lan-demo: all checks passed (single machine; not a physical LAN test)');
