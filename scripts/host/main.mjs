import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer as viteServer } from 'vite';
import { HostElectionIntegration, members } from './election.mjs';
import { StandbySimulationHost } from './member.mjs';
import {
  HostRecoveryManager,
  WorldSnapshotTransfer,
  requireOk,
  hash,
} from './store.mjs';

const {
  values: opts,
  positionals: [cmd = 'start', target],
} = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(
    ['port', 'dir', 'bind', 'id', 'coordinator', 'ms', 'seed', 'import'].map(
      (k) => [k, { type: 'string' }],
    ),
  ),
});
const port = Number(opts.port ?? 8790),
  bind = opts.bind ?? '127.0.0.1',
  env = process.env;
const loopback = '127.0.0.1';
const root = opts.dir ?? 'runs/host-' + port,
  file = join(root, 'transfer.json');
const local = 'http://' + loopback + ':' + port;
requireOk(Number.isInteger(port) && port > 0 && port < 65536);
if (!['start', 'standby', 'witness', 'coordinator'].includes(cmd)) {
  const r = await fetch(local + '/control', {
    method: 'POST',
    headers: { 'X-Origins-Control': '1' },
    body: JSON.stringify({ cmd, target }),
    signal: AbortSignal.timeout(5000),
  });
  console.log(await r.text());
  if (!r.ok) process.exitCode = 1;
} else await launch();

async function launch() {
  const coord = cmd === 'coordinator',
    url = opts.coordinator;
  const seat =
    cmd === 'witness' ? 'W' : (opts.id ?? (cmd === 'standby' ? 'B' : 'A'));
  const tickMs = Number(opts.ms ?? 250);
  requireOk(
    Number.isInteger(tickMs) &&
      tickMs >= 25 &&
      tickMs <= 1000 &&
      members.includes(seat),
  );
  requireOk(cmd === 'start' || coord || url, 'Provide --coordinator');
  requireOk(!coord || !url);
  requireOk(
    [loopback, '0.0.0.0'].includes(bind),
    'Bind to 127.0.0.1 or 0.0.0.0',
  );
  requireOk((seat === 'W') === (cmd === 'witness'));
  requireOk(!opts.import || (url && seat !== 'W'));
  requireOk(!url || !opts.seed, 'Seed is managed at the coordinator');
  const keys = (env.HOST_KEYS ?? '').split(',');
  if (coord)
    requireOk(
      keys.length === 3 &&
        new Set(keys).size === 3 &&
        keys.every((x) => x.length >= 32),
      'Set three independent HOST_KEYS',
    );
  if (url)
    requireOk(
      env.HOST_KEY?.length >= 32 && /^https?:\/\//.test(url),
      'Set HOST_KEY',
    );
  const vite = await viteServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  const { engine } = await vite.ssrLoadModule('/src/host/engine.ts');
  const sim = await engine(readFileSync('public/models/q1.json', 'utf8'));
  await vite.close();
  const store =
    cmd === 'witness'
      ? null
      : new HostRecoveryManager(
          root,
          coord
            ? 'coordinator:' + hash(JSON.stringify(keys))
            : url
              ? 'replica:' + url + ':' + seat
              : 'solo',
        );
  const current = await store?.load(sim);
  const solo = !coord && !url;
  const boot = randomUUID();
  if (!url) {
    const snapshot = current
      ? solo
        ? await sim.transfer(current.snapshot, boot)
        : current.snapshot
      : await sim.create(boot, Number(opts.seed ?? 73));
    store.save({
      snapshot,
      paused: current?.paused ?? false,
      term: (current?.term ?? 0) + 1,
      leader: solo ? 'solo' : null,
      boot: solo ? boot : null,
      pending: current?.pending ?? null,
    });
  }
  const election = coord ? new HostElectionIntegration(store, sim) : null;
  let manual, imported;
  if (opts.import) {
    requireOk(url && store, 'Manual import requires a cluster member');
    const s = await WorldSnapshotTransfer.read(opts.import, sim);
    manual = s.hash;
    imported = s;
    // The coordinator must confirm the same snapshot before granting a vote.
  }
  const member = url
    ? new StandbySimulationHost({
        id: seat,
        url,
        key: env.HOST_KEY,
        store,
        engine: sim,
        file,
        manual,
        imported,
      })
    : null;
  const started = performance.now(),
    initialCPU = process.cpuUsage();
  let error = '',
    closing = false,
    running = false,
    queue = Promise.resolve();
  function serial(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }
  function status() {
    const c = store?.current,
      s = c?.snapshot,
      p = s && JSON.parse(s.data),
      a = member?.remote ?? c,
      cpu = process.cpuUsage(initialCPU);
    return {
      role: cmd,
      seat: url ? seat : undefined,
      leader: member && !member.ready ? null : a?.leader,
      term: a?.term,
      quorum: election?.quorum ?? member?.remote?.quorum,
      pending: a?.pending,
      paused: a?.paused,
      tick: p?.regions[0].tick,
      revision: p?.revision,
      session: p?.session,
      hash: s?.hash,
      bytes: s?.data.length,
      replicatedBytes: member?.bytes,
      bytesPerSecond: member
        ? Math.round(
            (1000 * member.bytes) / Math.max(1, performance.now() - started),
          )
        : undefined,
      lastTransferMs: member?.transferMs,
      handoffMs: a?.lastHandoff,
      elapsedMs: performance.now() - started,
      cpuMs: (cpu.user + cpu.system) / 1000,
      rss: process.memoryUsage().rss,
      error,
    };
  }
  async function control({ cmd: action, target }) {
    if (action === 'stop') {
      setImmediate(shutdown);
    } else if (action === 'save') {
      requireOk(store?.current);
      WorldSnapshotTransfer.export(file, store.current.snapshot);
    } else if (['pause', 'resume'].includes(action)) {
      if (member) await member.exchange({ op: action });
      else {
        requireOk(solo);
        store.save({ ...store.current, paused: action === 'pause' });
      }
    } else if (action === 'migrate' || action === 'manual')
      await member.migration.migrate(target, action === 'manual');
    else if (action === 'cancel') await member.exchange({ op: 'cancel' });
    else requireOk(action === 'status', 'Unknown command');
    return status();
  }
  const server = createServer(async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && req.url === '/state' && !url) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        const frame = store.current;
        res.end(
          JSON.stringify({
            ...(await sim.view(frame.snapshot)),
            term: frame.term,
            paused: frame.paused,
            leader: frame.leader,
          }),
        );
        return;
      }
      requireOk(!closing && req.method === 'POST' && !req.headers.origin);
      let body = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        body += part;
        requireOk(body.length <= 4096);
      }
      const data = JSON.parse(body);
      const result = await serial(async () => {
        requireOk(!closing);
        if (req.url === '/control') {
          requireOk(
            req.socket.remoteAddress === loopback &&
              req.headers.host === '127.0.0.1:' + port &&
              req.headers['x-origins-control'] === '1',
          );
          return control(data);
        }
        requireOk(coord && req.url === '/member');
        const id =
          members[
            keys.findIndex((k) => req.headers.authorization === 'Bearer ' + k)
          ];
        requireOk(id && id === data.seat);
        return election.request(id, data);
      });
      res.end(JSON.stringify(result));
    } catch (e) {
      res.statusCode = 409;
      res.end(JSON.stringify({ error: e.message }));
    }
  });
  const timer = setInterval(() => {
    if (running || closing) return;
    running = true;
    serial(async () => {
      if (closing) return;
      if (member) await member.pulse();
      else if (coord) election.fence();
      else if (!store.current.paused)
        store.save({
          ...store.current,
          snapshot: await sim.advance(store.current.snapshot),
        });
      error = '';
    })
      .catch((e) => {
        if (error !== e.message) console.error(e.message);
        error = e.message;
      })
      .finally(() => {
        running = false;
      });
  }, tickMs);
  function shutdown() {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    server.close();
    server.closeIdleConnections();
    void serial(() => store?.close());
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  server.listen(port, bind, () =>
    console.log(JSON.stringify({ listening: port, ...status() })),
  );
}
