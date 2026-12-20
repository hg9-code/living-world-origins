// npm run demo:lan — LAN 3D demo launcher (M2R.1).
//
//  1. checks Node.js 24 and the installed dependencies;
//  2. checks the production build (dist/) and rebuilds it when a source is
//     newer (or fails with --no-build);
//  3. connects to the Dedicated Host already answering on --host-port, or
//     starts one on 127.0.0.1 for --dir (resuming its world; a new
//     directory is seeded once with the demo fleet world, or with
//     --import <checkpoint>). A second launcher never starts a second
//     authoritative host: it reuses the running one, and the host's own
//     directory lock refuses a duplicate writer;
//  4. starts the LAN web server on one private address (auto-detected or
//     --bind), detecting port conflicts; address, certificate and port
//     are checked before step 3 starts anything;
//  5. prints the actual URLs and diagnostics; Ctrl+C stops the server and
//     the host it started (the host saves its world).
import { spawn, spawnSync } from 'node:child_process';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { isPrivate, lanAddresses, portFree } from './net.mjs';
import { startLanServer } from './server.mjs';

const help = `Usage: npm run demo:lan -- [options]

  --bind <ip>            LAN address to serve on (default: first private IPv4
                         of this machine). Never 0.0.0.0; 127.0.0.1 = this
                         machine only.
  --port <n>             Web port (default 4180)
  --name <hostname>      Extra host name clients may use (repeatable)
  --https                Serve HTTPS with ORIGINS_CERT / ORIGINS_KEY (trusted
                         certificate whose SAN covers --bind / --name)
  --host-port <n>        Dedicated Host port on 127.0.0.1 (default 8790)
  --dir <path>           World directory of the host it starts (default
                         runs/lan-demo)
  --import <file>        Seed a NEW --dir from this checkpoint instead of the
                         demo fleet world
  --ms <n>               Host tick interval 25–1000 ms (default 250)
  --planner-workers <n>  Host voyage planner threads 0–4 (default 1)
  --no-build             Fail instead of rebuilding a stale dist/
  --list                 List network interfaces and exit
  -h, --help             Show this help

See docs/LAN_3D_DEMO.md.`;

const fail = (m) => {
  console.error('demo:lan: ' + m);
  process.exit(1);
};
let opts;
try {
  opts = parseArgs({
    strict: true,
    allowPositionals: false,
    options: {
      bind: { type: 'string' },
      port: { type: 'string' },
      name: { type: 'string', multiple: true },
      https: { type: 'boolean' },
      'host-port': { type: 'string' },
      dir: { type: 'string' },
      import: { type: 'string' },
      ms: { type: 'string' },
      'planner-workers': { type: 'string' },
      'no-build': { type: 'boolean' },
      list: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  }).values;
} catch (e) {
  fail(e.message + '\n' + help);
}
if (opts.help) {
  console.log(help);
  process.exit(0);
}
const lan = lanAddresses();
if (opts.list) {
  for (const a of lan) console.log(a.name.padEnd(12), a.address, a.cidr);
  if (!lan.length) console.log('no private LAN IPv4 address on this machine');
  process.exit(0);
}
const int = (v, d, lo, hi, name) => {
  const n = Number(v ?? d);
  if (!Number.isInteger(n) || n < lo || n > hi) fail(`--${name} must be an integer ${lo}–${hi}`);
  return n;
};
const port = int(opts.port, 4180, 1, 65535, 'port');
const hostPort = int(opts['host-port'], 8790, 1, 65535, 'host-port');
const tickMs = int(opts.ms, 250, 25, 1000, 'ms');
const workers = int(opts['planner-workers'], 1, 0, 4, 'planner-workers');
const dir = opts.dir ?? 'runs/lan-demo';
const names = (opts.name ?? []).map((n) => n.toLowerCase());
for (const n of names) if (!/^[a-z0-9.-]{1,253}$/.test(n)) fail('--name must be a host name');

// 1. Runtime and dependencies.
const major = Number(process.versions.node.split('.')[0]);
if (major < 24) fail(`Node.js 24 required (this is ${process.version}); the Dedicated Host uses node:sqlite`);
for (const dep of ['three', 'vite']) if (!existsSync(join('node_modules', dep, 'package.json'))) fail(`dependency ${dep} missing: run npm ci`);

// 2. Production build.
const newest = (path) => {
  let t = 0;
  const walk = (p) => {
    const s = statSync(p);
    if (s.isDirectory()) for (const e of readdirSync(p)) walk(join(p, e));
    else t = Math.max(t, s.mtimeMs);
  };
  if (existsSync(path)) walk(path);
  return t;
};
const built = existsSync('dist/index.html') ? statSync('dist/index.html').mtimeMs : 0;
const sources = Math.max(newest('src'), newest('public'), newest('index.html'), newest('vite.config.ts'), newest('package.json'));
if (built < sources) {
  if (opts['no-build']) fail(built ? 'dist/ is older than the sources: run npm run build' : 'no production build: run npm run build');
  console.log(built ? 'dist/ is older than the sources: rebuilding (npm run build)…' : 'no production build: building (npm run build)…');
  const b = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (b.status !== 0) fail('npm run build failed');
}

// 3. LAN address, certificate and port: checked before any host starts.
let bind = opts.bind;
if (bind === undefined) {
  if (!lan.length) fail('no private LAN IPv4 address found (connect to Wi-Fi/Ethernet), or use --bind 127.0.0.1 for this machine only');
  bind = lan[0].address;
}
if (!isPrivate(bind)) fail(bind + ' is not a private LAN or loopback address; this demo is not for the public internet');
let tls;
if (opts.https) {
  const { ORIGINS_CERT: certFile, ORIGINS_KEY: keyFile } = process.env;
  if (!certFile || !keyFile) fail('--https needs ORIGINS_CERT and ORIGINS_KEY (docs/LOCAL_NETWORK_TESTING.md)');
  const rel = relative(realpathSync(process.cwd()), realpathSync(keyFile));
  if (!isAbsolute(rel) && !/^\.\.([\\/]|$)/.test(rel)) fail('keep ORIGINS_KEY outside the repository');
  tls = { cert: readFileSync(certFile), key: readFileSync(keyFile) };
  const leaf = new X509Certificate(tls.cert);
  for (const h of [bind, ...names]) if (!(h === bind ? leaf.checkIP(h) : leaf.checkHost(h, { subject: 'never' }))) fail('certificate SAN does not cover ' + h);
  if (!leaf.checkPrivateKey(createPrivateKey(tls.key))) fail('ORIGINS_KEY does not match ORIGINS_CERT');
  if (Date.now() < Date.parse(leaf.validFrom) || Date.now() > Date.parse(leaf.validTo)) fail('certificate expired or not yet valid');
}
const busy = await portFree(port, bind);
if (busy) fail(`port ${port} on ${bind} is not available (${busy === 'EADDRINUSE' ? 'already in use — another demo:lan or service; choose --port' : busy})`);

// 3b. One authoritative host.
let closing = false;
const hostUrl = 'http://127.0.0.1:' + hostPort;
const hostMetrics = async () => {
  try {
    const r = await fetch(hostUrl + '/metrics', { signal: AbortSignal.timeout(1500) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
};
let host = null;
let existing = await hostMetrics();
const node = (args, opt = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', ...opt });
if (existing) console.log(`Dedicated Host already running on 127.0.0.1:${hostPort} (session ${existing.session}, tick ${existing.tick}): connecting to it, not starting another.`);
else {
  const busy = await portFree(hostPort, '127.0.0.1');
  if (busy) fail(`port ${hostPort} on 127.0.0.1 is in use by something that is not a Dedicated Host (${busy}); choose --host-port`);
  const fresh = !existsSync(join(dir, 'world.sqlite'));
  let args;
  if (fresh) {
    let file = opts.import;
    if (!file) {
      file = join(dir + '-seed.json');
      if (!existsSync(file)) {
        console.log('New demo world: seeding the demo fleet (raft, sailboat, boat; about a minute)…');
        const s = node(['scripts/lan/seed-demo.mjs', file], { stdio: ['ignore', 'pipe', 'inherit'] });
        if (s.status !== 0) fail('seeding the demo world failed');
        console.log('Seeded: ' + s.stdout.trim().split('\n').at(-1));
      }
    }
    args = ['fork', '--import', file];
  } else args = ['start'];
  args.push('--dir', dir, '--port', String(hostPort), '--ms', String(tickMs), '--planner-workers', String(workers));
  console.log('Starting the Dedicated Host: sim:host ' + args.join(' '));
  host = spawn(process.execPath, ['scripts/host/main.mjs', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let hostLog = '';
  host.stderr.on('data', (b) => {
    hostLog += b;
    process.stderr.write('[host] ' + b);
  });
  host.stdout.on('data', (b) => (hostLog += b));
  host.on('exit', (code) => {
    if (!closing) {
      console.error(`demo:lan: the Dedicated Host exited (${code}); ${hostLog.slice(-300)}`);
      process.exit(1);
    }
  });
  for (let k = 0; k < 600 && !(existing = await hostMetrics()); k++) await delay(100);
  if (!existing) fail('the Dedicated Host did not answer: ' + hostLog.slice(-400));
  // A forked world starts paused; a stored world keeps its paused flag.
  if (existing.paused) {
    const r = node(['scripts/host/main.mjs', 'resume', '--port', String(hostPort)]);
    if (r.status !== 0) fail('could not resume the host: ' + r.stdout + r.stderr);
  }
}

// 4. LAN web server.
const web = await startLanServer({ bind, port, hostUrl, tls, pollMs: Math.max(100, tickMs), names, log: (m) => console.log('[lan] ' + m) });

// 5. URLs and diagnostics.
const base = web.url;
const demos = ['planet', 'terrain', 'wildlife', 'vehicles', 'workers', 'multiplayer'];
const m = web.metrics();
console.log(`
LAN 3D demo — one authoritative world, read-only observers
  World     session ${m.host.session} · tick ${m.host.tick} · ${existing.regions.length} regions · host 127.0.0.1:${hostPort} (${host ? 'started here' : 'existing'})
  Serving   ${base} (${tls ? 'HTTPS' : 'HTTP'}) on ${lan.find((a) => a.address === bind)?.name ?? bind}
Open on any device on this network:
${demos.map((d) => `  ${base}?demo=${d}`).join('\n')}
  Quality:  add &quality=DESKTOP_HIGH | DESKTOP_MEDIUM | MOBILE_LOW
${names.map((n) => `  Also:     ${tls ? 'https' : 'http'}://${n}:${port}/?demo=planet`).join('\n')}
Diagnostics:
  Interfaces: ${lan.map((a) => `${a.name} ${a.address}`).join(', ') || 'none'}
  ${tls ? 'HTTPS: secure context on clients that trust the certificate.' : 'HTTP: not a secure context on other devices. The observer needs no Web Crypto; pages that do (?ecosystem, ?planet …) need --https.'}
  If another device cannot connect: same Wi-Fi (no guest/client isolation), allow TCP ${port} in this machine's firewall for the private network only, do not forward the port.
  Ctrl+C stops the server${host ? ' and the host (the world is saved in ' + dir + ')' : ''}.
`);

async function shutdown() {
  if (closing) return;
  closing = true;
  console.log('Stopping…');
  await web.close();
  if (host) {
    host.kill('SIGTERM');
    await new Promise((r) => (host.exitCode !== null ? r() : host.once('exit', r)));
    console.log('Dedicated Host stopped; world saved in ' + dir);
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
