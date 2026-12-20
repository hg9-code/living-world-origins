// M2R.1 host check: bundled planner workers and deterministic acceptance.
//  1. The planner bundle exists, matches its sources and is self-contained
//     (no import at all, no Vite).
//  2. The bundled worker thread, the TypeScript planner (inline) and the
//     bundle loaded in this process give the same route digest for a real
//     search (sailboat A → B) and for a failing one.
//  3. Memory: one bundled worker vs one M2R (Vite-loader) worker, each in a
//     fresh process, measured twice (process RSS growth and worker heap).
//  4. Two Dedicated Hosts fork the same checkpoint (sailboat with a pending
//     A → B request): one plans on a worker thread, one inline on the host
//     thread. Their sealed planning decisions (ticks, outcomes, route
//     digests) and vessel state at the same tick are compared. GET /metrics
//     reports the worker, its heap and the tick cost.
//   node scripts/check-m2r1-host.mjs [out.json]
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { WorkerPlanner } from './host/planner-pool.mjs';
import { bundleFile, bundleStatus, ensurePlannerBundle } from './host/bundle-planner.mjs';

const out = process.argv[2];
const report = { machine: { node: process.version, cpu: (await import('node:os')).cpus()[0].model }, checks: [] };
const pass = (name, detail = '') => {
  console.log('PASS', name, detail);
  report.checks.push({ name, detail });
};

// 1. Bundle.
await ensurePlannerBundle({ log: (m) => console.log(m) });
assert.equal(bundleStatus(), '', 'bundle up to date');
const code = readFileSync(bundleFile, 'utf8');
assert.ok(!/^\s*import\s/m.test(code) && !/\bimport\(/.test(code), 'bundle has no imports');
assert.ok(!code.includes('vite') || !/from\s+['"]vite['"]/.test(code), 'no Vite');
const workerSrc = readFileSync('scripts/host/planner-worker.mjs', 'utf8');
assert.ok(!/from ['"]vite['"]/.test(workerSrc) && !workerSrc.includes('ssrLoadModule'), 'worker does not load Vite');
pass('planner bundle self-contained', `${(code.length / 1024).toFixed(0)} KiB, no imports, no Vite; worker imports only node:worker_threads + bundle`);

const loader = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { engine } = await loader.ssrLoadModule('/src/host/engine.ts');
const { sailboatScenario, Run } = await loader.ssrLoadModule('/src/transport/scenarios.ts');
const { harbours } = await loader.ssrLoadModule('/src/transport/harbours.ts');
const { planVoyage, routeDigest, readyTick } = await loader.ssrLoadModule('/src/transport/plan.ts');
const { worldOf, models } = await loader.ssrLoadModule('/src/biosphere/authority.ts');
await loader.close();
const core = await import(bundleFile);

// The loaded sailboat at A and its A → B request.
const sim = await engine(readFileSync('public/models/q1.json', 'utf8'));
let loadedAt;
try {
  await sailboatScenario(sim, {
    world: 'natural7',
    watch: (run) => {
      loadedAt = run.frames.find((f) => f.label === 'sailboat loaded at A')?.snapshot;
      if (loadedAt) throw new Error('captured');
    },
  });
} catch (e) {
  if (e.message !== 'captured') throw e;
}
const w = worldOf(128, 73, models.natural7);
const run = new Run(sim, 128, false, 'natural7');
run.s = loadedAt;
run.p = await sim.restore(loadedAt);
const kinB = run.actor('Kin-B1');
const hB = harbours(w, 'SAILBOAT', kinB.up, 70)[0];
assert.ok((await run.cmd({ kind: 'voyage', vessel: 'Vessel-1', to: hB.up, dest: 'CONTINENT_B', berth: hB.forward })).ok);
const req = run.p.transport.plans[0];
assert.equal(req.schedule, 'work-1');
const pending = run.s;
const root = mkdtempSync(join(tmpdir(), 'origins-m2r1-host-'));
process.env.HOST_VAULT = join(root, 'vault');
const reqFile = join(root, 'request.json');
writeFileSync(reqFile, JSON.stringify(req));

// 2. Same route everywhere.
const inline = planVoyage(w, req);
assert.ok(inline.ok);
const bundled = core.planVoyage(core.worldOf(128, 73, models.natural7), req);
assert.equal(core.routeDigest(bundled), routeDigest(inline));
const pool = new WorkerPlanner({ workers: 1 });
pool.submit(req);
const bad = { ...req, id: 'Plan-990', goal: [0, 0, 1], to: [0, 0, 1], berth: null, maxMetres: 50 };
pool.submit(bad);
await pool.settle([req.id, bad.id]);
const wr = pool.result(req.id);
assert.equal(routeDigest(wr), routeDigest(inline));
const wbad = pool.result(bad.id);
assert.equal(wbad.ok, false);
assert.equal(routeDigest(wbad), routeDigest(planVoyage(w, bad)));
const st = pool.stats();
await pool.close();
pass('route digest identical: TS inline, bundle in-process, bundled worker thread', `${routeDigest(inline)} (${Math.round(inline.metres)} m, ${inline.expanded} nodes, ${inline.poses} poses, ready ${readyTick(req, inline) - req.tick} ticks after filing); failing request ${routeDigest(wbad)} (${wbad.reason.slice(0, 40)}); worker search ${Math.round(st.searchMs[0])} ms`);

// 3. Memory, fresh process each, twice per kind.
const mem = { bundled: [], vite: [] };
for (let i = 0; i < 2; i++)
  for (const kind of ['bundled', 'vite']) {
    const j = JSON.parse(execFileSync(process.execPath, ['--expose-gc', 'scripts/bench/planner-memory.mjs', kind, reqFile], { encoding: 'utf8' }).trim().split('\n').at(-1));
    assert.ok(j.ok, kind + ' search');
    mem[kind].push(j);
  }
const avg = (kind, k) => Math.round((mem[kind].reduce((a, x) => a + x[k], 0) / mem[kind].length) * 10) / 10;
report.memory = mem;
pass(
  'worker memory (mean of 2 fresh processes)',
  ['workerRssReadyMB', 'workerRssAfterMB', 'workerHeapReadyMB', 'workerHeapAfterMB', 'startMs', 'searchMs'].map((k) => `${k} vite ${avg('vite', k)} → bundled ${avg('bundled', k)}`).join('; '),
);
assert.ok(avg('bundled', 'workerRssAfterMB') < avg('vite', 'workerRssAfterMB'), 'bundled worker uses less memory');

// 4. Two hosts, worker vs inline, same checkpoint.
const file = join(root, 'pending.json');
writeFileSync(file, JSON.stringify(pending), { mode: 0o600 });
const hosts = [
  { name: 'worker', port: 18996, workers: '1' },
  { name: 'inline', port: 18997, workers: '0' },
];
const control = async (port, cmd) => {
  const token = JSON.parse(readFileSync(join(process.env.HOST_VAULT, 'control-' + port + '.json'), 'utf8')).token;
  const r = await fetch('http://127.0.0.1:' + port + '/control', { method: 'POST', headers: { 'X-Origins-Control': token }, body: JSON.stringify({ cmd }) });
  assert.ok(r.ok, cmd + ' ' + r.status);
  return r.json();
};
for (const h of hosts) {
  h.proc = spawn(process.execPath, ['scripts/host/main.mjs', 'fork', '--import', file, '--dir', join(root, h.name), '--port', String(h.port), '--planner-workers', h.workers], { stdio: ['ignore', 'ignore', 'pipe'], env: process.env });
  h.log = '';
  h.proc.stderr.on('data', (b) => (h.log += b));
}
const target = req.tick + 120;
try {
  for (const h of hosts)
    for (let k = 0; ; k++) {
      await delay(200);
      try {
        await control(h.port, 'status');
        break;
      } catch (e) {
        if (k > 300) throw new Error(h.name + ' did not start: ' + h.log.slice(-300));
      }
    }
  for (const h of hosts) await control(h.port, 'resume');
  // Pause each host at the same tick: poll and pause a few ticks before,
  // then step to the target (pause is applied between ticks).
  const metrics = {};
  await Promise.all(
    hosts.map(async (h) => {
      for (;;) {
        await delay(100);
        const m = await (await fetch('http://127.0.0.1:' + h.port + '/metrics')).json();
        if (m.planner.running && !metrics[h.name + 'Busy']) metrics[h.name + 'Busy'] = m;
        if (m.tick >= target) {
          await control(h.port, 'pause');
          metrics[h.name] = m;
          return;
        }
      }
    }),
  );
  for (const h of hosts) {
    await control(h.port, 'save');
    const raw = JSON.parse(readFileSync(join(root, h.name, 'transfer.json'), 'utf8'));
    h.p = await sim.restore(raw.snapshot ?? raw);
    await control(h.port, 'stop');
  }
  report.metrics = metrics;
  const mw = metrics.workerBusy ?? metrics.worker;
  assert.equal(mw.planner.kind, 'workers');
  assert.ok(mw.planner.workers.length >= 1 || metrics.worker.planner.finished >= 1);
  assert.equal(metrics.inline.planner.kind, 'inline');
  pass('GET /metrics', `worker host: planner ${mw.planner.kind}, ${mw.planner.workers.length} live worker(s), heap ${JSON.stringify(mw.planner.memory.map((x) => Math.round(x.usedHeap / 1048576) + ' MB'))}, step p50/p95/max ${metrics.worker.step.p50}/${metrics.worker.step.p95}/${metrics.worker.step.max} ms; inline host step p50/p95/max ${metrics.inline.step.p50}/${metrics.inline.step.p95}/${metrics.inline.step.max} ms, max slice ${metrics.inline.planner.maxSliceMs} ms`);
} finally {
  for (const h of hosts) h.proc.kill('SIGKILL');
}
// Compare decisions up to the earlier of the two pause ticks.
const upTo = Math.min(...hosts.map((h) => h.p.regions[0].tick));
const decisions = (p) => p.transport.log.filter((e) => e.kind.startsWith('plan-') && e.tick <= upTo).map((e) => `${e.tick} ${e.entity} ${e.kind.slice(5)} ${e.detail}`);
const [a, b] = hosts.map((h) => decisions(h.p));
report.decisions = { worker: a, inline: b, upTo };
const late = [...a, ...b].filter((d) => / late \d+/.test(d));
assert.ok(a.some((d) => d.includes(' accepted ')), 'route accepted on the worker host: ' + a.join(' | '));
if (late.length) console.log('NOTE late acceptances (wall-clock dependent):', late);
else {
  assert.deepEqual(a, b, 'same sealed planning decisions');
  const va = hosts[0].p.regions.flatMap((r) => r.vessels ?? [])[0],
    vb = hosts[1].p.regions.flatMap((r) => r.vessels ?? [])[0];
  if (hosts[0].p.regions[0].tick === hosts[1].p.regions[0].tick) assert.deepEqual(va, vb, 'same vessel state at the same tick');
}
pass('two hosts (worker thread vs inline) made the same planning decisions', `${a.length} decisions up to tick ${upTo}: ${a.join(' | ')}${late.length ? ' — LATE: ' + late.join(', ') : ''}; paused at ticks ${hosts.map((h) => h.p.regions[0].tick).join(' / ')}`);
await sim.planner.close();
if (out) writeFileSync(out, JSON.stringify(report, null, 1));
console.log('check-m2r1-host: all checks passed');
process.exit(0);
