import { createServer } from 'vite';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
try {
  const {
    conditions,
    design,
    SocialExperienceEvaluator,
    summarize,
    fieldTrial,
  } = await loader.ssrLoadModule('/src/social/experiments.ts');
  const { MultiAgentEnvironment } = await loader.ssrLoadModule(
    '/src/social/environment.ts',
  );
  const { PolicyValidator } = await loader.ssrLoadModule(
    '/src/rl/checkpoint.ts',
  );
  const { controller } = await loader.ssrLoadModule('/src/rl/evaluator.ts');
  const source = readFileSync('public/models/q1.json', 'utf8');
  const teacher = await PolicyValidator.load(source);
  const teacherHash = createHash('sha256').update(source).digest('hex');
  const study = new SocialExperienceEvaluator();
  const path = 'runs/social';
  mkdirSync(path, { recursive: true });
  const save = (file, data) =>
    writeFileSync(path + '/' + file + '.json', JSON.stringify(data, null, 2));
  const studentHash = (students) =>
    createHash('sha256').update(JSON.stringify(students)).digest('hex');
  const start = performance.now();
  if (process.argv[2] === 'train') {
    const students = conditions.flatMap((condition) =>
      Array.from({ length: design.runs }, (_, run) =>
        study.train(teacher.table, condition, run),
      ),
    );
    save('students', {
      design,
      teacherHash,
      students,
      checksum: studentHash(students),
    });
    console.log(students.length, 'learners', performance.now() - start, 'ms');
  } else {
    const text = readFileSync(path + '/students.json', 'utf8');
    if (text.length > 1000000) throw new Error('Oversized study');
    const data = JSON.parse(text);
    if (
      !Array.isArray(data.students) ||
      data.students.length !== conditions.length * design.runs ||
      data.students.some(
        (s, i) =>
          s.condition !== conditions[Math.floor(i / design.runs)] ||
          s.run !== i % design.runs ||
          s.training.length !== design.practice,
      ) ||
      data.checksum !== studentHash(data.students) ||
      data.teacherHash !== teacherHash ||
      JSON.stringify(data.design) !== JSON.stringify(design)
    )
      throw new Error('Rerun training for current design');
    const rows = data.students.flatMap((s) =>
      [false, true].map((transfer) => study.evaluate(s, transfer)),
    );
    const results = summarize(rows);
    save(
      'field',
      Array.from({ length: design.runs }, (_, i) =>
        fieldTrial(data.students, i),
      ),
    );
    save('evaluation', {
      design,
      teacherHash,
      checksum: data.checksum,
      results,
      rows,
      training: data.students.map(({ table, ...record }) => record),
    });
    console.table(
      results.map((r) => ({
        condition: r.condition,
        transfer: r.transfer,
        success: r.success.mean,
        sd: r.success.sd,
        gain: r.gain.mean,
        examples: r.examples.mean,
      })),
    );
    const env = new MultiAgentEnvironment(450000000, {
      humans: 4,
      animals: 4,
      horizon: 200,
    });
    const policies = Array.from({ length: 4 }, (_, i) =>
      controller('trained', teacher.table, i + 500),
    );
    const begin = performance.now();
    while (env.getActiveAgents().length) {
      const actions = {};
      for (const id of env.getActiveAgents())
        if (env.getAgentStatus(id).species === 'human')
          actions[id] = policies[Number(id.slice(1))].act(env.observe(id));
      env.step(actions);
    }
    const profile = {
      seed: 450000000,
      rounds: env.round,
      elapsedMs: performance.now() - begin,
      heapUsed: process.memoryUsage().heapUsed,
      snapshotBytes: Buffer.byteLength(env.serializeState()),
      metrics: env.metrics(),
    };
    save('profile', profile);
    console.log(profile);
    const exchange = Array.from({ length: design.runs }, (_, i) => {
      const env = new MultiAgentEnvironment(450002000 + i, {
        humans: 4,
        animals: 2,
        horizon: 120,
        profiles: Array.from({ length: 4 }, () => ({
          policy: 'social',
          exchange: true,
        })),
      });
      let heard = 0;
      while (env.getActiveAgents().length) {
        const ids = env
          .getActiveAgents()
          .filter((id) => env.getAgentStatus(id).species === 'human');
        env.step();
        for (const id of ids) heard += env.observe(id).witness.pulses.length;
      }
      return { seed: 450002000 + i, heard, metrics: env.metrics() };
    });
    save('exchange', exchange);
  }
} finally {
  await loader.close();
}
