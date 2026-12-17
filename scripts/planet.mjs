import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { once } from 'node:events';
import { cpus } from 'node:os';
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { simulate, borders } = await vite.ssrLoadModule(
  '/src/planet/simulation.ts',
);
const { WorldRegionManager, migrate, RegionSnapshotManager } =
  await vite.ssrLoadModule('/src/planet/state.ts');
const table = JSON.parse(readFileSync('public/models/q1.json', 'utf8')).model
  .table;
const run = (items) => items.map(({ r, b }) => simulate(r, table, b));
if (!isMainThread) {
  parentPort.on('message', (a) => parentPort.postMessage(run(a)));
  parentPort.postMessage(true);
} else {
  const pool = [0, 1].map(() => new Worker(new URL(import.meta.url)));
  try {
    await Promise.all(pool.map((w) => once(w, 'message')));
    console.log(process.version, cpus()[0].model);
    const initial = new WorldRegionManager(
      '90909090-1234-4111-8111-121212121212',
      '90909090-1234-4111-8111-343434343434',
      {},
    ).state;
    const { orbit } = await vite.ssrLoadModule('/src/planet/geometry.ts');
    console.log(orbit(32, 120));
    let single = structuredClone(initial.regions[4]);
    const started = performance.now();
    for (let i = 0; i < 360; i++) single = simulate(single, table);
    console.log(
      'Isolated F ms/tick (no barrier or migration)',
      (performance.now() - started) / 360,
    );
    let reference;
    for (const mode of ['single group', 'six regions', 'two threads']) {
      const p = structuredClone(initial);
      const start = performance.now();
      let crossing = 0,
        ms = 0;
      for (let i = 0; i < 360; i++) {
        const items = p.regions.map((r) => ({ r, b: borders(p.regions, r) }));
        p.regions =
          mode === 'single group'
            ? run(items)
            : mode === 'six regions'
              ? items.flatMap((item) => run([item]))
              : (
                  await Promise.all(
                    pool.map(async (w, k) => {
                      w.postMessage(items.slice(k * 3, k * 3 + 3));
                      return (await once(w, 'message'))[0];
                    }),
                  )
                ).flat();
        const t = performance.now();
        crossing += migrate(p).length;
        ms += performance.now() - t;
      }
      const elapsed = performance.now() - start;
      const s = await new RegionSnapshotManager().seal(p);
      reference ??= s.hash;
      if (s.hash !== reference) throw Error('Replay mismatch');
      console.log({
        mode,
        tps: 360000 / elapsed,
        tickMs: elapsed / 360,
        crossing,
        validationAndMigrationMs: ms / 360,
        bytes: s.data.length,
        rss: process.memoryUsage().rss,
        hash: s.hash,
      });
    }
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
    await vite.close();
  }
}
