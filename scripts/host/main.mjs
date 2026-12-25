import {
  controlEndpoint,
  equal,
  publishControl,
  transport,
} from './security.mjs';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer as viteServer } from 'vite';
import { HostElectionIntegration, members } from './election.mjs';
import { StandbySimulationHost } from './member.mjs';
import { WorkerPlanner } from './planner-pool.mjs';
import { ensurePlannerBundle } from './bundle-planner.mjs';
import {
  HostRecoveryManager,
  WorldSnapshotTransfer,
  requireOk,
  hash,
} from './store.mjs';

const launchCommands = [
  'start',
  'restore',
  'fork',
  'coordinator',
  'standby',
  'witness',
];
const controlCommands = [
  'status',
  'save',
  'pause',
  'resume',
  'stop',
  'manual',
  'migrate',
  'cancel',
];

const help = `Usage: npm run sim:host -- [command] [options]

Default command: start
Launch: ${launchCommands.join(', ')}
Control: ${controlCommands.join(', ')}
manual and migrate require target A or B. Control commands use --port to locate the running host.

Options:
  -h, --help           Show this help
  --port <number>      TCP port (default 8790)
  --dir <path>         World directory (default runs/host-<port>)
  --bind <address>     127.0.0.1 (default) or 0.0.0.0 with TLS
  --ms <number>        Tick interval 25–1000 ms (default 250)
  --seed <number>      Initial world seed (default 73)
  --model ecology      Opt in when creating a solo or coordinator world.
                       Omit to keep existing model or create a legacy world.
  --world <rules>      legacy (default), compatible, natural, natural2, natural3, natural4, natural5, natural6, natural7, natural8, natural9, natural10 or natural11: authoritative
                       geography/terrain/collision rules of a NEW world.
                       Existing worlds keep theirs; see npm run world:migrate.
  --radius <metres>    32 (default), 128 or 512 for a NEW world.
  --planner-workers <n>
                       Worker threads for vessels-2 voyage planning (natural7):
                       1 (default) to 4, or 0 to plan in time slices on the
                       host thread. Never inside a tick.
  --coordinator <url>  Required for standby and witness, optional for start
  --id <seat>          Coordinated host identity (start A, standby B, witness W)
  --import <file>      Verify restore or supply fork or coordinated transfer
  --from <directory>   Fork a stopped world (alternative to --import)

Examples:
  npm run sim:host
  npm run sim:host -- start --model ecology --dir runs/eco11
  npm run sim:host -- status --port 8790

See docs/HOST_AUTHORITY.md and docs/DEDICATED_HOST_MIGRATION.md.`;

function parseCli() {
  const {
    values,
    positionals: [cmd = 'start', target, ...extra],
  } = parseArgs({
    strict: true,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      ...Object.fromEntries(
        [
          'port',
          'dir',
          'bind',
          'id',
          'coordinator',
          'ms',
          'seed',
          'model',
          'world',
          'radius',
          'import',
          'from',
          'planner-workers',
        ].map((name) => [name, { type: 'string' }]),
      ),
    },
  });
  const control = controlCommands.includes(cmd);
  const transfer = cmd === 'manual' || cmd === 'migrate';
  requireOk(control || launchCommands.includes(cmd), 'Unknown command: ' + cmd);
  requireOk(
    !extra.length && (transfer ? ['A', 'B'].includes(target) : !target),
    transfer
      ? cmd + ' requires target A or B'
      : 'Unexpected positional argument',
  );
  if (values.model !== undefined)
    requireOk(
      values.model === 'ecology' &&
        ['start', 'coordinator'].includes(cmd) &&
        !values.coordinator,
      'Use --model ecology only when creating a solo or coordinator world',
    );
  for (const name of ['world', 'radius'])
    if (values[name] !== undefined)
      requireOk(
        ['start', 'coordinator'].includes(cmd) && !values.coordinator,
        'Use --' + name + ' only when creating a solo or coordinator world',
      );
  if (values.world !== undefined)
    requireOk(
      ['legacy', 'compatible', 'natural', 'natural2', 'natural3', 'natural4', 'natural5', 'natural6', 'natural7', 'natural8', 'natural9', 'natural10', 'natural11'].includes(values.world),
      '--world must be legacy, compatible, natural, natural2, natural3, natural4, natural5, natural6, natural7, natural8, natural9, natural10 or natural11',
    );
  if (values['planner-workers'] !== undefined)
    requireOk(
      ['0', '1', '2', '3', '4'].includes(values['planner-workers']),
      '--planner-workers must be 0, 1, 2, 3 or 4',
    );
  if (values.radius !== undefined)
    requireOk(
      ['32', '128', '512'].includes(values.radius),
      '--radius must be 32, 128 or 512',
    );
  return { values, cmd, target };
}

let cli;
try {
  cli = parseCli();
} catch (error) {
  console.error(
    'Dedicated Host: ' + error.message + '\nSee npm run sim:host -- --help',
  );
  process.exit(1);
}
const { values: opts, cmd, target } = cli;
if (opts.help) {
  console.log(help);
  process.exit(0);
}
const port = Number(opts.port ?? 8790),
  bind = opts.bind ?? '127.0.0.1',
  env = process.env;
const loopback = '127.0.0.1';
const root = opts.dir ?? 'runs/host-' + port,
  file = join(root, 'transfer.json');

try {
  requireOk(
    Number.isInteger(port) && port > 0 && port < 65536,
    'Port must be an integer from 1 to 65535',
  );
  if (controlCommands.includes(cmd)) {
    const { url, token } = controlEndpoint(port);
    requireOk(env.NODE_TLS_REJECT_UNAUTHORIZED !== '0');
    const r = await fetch(url, {
      redirect: 'error',
      method: 'POST',
      headers: { 'X-Origins-Control': token },
      body: JSON.stringify({ cmd, target }),
      signal: AbortSignal.timeout(5000),
    });
    console.log(await r.text());
    if (!r.ok) process.exitCode = 1;
  } else await launch();
} catch (error) {
  console.error(
    'Dedicated Host: ' + error.message + '\nSee npm run sim:host -- --help',
  );
  process.exitCode = 1;
}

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
  requireOk(
    ['start', 'restore', 'fork'].includes(cmd) || coord || url,
    'Provide --coordinator',
  );
  requireOk(
    !['restore', 'fork'].includes(cmd) || !url,
    'Restore and fork are solo only',
  );
  requireOk(!opts.from || cmd === 'fork', 'Only fork accepts --from');
  requireOk(
    cmd !== 'fork' || Boolean(opts.from) !== Boolean(opts.import),
    'Fork requires either --import transfer.json or --from directory',
  );
  const { server, tls } = transport(bind, url, env);
  let controlKey;

  requireOk(!coord || !url);
  requireOk(!opts.id || url, 'Member ID requires --coordinator');
  requireOk(
    [loopback, '0.0.0.0'].includes(bind),
    'Bind to 127.0.0.1 or 0.0.0.0',
  );
  requireOk((seat === 'W') === (cmd === 'witness'));
  requireOk(
    !opts.import ||
      cmd === 'fork' ||
      cmd === 'restore' ||
      (url && seat !== 'W'),
  );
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
  const { models } = await vite.ssrLoadModule('/src/biosphere/authority.ts');
  const worldModels = async () => models;
  // vessels-2 route searches run off the tick: worker threads by default.
  // M2R.1: workers run the bundled planner core (rebuilt here if any of
  // its sources changed), never a Vite loader of their own.
  const plannerWorkers = Number(opts['planner-workers'] ?? 1);
  if (plannerWorkers > 0)
    await ensurePlannerBundle({ log: (m) => console.error('Dedicated Host: ' + m) });
  const planner = plannerWorkers > 0 ? new WorkerPlanner({ workers: plannerWorkers }) : undefined;
  const sim = await engine(readFileSync('public/models/q1.json', 'utf8'), { planner });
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
  requireOk(
    !opts.model || !current,
    'Existing world already selects its model. Restart without --model.',
  );
  requireOk(
    (!opts.world && !opts.radius) || !current,
    'Existing world keeps its world rules. Use npm run world:migrate.',
  );
  const solo = !coord && !url;
  const boot = randomUUID();
  if (cmd === 'restore') {
    requireOk(current, 'No committed world in this directory');
    if (opts.import) {
      const s = await WorldSnapshotTransfer.read(opts.import, sim);
      requireOk(
        current.snapshot.hash === s.hash,
        'Checkpoint does not match the latest committed world',
      );
    }
  }
  if (cmd === 'fork') requireOk(!current, 'Fork requires a fresh directory');
  if (!url) {
    const snapshot =
      cmd === 'fork'
        ? await sim.fork(
            opts.from
              ? await WorldSnapshotTransfer.legacy(opts.from, sim)
              : await WorldSnapshotTransfer.read(opts.import, sim),
            boot,
          )
        : current
          ? solo
            ? await sim.transfer(current.snapshot, boot)
            : current.snapshot
          : await sim.create(
              boot,
              Number(opts.seed ?? 73),
              opts.model === 'ecology',
              opts.world || opts.radius
                ? {
                    model: (await worldModels())[opts.world ?? 'legacy'],
                    radius: Number(opts.radius ?? 32),
                  }
                : {},
            );
    store.save({
      snapshot,
      paused: current?.paused ?? cmd === 'fork',
      term: (current?.term ?? 0) + 1,
      leader: solo ? 'solo' : null,
      boot: solo ? boot : null,
      pending: current?.pending ?? null,
    });
  }
  const election = coord ? new HostElectionIntegration(store, sim) : null;
  let manual, imported;
  if (opts.import && url) {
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
    queue = Promise.resolve(),
    depth = 0,
    skipped = 0,
    lastStepMs = 0,
    /** Cache warm-up before the first tick (ms, S2R), or null. */
    warmMs = null;
  /** Recent tick durations (ms, bounded) for GET /metrics. */
  const stepMs = [];
  function serial(task) {
    requireOk(depth < 64, 'Queue full');
    depth++;
    const result = queue.then(task).finally(() => {
      depth--;
    });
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
      recoveredFrom: store?.recoveredFrom,
      skipped,
      lastStepMs,
      warmMs: member?.replication?.warmMs ?? member?.warmMs ?? warmMs,
      queueDepth: depth,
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
  /**
   * Read-only host metrics (M2R.1, GET /metrics, same origin rules as
   * /state): tick cost, queue, memory, region ownership and the planner
   * executor with its workers. Measured values only; a value the runtime
   * cannot measure is null.
   */
  async function metrics() {
    const c = store.current,
      p = JSON.parse(c.snapshot.data),
      sorted = [...stepMs].sort((a, b) => a - b),
      q = (k) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * k))] : null),
      m = process.memoryUsage(),
      ps = sim.planner.stats(),
      pick = (a) => ({ n: a.length, p50: a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null, max: a.length ? Math.max(...a) : null });
    return {
      at: Date.now(),
      tick: p.regions[0].tick,
      revision: p.revision,
      session: p.session,
      tickMs: tickMs,
      step: { last: Math.round(lastStepMs * 10) / 10, p50: q(0.5), p95: q(0.95), max: sorted.at(-1) ?? null, samples: sorted.length },
      skipped,
      queueDepth: depth,
      paused: c.paused,
      term: c.term,
      leader: c.leader,
      uptimeMs: Math.round(performance.now() - started),
      memory: { rss: m.rss, heapUsed: m.heapUsed, external: m.external },
      regions: p.regions.map((r) => ({ id: r.id, owner: r.owner, epoch: r.epoch, actors: r.actors.length, wildlife: r.wildlife?.length ?? 0, vessels: r.vessels?.length ?? 0 })),
      planner: {
        kind: ps.kind,
        threads: plannerWorkers,
        submitted: ps.submitted,
        finished: ps.finished,
        failed: ps.failed,
        timeouts: ps.timeouts,
        cancelled: ps.cancelled,
        crashes: ps.crashes ?? 0,
        queued: ps.queued,
        running: ps.running,
        pending: p.transport?.plans?.length ?? 0,
        searchMs: pick(ps.searchMs),
        queueMs: pick(ps.queueMs),
        cpuMs: pick(ps.cpuMs ?? []),
        maxSliceMs: ps.kind === 'inline' ? Math.round(ps.maxSliceMs * 10) / 10 : null,
        workers: sim.planner.workers?.() ?? [],
        memory: (await sim.planner.memory?.()) ?? [],
      },
      error,
    };
  }
  async function control({ cmd: action, target }) {
    if (action === 'stop') {
      const receipt = finalize();
      return { ...status(), stopped: true, receipt };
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
  server.on('request', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && ['/state', '/metrics'].includes(req.url) && !url) {
        const origin = req.headers.origin;
        if (origin) {
          const u = new URL(origin);
          requireOk(
            origin === env.HOST_UI_ORIGIN ||
              origin === (tls ? 'https' : 'http') + '://' + req.headers.host ||
              ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname),
            'Untrusted viewer origin',
          );
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
        }
        if (req.url === '/metrics') {
          res.end(JSON.stringify(await metrics()));
          return;
        }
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
              equal(req.headers['x-origins-control'], controlKey),
          );
          return control(data);
        }
        requireOk(coord && req.url === '/member');
        const id =
          members[
            keys.findIndex((k) =>
              equal(req.headers.authorization, 'Bearer ' + k),
            )
          ];
        requireOk(
          id && id === data.seat && data.protocol === 2,
          'Invalid membership or protocol',
        );
        return election.request(id, data);
      });
      res.end(JSON.stringify(result));
    } catch (e) {
      res.statusCode = 409;
      res.end(JSON.stringify({ error: e.message }));
    }
  });
  // S2R cold start: fill the query caches for the first tick before
  // stepping (read-only; results unchanged), so the first step of a
  // freshly started host stays within the lease.
  if (store?.current?.snapshot && sim.warm) warmMs = Math.round(await sim.warm(store.current.snapshot));
  const timer = setInterval(() => {
    if (closing) return;
    if (running || depth >= 60) {
      skipped++;
      return;
    }
    const tickStart = performance.now();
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
        lastStepMs = performance.now() - tickStart;
        stepMs.push(Math.round(lastStepMs * 10) / 10);
        if (stepMs.length > 240) stepMs.shift();
        running = false;
      });
  }, tickMs);
  function finalize() {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    try {
      if (!store?.current) return null;
      store.save(store.current);
      return { seq: store.head.seq, hash: store.current.snapshot.hash };
    } catch (e) {
      process.exitCode = 1;
      throw e;
    } finally {
      store?.close();
      void sim.planner.close();
      setImmediate(() => server.close());
    }
  }
  function shutdown() {
    if (closing) return;
    clearInterval(timer);
    server.close();
    closing = true;
    queue
      .then(() => {
        closing = false;
        const receipt = finalize();
        console.log(JSON.stringify({ stopped: true, receipt }));
      })
      .catch((e) => {
        console.error(e.message);
        process.exitCode = 1;
      });
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  server.listen(port, bind, () => {
    controlKey = publishControl(port, tls);
    console.log(JSON.stringify({ listening: port, ...status() }));
  });
}
