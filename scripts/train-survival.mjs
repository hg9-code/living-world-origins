import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'vite';

const out = process.argv[2] ?? 'runs/h1-training';
const mode = process.argv[3] ?? 'study';
assert.ok(['study', 'smoke', 'eval'].includes(mode));
const checkpoint = readFileSync('public/models/q1.json', 'utf8');
const loader = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
});
const { environment } = await loader.ssrLoadModule(
  '/src/training/environment.ts',
);
const { learner, actions } = await loader.ssrLoadModule(
  '/src/training/survival-q.ts',
);
const { Encoder, RLPolicy, choices, random } =
  await loader.ssrLoadModule('/src/rl/policy.ts');
await loader.close();
mkdirSync(out, { recursive: true });
const env = await environment(checkpoint);
const pinned = JSON.parse(checkpoint);
const ticks = mode === 'smoke' ? 12 : 64;
const sha = (text) => createHash('sha256').update(text).digest('hex');
const policyFile = join(out, 'candidate.json');
const trainSeeds = [713, 719, 727, 733, 739, 743, 751, 757, 761, 769];
const evalSeeds = [1301, 1303];
const phases = [
  ['nearby food', 'food'],
  ['freshwater', 'water'],
  ['obstacles', 'balanced'],
  ['loop recovery', 'balanced'],
  ['remember resources', 'balanced'],
  ['return to water', 'water'],
  ['dual needs', 'balanced'],
  ['finite reserves', 'balanced'],
  ['alternate terrain', 'balanced'],
  ['alternate founders', 'balanced'],
];
const reportFile = join(out, 'report.json');
const stats =
  mode === 'eval' && existsSync(reportFile)
    ? (JSON.parse(readFileSync(reportFile, 'utf8')).training ?? [])
    : [];
let table = {};
if (mode === 'eval') {
  const { data, sha256 } = JSON.parse(readFileSync(policyFile, 'utf8'));
  assert.equal(sha(JSON.stringify(data)), sha256);
  assert.equal(data.version, 1);
  assert.equal(data.algorithm, 'residual-tabular-q');
  assert.equal(data.world, 'natural9');
  assert.deepEqual(data.trainSeeds, trainSeeds);
  assert.equal(data.base, pinned.sha256);
  assert.deepEqual(data.actions, actions);
  assert.ok(Object.keys(data.table).length <= 100000);
  assert.ok(
    Object.values(data.table).every(
      (row) => row.length === actions.length && row.every(Number.isFinite),
    ),
  );
  table = data.table;
}

async function episode(config, kind, epsilon = 0) {
  await env.reset(config);
  const q = learner(table, config.seed, epsilon);
  const q1 = new RLPolicy(pinned.model.table, random(config.seed));
  let bearing = null,
    score = 0,
    blocked = 0,
    loops = 0,
    drink = null,
    meal = null,
    harvest = 0,
    decisions = 0,
    ns = 0,
    reserveConsumed = 0;
  // Opening reserves use berries. The detailed reserve counter below measures
  // depletion of the initial units before the episode's first harvest.
  const start = performance.now();
  let last;
  while (!env.done()) {
    last = await env.step((input) => {
      const begin = process.hrtime.bigint();
      let next = input.baseline;
      if (kind === 'q1') {
        // Expose only the original V1 sensor fields to the pinned encoder.
        const original = { ...input.observation, version: 1 };
        next = choices[q1.choose(new Encoder(bearing).encode(original))];
        if (next === 'consume') next = 'harvest';
        bearing = input.observation.vision[0]?.bearing ?? null;
      }
      if (kind === 'candidate') next = q.choose(input);
      decisions++;
      ns += Number(process.hrtime.bigint() - begin);
      return next;
    });
    if (epsilon) q.record(last.reward);
    score += last.reward;
    blocked += Number(last.blocked);
    loops += Number(last.loop);
    if (last.accepted && last.proposal === 'drink') drink ??= last.tick;
    if (last.accepted && last.proposal === 'eat') {
      meal ??= last.tick;
      if (config.reserve && !harvest) reserveConsumed++;
    }
    if (
      last.accepted &&
      (last.proposal === 'harvest' || last.proposal === 'consume')
    )
      harvest++;
  }
  q.finish(last.terminated);
  return {
    ...config,
    kind,
    tick: last.tick,
    actor: last.actor,
    survived: !last.terminated,
    health: last.physiology.health,
    score,
    blocked,
    loops,
    drink,
    meal,
    harvest,
    reserveConsumed,
    updates: q.updates,
    wallMs: performance.now() - start,
    inferenceUs: ns / decisions / 1000,
  };
}
if (mode !== 'eval') {
  for (const [i, [name, focus]] of phases.entries()) {
    const result = await episode(
      { seed: trainSeeds[i], ticks, reserve: i >= 7, focus, founder: i % 3 },
      'candidate',
      0.28 - i * 0.014,
    );
    stats.push({ phase: name, ...result });
    console.log('TRAIN', name, result.updates, result.score.toFixed(3));
  }
  assert.ok(Object.values(table).some((row) => row.some((v) => v !== 0)));
  const data = {
    version: 1,
    algorithm: 'residual-tabular-q',
    world: 'natural9',
    base: pinned.sha256,
    actions,
    trainSeeds,
    table,
  };
  writeFileSync(
    policyFile,
    JSON.stringify({ sha256: sha(JSON.stringify(data)), data }, null, 2) + '\n',
  );
}
const runs = [];
for (const seed of mode === 'smoke' ? evalSeeds.slice(0, 1) : evalSeeds)
  for (const reserve of [false, true])
    for (const kind of ['forage-2', 'q1', 'candidate']) {
      runs.push(
        await episode({ seed, ticks, reserve, founder: seed % 3 }, kind),
      );
      console.log('EVAL', seed, reserve, kind, runs.at(-1).score.toFixed(3));
    }
const report = {
  world: 'natural9',
  mode,
  trainSeeds,
  evalSeeds: [...new Set(runs.map((r) => r.seed))],
  training: stats,
  evaluation: runs,
  changedParameters: Object.values(table)
    .flat()
    .filter((value) => value !== 0).length,
  promoted: false,
};
writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
