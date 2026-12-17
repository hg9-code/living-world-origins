// Use Vite's TS loader in-process. No HTTP listener, WebGL or DOM.
import { createServer } from 'vite';
const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { Environment } = await loader.ssrLoadModule(
    '/src/simulation/environment.ts',
  );
  const env = new Environment();
  let steps = 0,
    contacts = 0;
  const start = performance.now();
  for (let seed = 0; seed < 10; seed++) {
    env.reset(seed);
    while (!env.isTerminated() && !env.isTruncated()) {
      const transition = env.step(env.propose());
      if (transition.nextObservation.touch.includes('blocked')) contacts++;
      steps++;
    }
  }
  const elapsed = performance.now() - start;
  console.log({
    episodes: 10,
    steps,
    contacts,
    stepsPerSecond: Math.round((1000 * steps) / elapsed),
  });
  console.log('Final observation', env.observe());
} finally {
  await loader.close();
}
