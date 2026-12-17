import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = (f) => vite.ssrLoadModule('/src/' + f + '.ts');
  const { study, lifetime } = await load('cognition/study');
  const { decode } = await load('workers/models');
  const { pinned } = await load('workers/protocol');
  const model = await decode(readFileSync('public/models/q1.json', 'utf8'));
  if (model.id !== pinned) throw Error('Policy');
  const table = model.model.table;
  const { think } = await load('cognition/brain'),
    { createMind } = await load('cognition/memory');
  const { SensoryManager } = await load('simulation/sensors'),
    { generate, configure } = await load('simulation/world');
  const o = new SensoryManager().read(generate(1), configure({})),
    m = createMind('B');
  const cpu = process.threadCpuUsage ?? process.cpuUsage;
  const start = cpu(),
    begin = performance.now();
  const results = study(table);
  const elapsed = performance.now() - begin,
    used = cpu(start);
  const times = [];
  for (let i = 0; i < 20000; i++) {
    const input = { ...o, tick: i, sampledAt: i };
    const t = performance.now();
    think(m, 'B', input, 'move');
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(
    JSON.stringify(
      {
        version: 1,
        policy: pinned,
        seeds: [1, 64],
        testSeeds: [10001, 10064],
        results,
        lifetime: lifetime(table),
        cpu: cpus()[0].model,
        node: process.version,
        elapsed,
        cpuMs: (used.user + used.system) / 1000,
        rss: process.memoryUsage().rss,
        medianUs: times[10000] * 1000,
        p95Us: times[19000] * 1000,
      },
      null,
      2,
    ),
  );
} finally {
  await vite.close();
}
