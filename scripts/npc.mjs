import { createServer } from 'vite';
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  appendFileSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
const { values: args } = parseArgs({
  args: process.argv.slice(3),
  options: {
    dir: { type: 'string', default: 'runs/713' },
    seed: { type: 'string', default: '713' },
    resume: { type: 'string' },
    until: { type: 'string' },
    model: { type: 'string' },
  },
});
const file = (name) => join(args.dir, name);
const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = (name) => loader.ssrLoadModule('/src/rl/' + name + '.ts');
  const { PolicyValidator, checkpoint, save } = await load('checkpoint');
  const { PolicyEvaluator } = await load('evaluator');
  const evaluate = new PolicyEvaluator();
  const read = (path) => PolicyValidator.load(readFileSync(path, 'utf8'));
  mkdirSync(args.dir, { recursive: true });
  if (process.argv[2] === 'train') {
    const { RLTrainer, settings } = await load('trainer');
    const m = args.resume ? await read(args.resume) : null;
    const trainer = new RLTrainer(
      m?.config ?? { ...settings, seed: Number(args.seed) },
      m?.table,
      m?.episode,
      m?.steps,
    );
    const limit = Number(args.until ?? trainer.config.episodes);
    if (
      !Number.isInteger(limit) ||
      limit <= trainer.episode ||
      limit > trainer.config.episodes ||
      !Number.isInteger(trainer.config.seed) ||
      trainer.config.seed < 0 ||
      trainer.config.seed > 0xffffffff
    )
      throw new Error('Invalid run settings');
    const prefix = String(trainer.episode);
    const log = file('training-' + prefix + '.jsonl');
    if (existsSync(log))
      throw new Error('Use a new --dir or resume into a fresh segment');
    let stopped = false;
    process.on('SIGINT', () => {
      stopped = true;
    });
    const start = performance.now();
    let rows = '';
    while (trainer.episode < limit && !stopped) {
      const metric = trainer.trainOne();
      rows += JSON.stringify(metric) + '\n';
      if (trainer.episode % 50 === 0) await new Promise(setImmediate);
      if (
        trainer.episode % 1500 === 0 ||
        trainer.episode === limit ||
        stopped
      ) {
        appendFileSync(log, rows);
        rows = '';
        const validation = evaluate
          .evaluate(trainer.table, 'trained', 'validation')
          .results.map((r) => r.success);
        const model = checkpoint(trainer, validation);
        const name = 'q-' + trainer.episode + '.json';
        writeFileSync(file(name), await save(model), { flag: 'wx' });
        const row = {
          episode: trainer.episode,
          steps: trainer.steps,
          validation,
          elapsedMs: performance.now() - start,
          name,
        };
        appendFileSync(file('validation.jsonl'), JSON.stringify(row) + '\n');
        console.log(row);
      }
    }
  } else {
    const best = () => {
      const rows = readFileSync(file('validation.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      const score = (row) => row.validation.reduce((sum, v) => sum + v, 0);
      return file(
        'q-' + rows.sort((a, b) => score(b) - score(a))[0].episode + '.json',
      );
    };
    const path = args.model ?? best();
    const m = await read(path);
    const scores = ['random', 'reflex', 'phase02', 'trained'].map((method) =>
      evaluate.evaluate(m.table, method, 'test', 200),
    );
    const report = {
      seed: m.config.seed,
      episode: m.episode,
      steps: m.steps,
      bytes: readFileSync(path).length,
      scores,
    };
    writeFileSync(
      file('evaluation-' + m.episode + '.json'),
      JSON.stringify(report, null, 2),
    );
    for (const s of scores)
      console.log(
        s.method,
        s.results.map((r) => r.success),
        s.inferenceUs,
      );
  }
} finally {
  await loader.close();
}
