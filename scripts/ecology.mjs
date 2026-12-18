import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import assert from 'node:assert/strict';
const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const load = (name) => loader.ssrLoadModule('/src/' + name + '.ts');
const { engine } = await load('host/engine'),
  { report, turnover, initialize, lottery, sample } = await load(
    'biosphere/population',
  ),
  { journey, point, cell, locate } = await load('biosphere/terrain'),
  { RegionSnapshotManager } = await load('planet/state'),
  { actor } = await load('planet/simulation');
const { seasonAt } = await load('host/ecology');
const { observeTrip, plan } = await load('biosphere/navigation');
const { evaluate, surface, terrain } = await load('biosphere/terrain');
await loader.close();
const sim = await engine(readFileSync('public/models/q1.json', 'utf8')),
  manager = new RegionSnapshotManager();
const owner = crypto.randomUUID(),
  create = async (seed) => sim.restore(await sim.create(owner, seed, true));
const [mode, path] = process.argv.slice(2);
if (mode === 'check') {
  const p = await sim.restore(JSON.parse(readFileSync(path, 'utf8')));
  console.log({
    session: p.session,
    tick: p.regions[0].tick,
    ecology: !!p.life,
  });
} else if (mode === 'routes') {
  // Same return journey, with and without the first crossing's retained risk.
  const hot = await create(73);
  hot.life.trips.Nova = journey(cell(-3, 0));
  let first = await manager.seal(hot);
  for (let i = 0; i < 15; i++) first = await sim.advance(first);
  for (const retain of [false, true]) {
    const world = await sim.restore(first);
    const previous = world.life.trips.Nova;
    assert(previous.exposure > 0);
    world.life.trips.Nova = {
      ...journey(cell(0, 0)),
      seen: previous.seen,
      exposure: retain ? previous.exposure : 0,
    };
    let s = await manager.seal(world);
    const start = world.regions[0].actors.find((a) => a.id === 'Nova');
    for (let i = 0; i < 20; i++) s = await sim.advance(s);
    const end = (await sim.restore(s)).regions[0].actors.find(
      (a) => a.id === 'Nova',
    );
    assert.equal(locate(end.up), cell(0, 0));
    console.log({
      retain,
      distance: end.distance - start.distance,
      damage: start.vitals.health - end.vitals.health,
    });
  }
  for (const [name, x, y] of [
    ['ford', 6, 0],
    ['ocean', 12, 0],
    ['pass', -7, 0],
    ['migration', 0, 0],
  ]) {
    const p = await create(73);
    p.life.trips.Nova = journey(cell(x, y, name === 'migration' ? 'N' : 'E'));
    let s = await manager.seal(p);
    const visited = new Set();
    for (let i = 0; i < 115; i++) {
      s = await sim.advance(s);
      const q = await sim.restore(s);
      const a = q.regions.flatMap((r) => r.actors).find((a) => a.id === 'Nova');
      visited.add(locate(a.up));
    }
    const q = await sim.restore(s),
      j = q.life.trips.Nova;
    console.log(
      name,
      j.status,
      'plans',
      j.attempts,
      'goal visited',
      visited.has(j.goal),
      'crossings',
      q.life.migrations,
    );
    if (name === 'ford') assert(visited.has(cell(3, 2)));
    if (name === 'pass') assert(visited.has(cell(-4, -2)));
    if (name === 'ocean')
      assert(!visited.has(j.goal) && j.status === 'DESTINATION_UNREACHABLE');
    else assert(visited.has(j.goal));
  }
} else if (mode === 'study') {
  for (const arm of ['individual', 'full'])
    for (const selection of [true, false]) {
      let observations = 0,
        meals = 0,
        offspring = 0;
      for (const seed of [73, 74, 75]) {
        const p = await create(seed);
        p.life.selection = selection;
        const source = p.regions[4];
        const b = source.actors.splice(
          source.actors.findIndex((a) => a.brain),
          1,
        )[0];
        b.up = point(cell(0, 0));
        b.forward = [0, 1, 0];
        p.regions[0].actors.push(b);
        for (const a of p.regions[0].actors) if (a.brain) a.brain.arm = arm;
        let s = await manager.seal(p);
        for (let i = 0; i < 120; i++) s = await sim.advance(s);
        const q = await sim.restore(s);
        offspring += q.life.births;
        for (const a of q.regions[0].actors)
          if (a.brain) {
            observations += a.brain.observations;
            meals += a.meals;
          }
      }
      console.log({ arm, selection, observations, meals, offspring });
    }
  for (const size of [8, 80]) {
    const fractions = [];
    for (let seed = 101; seed <= 200; seed++) {
      const weights = Array(size).fill(1);
      let traits = weights.map((_, i) => i % 2);
      for (let gen = 1; gen <= 20; gen++)
        traits = traits.map(
          (_, i) =>
            traits[
              lottery(weights, sample(seed, gen, 'draw-' + i + '!' + seed))
            ],
        );
      fractions.push(traits.reduce((a, b) => a + b) / size);
    }
    const mean = fractions.reduce((a, b) => a + b) / fractions.length;
    console.log({
      size,
      mean,
      sd: Math.sqrt(
        fractions.reduce((a, b) => a + (b - mean) ** 2, 0) / fractions.length,
      ),
    });
  }
  // One recruitment slot per paired trial. Reset the competitors and resources between trials.
  for (const temp of [9, 27])
    for (const selection of [true, false]) {
      const p = await create(73),
        r = p.regions[4];
      r.actors = [
        actor('Deer-E', 'grazer', point(cell(0, 0, 'F')), [0, 1, 0]),
        actor('Deer-F', 'grazer', point(cell(0, 0, 'F')), [0, 1, 0]),
      ];
      p.regions = [r];
      r.tick = 60;
      r.ambient = temp;
      for (const a of r.actors) {
        a.age = 60;
        a.meals = 1;
      }
      let warm = 0;
      for (let seed = 101; seed <= 300; seed++) {
        r.seed = seed;
        r.patches[0].stock = 3;
        p.life = initialize([r]);
        p.life.selection = selection;
        p.life.mutation = 0;
        p.life.genes['Deer-E'].thermal = 0.1;
        p.life.genes['Deer-F'].thermal = 0.9;
        turnover(p);
        assert.equal(r.actors.length, 3);
        warm += Number(p.life.genes[r.actors.pop().id].thermal === 0.9);
      }
      console.log({ temp, selection, warm, trials: 200 });
    }
  for (const seed of [73, 74, 75]) {
    const p = await create(seed);
    let s = await manager.seal(p);
    for (let tick = 1; tick <= 1440; tick++) {
      s = await sim.advance(s);
      if (tick % 480 === 0) {
        const { habitats, ...summary } = report(await sim.restore(s));
        console.log(JSON.stringify({ seed, tick, ...summary }));
      }
    }
  }
} else if (mode === 'soak') {
  const seed = 73;
  let snapshot = await sim.create(owner, seed, true);
  const probe = await sim.restore(snapshot);
  const average = (runs, fn) => {
    const start = performance.now();
    for (let i = 0; i < runs; i++) fn(i);
    return ((performance.now() - start) * 1000) / runs;
  };
  const j = journey(cell(4, 1)),
    source = cell(2, 1);
  observeTrip(j, source, 0);
  console.log({
    censusUs: average(2000, () => report(probe)),
    knownPlanUs: average(500, () => plan(j, source)),
    routeBytes: Buffer.byteLength(JSON.stringify(j)),
    terrainUs: average(10000, (i) => evaluate(surface(terrain(i % 1089, i)))),
  });
  let high = 0,
    updates = 0,
    consumed = 0,
    replans = 0;
  const start = performance.now();
  for (let tick = 1; tick <= 4800; tick++) {
    const before = await sim.restore(snapshot);
    const replenished = before.regions.reduce(
      (sum, r) =>
        sum +
        r.patches.reduce(
          (a, b) =>
            a +
            Math.min(
              3,
              b.stock +
                Number(
                  tick %
                    (b.kind === 'plant'
                      ? seasonAt(tick, seed, r.id).growthTicks
                      : 30) ===
                    0,
                ),
            ),
          0,
        ),
      0,
    );
    const old = snapshot;
    snapshot = await sim.advance(old);
    const after = await sim.restore(snapshot);
    if (tick % 600 === 0) {
      assert.equal(
        (await sim.advance(JSON.parse(JSON.stringify(old)))).hash,
        snapshot.hash,
      );
      console.log({
        tick,
        alive: report(after).alive,
        births: after.life.births,
        deaths: after.life.deaths,
      });
    }
    const closing = after.regions.reduce(
      (sum, r) => sum + r.patches.reduce((a, b) => a + b.stock, 0),
      0,
    );
    const intakes =
      replenished - closing - (after.life.births - before.life.births);
    const actors = after.regions.flatMap((r) => r.actors);
    const prior = before.regions.flatMap((r) => r.actors);
    const delta = actors.reduce(
      (a, b) => a + b.meals - (prior.find((x) => x.id === b.id)?.meals ?? 0),
      0,
    );
    // A grazer can take one last portion and retire in the same barrier.
    assert(
      intakes >= delta &&
        intakes <= delta + after.life.deaths - before.life.deaths,
    );
    consumed += intakes;
    for (const [id, t] of Object.entries(after.life.trips))
      replans += t.attempts - (before.life.trips[id]?.attempts ?? 0);
    high = Math.max(high, Buffer.byteLength(snapshot.data));
    updates += prior.length;
  }
  console.log({
    seed,
    high,
    updates,
    consumed,
    replans,
    elapsedMs: performance.now() - start,
  });
} else if (mode === 'bench') {
  const count = Number(path ?? 20);
  if (!Number.isInteger(count) || count < 1 || count > 500)
    throw Error('Use 1..500 actors across independent replicas');
  if (count % 5) throw Error('Use multiples of five');
  const worlds = [];
  for (let i = 0; i < count / 5; i++)
    worlds.push(await sim.create(owner, 73 + i, true));
  const start = performance.now(),
    cpu = process.cpuUsage();
  for (let i = 0; i < 40; i++)
    for (let n = 0; n < worlds.length; n++)
      worlds[n] = await sim.advance(worlds[n]);
  const ms = performance.now() - start,
    usage = process.cpuUsage(cpu),
    before = performance.now();
  for (const s of worlds) await sim.restore(s);
  console.log({
    cpu: cpus()[0].model,
    count,
    replicas: worlds.length,
    barriersPerSecond: 40000 / ms,
    cpuMs: (usage.user + usage.system) / 1000,
    rss: process.memoryUsage().rss,
    restoreMs: (performance.now() - before) / worlds.length,
    maxBytes: Math.max(...worlds.map((s) => Buffer.byteLength(s.data))),
  });
} else throw Error('Expected study, routes, check, soak or bench');
