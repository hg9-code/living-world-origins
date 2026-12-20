// Bundled planner core for Dedicated Host worker threads (M2R.1).
//
// M2R workers each started their own Vite SSR loader and transpiled the
// TypeScript planner at runtime (~228 MB RSS per worker). This compiles
// src/transport/plan-entry.ts once into dist-host/planner-core.mjs: one
// self-contained ES module that planner-worker.mjs imports with plain
// `import()`. The manifest records the SHA-256 of every source module in
// the bundle; `ensurePlannerBundle` rebuilds when any of them changed, so
// a worker never runs a planner older than the host's own rules.
//
//   node scripts/host/bundle-planner.mjs          build (npm run build:planner)
//   node scripts/host/bundle-planner.mjs --check  exit 1 if missing or stale
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const bundleDir = join(root, 'dist-host');
export const bundleFile = join(bundleDir, 'planner-core.mjs');
const manifestFile = join(bundleDir, 'planner-core.json');
const entry = 'src/transport/plan-entry.ts';
const sha = (data) => createHash('sha256').update(data).digest('hex');

export async function buildPlannerBundle({ quiet = false } = {}) {
  const { build } = await import('vite');
  const t0 = performance.now();
  const out = await build({
    root,
    configFile: false,
    logLevel: quiet ? 'error' : 'warn',
    publicDir: false,
    build: {
      ssr: entry,
      outDir: bundleDir,
      emptyOutDir: true,
      minify: false,
      target: 'node22',
      reportCompressedSize: false,
      rollupOptions: { output: { entryFileNames: 'planner-core.mjs', format: 'es', inlineDynamicImports: true } },
    },
    ssr: { noExternal: true, target: 'node' },
  });
  const chunk = [out].flat().flatMap((o) => o.output).find((c) => c.type === 'chunk' && c.isEntry);
  const sources = Object.keys(chunk.modules)
    .filter((id) => !id.startsWith('\0') && existsSync(id.split('?')[0]))
    .map((id) => id.split('?')[0])
    .sort()
    .map((file) => ({ file: relative(root, file), sha256: sha(readFileSync(file)) }));
  const code = readFileSync(bundleFile);
  for (const banned of ['from "vite"', "from 'vite'", 'ssrLoadModule'])
    if (code.includes(banned)) throw new Error('planner bundle must not load Vite: ' + banned);
  const manifest = { entry, built: new Date().toISOString(), node: process.version, bytes: code.length, sha256: sha(code), sources };
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 1));
  if (!quiet) console.log(`planner bundle: ${relative(root, bundleFile)} ${(code.length / 1024).toFixed(0)} KiB from ${sources.length} modules in ${Math.round(performance.now() - t0)} ms`);
  return manifest;
}

/** Why the bundle cannot be used as is ('' when it matches every source). */
export function bundleStatus() {
  if (!existsSync(bundleFile) || !existsSync(manifestFile)) return 'missing';
  let m;
  try {
    m = JSON.parse(readFileSync(manifestFile, 'utf8'));
  } catch {
    return 'unreadable manifest';
  }
  if (sha(readFileSync(bundleFile)) !== m.sha256) return 'bundle modified';
  for (const s of m.sources) {
    const file = join(root, s.file);
    if (!existsSync(file)) return 'source removed: ' + s.file;
    if (sha(readFileSync(file)) !== s.sha256) return 'source changed: ' + s.file;
  }
  return '';
}

/** Build the bundle if it is missing or older than any of its sources. */
export async function ensurePlannerBundle({ log = () => {} } = {}) {
  const why = bundleStatus();
  if (!why) return { rebuilt: false };
  log('planner bundle ' + why + ': building ' + relative(root, bundleFile));
  await buildPlannerBundle({ quiet: true });
  return { rebuilt: true, why };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.includes('--check')) {
    const why = bundleStatus();
    console.log(why ? 'planner bundle: ' + why : 'planner bundle: up to date');
    process.exitCode = why ? 1 : 0;
  } else await buildPlannerBundle();
}
