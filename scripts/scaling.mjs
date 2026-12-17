import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = (f) => vite.ssrLoadModule('/src/planet/' + f + '.ts');
  const { WorkerResultVerificationManager } = await load('verification');
  const { SphericalPathPlanner } = await load('navigation');
  const { SphericalWorld } = await load('geometry');
  const { simulate, initial } = await load('simulation');
  const q = JSON.parse(readFileSync('public/models/q1.json', 'utf8')).model
    .table;
  const w = new SphericalWorld(),
    peer = crypto.randomUUID();
  const cpu = process.threadCpuUsage ?? process.cpuUsage;
  const elapsed = (start) => {
    const x = cpu(start);
    return (x.user + x.system) / 1000;
  };
  console.log(
    cpus()[0].model,
    process.version,
    'thread clock',
    !!process.threadCpuUsage,
  );
  const transitions = [];
  let r = initial(w, 'F', peer);
  for (let i = 0; i < 240; i++) {
    const n = simulate(r, q);
    transitions.push([r, n]);
    r = n;
  }
  async function bench(mode) {
    const v = new WorkerResultVerificationManager(mode);
    const begin = cpu();
    for (const [old, next] of transitions) {
      if (mode === 'TRUSTED_LOCAL') simulate(old, q);
      else await v.verify(old, next, peer, async () => simulate(old, q));
    }
    return { mode, cpuMs: elapsed(begin), replays: v.replays };
  }
  const modes = ['STRICT', 'REMOTE_VALIDATED', 'TRUSTED_LOCAL'];
  for (const mode of modes) await bench(mode);
  const rows = [];
  for (let i = 0; i < 10; i++)
    for (const mode of modes.reverse()) rows.push(await bench(mode));
  for (const mode of modes) {
    const batch = rows.filter((x) => x.mode === mode);
    console.log(
      mode,
      'CPU ms/240',
      batch.reduce((s, x) => s + x.cpuMs, 0) / batch.length,
      'replay',
      batch[0].replays,
    );
  }
  const g = new SphericalPathPlanner(32);
  for (let i = 0; i < 120; i++)
    g.observe(
      { up: w.at(0, i * 3), water: false, height: 0, biome: 'test' },
      i ? i - 1 : undefined,
    );
  const start = performance.now();
  for (let i = 0; i < 200; i++) {
    g.update(1, { up: w.at(0, 3), water: false, height: i % 2, biome: 'test' });
    if (g.route(0, 119).length !== 120) throw Error('Missing path');
  }
  console.log(
    '120 node route ms',
    (performance.now() - start) / 200,
    'RSS',
    process.memoryUsage().rss,
  );
} finally {
  await vite.close();
}
