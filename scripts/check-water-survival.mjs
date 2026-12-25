import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const output = process.argv[2] ?? 'runs/h1r2-water';
const seeds = (process.argv[3] ?? '5,19').split(',').map(Number);
assert.ok(seeds.every(Number.isSafeInteger));
const checkpoint = readFileSync('public/models/q1.json', 'utf8');
const model = JSON.parse(checkpoint);
const artifact = JSON.parse(readFileSync('docs/performance/h1r/experimental-candidate.json', 'utf8'));
assert.equal(artifact.sha256, createHash('sha256').update(JSON.stringify(artifact.data)).digest('hex'));
assert.equal(artifact.data.world, 'natural11');
assert.equal(artifact.data.base, model.sha256);
const h1 = JSON.parse(readFileSync('docs/performance/h1r2/h1-residual.json', 'utf8'));
assert.equal(h1.sha256, createHash('sha256').update(JSON.stringify(h1.data)).digest('hex'));
assert.equal(h1.data.base, model.sha256);

const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, watch: null, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { environment } = await vite.ssrLoadModule('/src/training/environment.ts');
const { actions, learner } = await vite.ssrLoadModule('/src/training/survival-q.ts');
const { cues, cueOf } = await vite.ssrLoadModule('/src/survival/forage.ts');
const { Encoder, RLPolicy, choices, random } = await vite.ssrLoadModule('/src/rl/policy.ts');
await vite.close();
assert.deepEqual(artifact.data.actions, actions);
const env = await environment(checkpoint);
assert.deepEqual(h1.data.actions, actions);
const suite = (process.argv[4] ?? 'W1,W2,W3,W4,W5,W6,W7,W8,W9,W10').split(',');
assert.ok(suite.every((name) => /^W([1-9]|10)$/.test(name)));
const report = [];
const flush = () => {
  const final = join(output, 'water-traces.json');
  const pending = `${final}.${process.pid}.tmp`;
  writeFileSync(pending, JSON.stringify(report, null, 2) + '\n');
  renameSync(pending, final);
};
mkdirSync(output, { recursive: true });
for (const seed of seeds) for (const waterCase of suite) for (const reserve of waterCase === 'W7' ? [true] : waterCase === 'W8' ? [false] : [false, true]) {
  const ticks = ['W1', 'W5'].includes(waterCase) ? 6 : 48;
  const founder = waterCase === 'W9' ? 2 : waterCase === 'W10' ? 4 : 0;
  const config = { seed, waterCase, reserve, world: 'natural11', focus: 'water', ticks: ticks + (waterCase === 'W6' ? 12 : 0), founder };
  for (const arm of ['forage-2', 'pinned-q1', 'h1-residual', 'h1r-residual']) {
    try {
      await env.reset(config);
    } catch (error) {
      if (!/fixture|safe habitat|safe founder|recorded discovery/i.test(error.message)) throw error;
      report.push({ config, status: 'blocked', reason: error.message });
      console.log(seed, waterCase, reserve, 'blocked:', error.message);
      flush();
      break;
    }
    const initial = env.fixture();
    const q1 = new RLPolicy(model.model.table, random(seed));
    const residual = learner(arm === 'h1-residual' ? h1.data.table : artifact.data.table, seed, 0);
    let bearing = null;
    const trace = [];
    const warmup = [];
    if (waterCase === 'W6') {
      warmup.push(await env.step(() => 'drink'));
      for (let i = 0; i < 11; i++) warmup.push(await env.step(() => 'move'));
      if (!warmup[0].drinking.natural || warmup.at(-1).drinking.reachable) {
        report.push({ config, status: 'blocked', reason: 'Could not discover and leave the bank', warmup });
        flush();
        break;
      }
    }
    while (!env.done()) {
      const result = await env.step((input) => {
        if (arm === 'forage-2') return input.baseline;
        if (arm.endsWith('residual')) return residual.choose(input);
        const choice = choices[q1.choose(new Encoder(bearing).encode({ ...input.observation, version: 1 }))];
        bearing = input.observation.vision[0]?.bearing ?? null;
        return choice === 'consume' ? 'harvest' : choice;
      });
      trace.push({ ...result, observation: env.observe() });
    }
    const first = trace.find((t) => t.drinking.natural);
    const observed = trace.some(({ observation: o }) => o.waterAtHand || o.hearing.length || o.vision.some((f) => cueOf(f.hue) === cueOf(cues.water)));
    const moved = trace.some((t) => t.drinking.movedMetres > 0);
    const atHand = trace.some((t) => t.drinking.reachable);
    const attempted = trace.some((t) => t.proposal === 'drink');
    const authorized = trace.some((t) => t.proposal === 'drink' && t.accepted);
    const failure = first ? null : !observed ? 'no-local-cue' : !atHand && !moved ? 'no-accepted-movement' : !atHand ? 'bank-out-of-reach' : !attempted ? 'no-drink-proposal' : !authorized ? 'drink-refused' : 'no-thirst-decrease';
    report.push({ config, arm, initial, firstDrink: first ? first.tick - warmup.length : null, failure, warmup, trace });
    flush();
    console.log(seed, waterCase, reserve, arm, first?.tick ?? failure);
  }
  writeFileSync(join(output, 'water-traces.json'), JSON.stringify(report, null, 2) + '\n');
}
