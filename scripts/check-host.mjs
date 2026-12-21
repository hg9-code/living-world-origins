import { createServer, connect } from 'node:net';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
const root = mkdtempSync(join(tmpdir(), 'origins-')),
  keys = ['A', 'B', 'W'].map(() => randomBytes(24).toString('hex'));
const port = Number(process.env.TEST_PORT ?? 18970);
// OPT.4: optionally create the solo and coordinated worlds under other world
// rules (e.g. --world natural2 --radius 128) and check every host agrees.
const option = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const worldName = option('--world'),
  worldRadius = option('--radius');
const worldArgs = [
  ...(worldName ? ['--world', worldName] : []),
  ...(worldRadius ? ['--radius', worldRadius] : []),
];
const expectedRules = {
  compatible: { geography: 'fixture-1', terrain: 'relief-1', collision: 'trunks-1' },
  natural: { geography: 'continents-1', terrain: 'relief-1', collision: 'trunks-1' },
  natural2: { geography: 'continents-2', terrain: 'relief-2', collision: 'trunks-2' },
  natural3: {
    geography: 'continents-3',
    terrain: 'relief-2',
    collision: 'trunks-2',
    ecosystem: 'ecosystems-1',
    species: 'species-1',
  },
  natural4: {
    geography: 'continents-4',
    terrain: 'relief-3',
    collision: 'trunks-3',
    ecosystem: 'ecosystems-2',
    species: 'species-2',
    fauna: 'wildlife-1',
  },
  natural5: {
    geography: 'continents-5',
    terrain: 'relief-3',
    collision: 'trunks-4',
    ecosystem: 'ecosystems-2',
    species: 'species-2',
    fauna: 'wildlife-1',
    population: 'founders-1',
  },
  natural6: {
    geography: 'continents-5',
    terrain: 'relief-3',
    collision: 'trunks-4',
    ecosystem: 'ecosystems-2',
    species: 'species-2',
    fauna: 'wildlife-1',
    population: 'founders-1',
    transport: 'vessels-1',
    cargo: 'cargo-1',
  },
  natural7: {
    geography: 'continents-5',
    terrain: 'relief-3',
    collision: 'trunks-4',
    ecosystem: 'ecosystems-2',
    species: 'species-2',
    fauna: 'wildlife-1',
    population: 'founders-1',
    transport: 'vessels-2',
    cargo: 'cargo-1',
  },
  natural8: {
    geography: 'continents-5',
    terrain: 'relief-3',
    collision: 'trunks-4',
    ecosystem: 'ecosystems-2',
    species: 'species-2',
    fauna: 'wildlife-1',
    population: 'founders-1',
    transport: 'vessels-2',
    cargo: 'cargo-1',
    survival: 'survival-1',
    forage: 'forage-1',
    diet: 'fauna-diet-1',
  },
  natural9: {
    geography: 'continents-5',
    terrain: 'relief-3',
    collision: 'trunks-4',
    ecosystem: 'ecosystems-2',
    species: 'species-2',
    fauna: 'wildlife-1',
    population: 'founders-1',
    transport: 'vessels-2',
    cargo: 'cargo-1',
    survival: 'survival-1',
    forage: 'forage-2',
    diet: 'fauna-diet-1',
  },
  natural10: {
    geography: 'continents-5',
    terrain: 'relief-3',
    collision: 'trunks-4',
    ecosystem: 'ecosystems-2',
    species: 'species-2',
    fauna: 'wildlife-1',
    population: 'founders-1',
    transport: 'vessels-2',
    cargo: 'cargo-1',
    survival: 'survival-1',
    forage: 'forage-2',
    diet: 'fauna-diet-1',
    habitat: 'habitat-1',
  },
  natural11: {
    geography: 'continents-5',
    terrain: 'relief-3',
    collision: 'trunks-4',
    ecosystem: 'ecosystems-2',
    species: 'species-2',
    fauna: 'wildlife-1',
    population: 'founders-1',
    transport: 'vessels-2',
    cargo: 'cargo-1',
    survival: 'survival-1',
    forage: 'forage-2',
    diet: 'fauna-diet-1',
    habitat: 'habitat-1',
    reserve: 'reserve-1',
  },
}[worldName];
/** Continent records seen on the first host (continents-3 worlds). */
let continentsSeen;
/** The checkpoint carries the requested rules and radius everywhere. */
function sameWorld(p, label) {
  if (expectedRules) assert.deepEqual(p.world, expectedRules, label);
  else assert.equal(p.world, undefined, label);
  for (const r of p.regions)
    assert.equal(r.radius, Number(worldRadius ?? 32), label + ' radius');
  // continents-3: every host and replica carries the same three continents.
  if (['continents-3', 'continents-4', 'continents-5'].includes(expectedRules?.geography)) {
    assert.deepEqual(
      p.continents.map((c) => c.id),
      ['CONTINENT_A', 'CONTINENT_B', 'CONTINENT_C'],
      label + ' continents',
    );
    continentsSeen ??= p.continents;
    assert.deepEqual(p.continents, continentsSeen, label + ' continents agree');
  } else assert.equal(p.continents, undefined, label + ' continents');
  // wildlife-1: every host carries the same wildlife record shape and
  // continental populations; wildlife lives inside the regions.
  if (expectedRules?.fauna) {
    assert.equal(p.fauna.version, 'wildlife-1', label + ' fauna');
    assert.deepEqual(p.populations.map((q) => q.continent), ['CONTINENT_A', 'CONTINENT_B', 'CONTINENT_C'], label + ' populations');
    assert.ok(p.regions.every((r) => Array.isArray(r.wildlife)), label + ' wildlife');
  } else assert.equal(p.fauna, undefined, label + ' fauna');
  // founders-1 (M1): every population lists its continent's founders, and
  // every founder exists exactly once across the regions.
  if (expectedRules?.population) {
    const actors = p.regions.flatMap((r) => r.actors.map((a) => a.id));
    const founders = actors.filter((id) => /^Kin-[ABC][1-3]$/.test(id));
    assert.equal(new Set(founders).size, founders.length, label + ' founders unique');
    for (const q of p.populations)
      assert.ok(q.founders.some((id) => id.startsWith('Kin-' + q.continent.slice(-1))), label + ' founders on ' + q.continent);
    founderSeen ??= founders.slice().sort();
    if (!p.life) assert.deepEqual(founders.slice().sort(), founderSeen, label + ' founders agree');
  }
}
/** Founder ids seen on the first host (founders-1 worlds). */
let founderSeen;
const url = (i) => 'http://127.0.0.1:' + (port + i);
const children = new Set();
process.env.HOST_VAULT = join(root, 'authority');
const token = (i) =>
  JSON.parse(
    readFileSync(
      join(process.env.HOST_VAULT, 'control-' + (port + i) + '.json'),
      'utf8',
    ),
  ).token;
// Route A through a cuttable TCP link. Leave the host process and its control socket alive.
let partition = false;
const paths = new Set();
const proxy = createServer((client) => {
  if (partition) {
    client.destroy();
    return;
  }
  const upstream = connect(port, '127.0.0.1');
  paths.add(client);
  client.on('close', () => {
    paths.delete(client);
    upstream.destroy();
  });
  upstream.on('close', () => client.destroy());
  client.on('error', () => client.destroy());
  upstream.on('error', () => upstream.destroy());
  client.pipe(upstream).pipe(client);
});
proxy.listen(port + 5, '127.0.0.1');
await once(proxy, 'listening');

function start(i, ...args) {
  const command = ['coordinator', 'start', 'standby', 'witness', 'start'][i];
  const p = spawn(
    process.execPath,
    [
      'scripts/host/main.mjs',
      command,
      '--dir',
      join(root, String(i)),
      '--port',
      String(port + i),
      '--ms',
      '100',
      ...(i > 0 && i < 4 ? ['--coordinator', url(i === 1 ? 5 : 0)] : []),
      ...args,
    ],
    {
      env: {
        ...process.env,
        HOST_KEYS: i === 0 ? keys.join(',') : '',
        HOST_KEY: keys[i - 1] ?? '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  children.add(p);
  p.stdout.on('data', () => {});
  p.stderr.on('data', (b) => {
    p.log = (p.log ?? '') + b;
  });
  p.on('exit', () => children.delete(p));
  return p;
}
async function control(i, cmd = 'status', target) {
  const r = await fetch(url(i) + '/control', {
    method: 'POST',
    headers: { 'X-Origins-Control': token(i) },
    body: JSON.stringify({ cmd, target }),
  });
  const v = await r.json();
  assert.ok(r.ok, v.error);
  return v;
}
async function wait(i, fn) {
  let last;
  for (let k = 0; k < 200; k++) {
    try {
      last = await control(i);
      if (fn(last)) return last;
    } catch {}
    await delay(80);
  }
  throw Error('Timeout ' + i + ' ' + JSON.stringify(last));
}
async function stop(i, p, kill = false) {
  const end = once(p, 'exit');
  if (kill) p.kill('SIGKILL');
  else {
    const result = await control(i, 'stop');
    assert.equal(result.stopped, true);
    if (i !== 3) assert.equal(result.receipt.hash, result.hash);
  }
  const [code] = await end;
  if (!kill) assert.equal(code, 0);
}
const read = (i) =>
  JSON.parse(
    JSON.parse(readFileSync(join(root, String(i), 'transfer.json'), 'utf8'))
      .data,
  );
const minds = (p) =>
  p.regions
    .flatMap((r) => r.actors.filter((a) => a.brain).map((a) => [a.id, a.brain]))
    .sort();
const state = async (i) => (await fetch(url(i) + '/state')).json();
try {
  const solo = start(4, ...worldArgs);
  const before = await wait(4, (x) => x.tick >= 0);
  await control(4, 'save');
  const initial = read(4);
  sameWorld(initial, 'solo');
  await wait(4, (x) => x.tick > before.tick + 18);
  const paused = await control(4, 'pause');
  await control(4, 'save');
  const after = read(4);
  assert.notDeepEqual(minds(after), minds(initial));
  assert.notEqual(after.regions[0].ambient, initial.regions[0].ambient);
  assert.notEqual(
    after.regions[0].actors[0].distance,
    initial.regions[0].actors[0].distance,
  );
  assert.ok(minds(after).some(([, m]) => m.wins));
  assert.ok(!JSON.stringify(await state(4)).includes('brain'));
  const duplicate = start(4, '--port', String(port + 6));
  assert.notEqual((await once(duplicate, 'exit'))[0], 0);
  assert.match(duplicate.log, /locked/);
  await stop(4, solo);
  const copy = join(root, 'clone');
  cpSync(join(root, '4'), copy, { recursive: true });
  const clone = spawn(
    process.execPath,
    [
      'scripts/host/main.mjs',
      'start',
      '--dir',
      copy,
      '--port',
      String(port + 6),
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let reason = '';
  clone.stderr.on('data', (data) => (reason += data));
  assert.equal((await once(clone, 'exit'))[0], 1);
  assert.match(reason, /Missing authority binding/);
  console.log('PASS cloned directory refused');
  const db = new DatabaseSync(join(root, '4', 'world.sqlite'));
  db.exec(
    "UPDATE commits SET primaryCopy='incomplete' WHERE seq=(SELECT max(seq) FROM commits)",
  );
  db.close();
  const restarted = start(4);
  const recoveredSolo = await wait(
    4,
    (x) => x.paused && x.tick === paused.tick,
  );
  assert.equal(recoveredSolo.recoveredFrom, 'mirror');
  await stop(4, restarted);
  const broken = new DatabaseSync(join(root, '4', 'world.sqlite'));
  broken.exec(
    "UPDATE commits SET primaryCopy='bad',mirror='bad' WHERE seq=(SELECT max(seq) FROM commits)",
  );
  broken.close();
  const repaired = start(4);
  const receipt = await wait(4, (x) => x.paused && x.tick === paused.tick);
  assert.equal(receipt.session, paused.session);
  assert.equal(receipt.recoveredFrom, 'vault');
  console.log('PASS double damage recovered at exact head');
  await control(4, 'save');
  assert.deepEqual(minds(read(4)), minds(after));
  await control(4, 'resume');
  await wait(4, (x) => x.tick > paused.tick);
  await stop(4, repaired);
  console.log(
    'PASS headless',
    before.tick,
    paused.tick,
    'duplicate, mirror, pause and restart',
    paused,
  );
  let c = process.argv.includes('--ecology')
    ? start(0, '--model', 'ecology', ...worldArgs)
    : start(0, ...worldArgs);
  await wait(0, () => true);
  let a = start(1),
    w = start(3);
  await wait(0, (x) => x.leader === 'A' && x.tick >= 18);
  if (process.argv.includes('--ecology')) {
    for (const tick of [60, 120])
      await wait(0, (x) => x.leader === 'A' && x.tick >= tick);
  }
  let b = start(2);
  await wait(2, (x) => x.tick > 0);
  await control(1, 'pause');
  const checkpoint = await control(1, 'save');
  const old = read(1);
  const begin = performance.now();
  await control(1, 'migrate', 'B');
  const takeover = await wait(2, (x) => x.leader === 'B');
  assert.equal(takeover.tick, checkpoint.tick);
  await control(2, 'save');
  assert.deepEqual(minds(read(2)), minds(old));
  sameWorld(old, 'replica A');
  sameWorld(read(2), 'replica B after authority transfer');
  // Same resource identities and anchors on both replicas.
  assert.deepEqual(
    read(2).regions.map((r) => r.patches.map((p) => [p.kind, p.up])),
    old.regions.map((r) => r.patches.map((p) => [p.kind, p.up])),
  );
  if (worldName) console.log('PASS world rules agree across replicas', worldName, worldRadius ?? 32);
  if (process.argv.includes('--ecology')) {
    assert.ok(old.life?.trips.Nova);
    assert.ok(old.life.births > 0);
    assert.deepEqual(read(2).life, old.life);
    console.log('PASS ecology handoff', old.regions[0].tick);
  }
  assert.ok(
    read(2).regions.every((r, i) => r.epoch === old.regions[i].epoch + 1),
  );
  await assert.rejects(control(1, 'resume'));
  console.log('PASS planned ms', performance.now() - begin, takeover);
  await control(2, 'resume');
  await wait(0, (x) => x.tick > checkpoint.tick + 3);
  const t = performance.now();
  await control(2, 'migrate', 'A');
  await wait(0, (x) => x.leader === 'A');
  const hand = await state(0);
  await wait(0, (x) => x.tick > hand.regions[0].tick);
  console.log('PASS live return to first new commit ms', performance.now() - t);
  await stop(2, b);
  await control(1, 'manual', 'B');
  const manual = read(1);
  await stop(1, a);
  const dest = join(root, 'copied.json');
  copyFileSync(join(root, '1', 'transfer.json'), dest);
  b = start(2, '--import', dest);
  await wait(0, (x) => x.leader === 'B' && x.tick > manual.regions[0].tick);
  console.log('PASS manual', manual.regions[0].tick);
  sameWorld(manual, 'manual transfer');
  a = start(1);
  await wait(1, (x) => x.leader === 'B');
  const point = await state(0),
    startFail = performance.now();
  await stop(2, b, true);
  const recovered = await wait(
    0,
    (x) => x.leader === 'A' && x.tick > point.regions[0].tick,
  );
  console.log(
    'PASS crash recovery ms',
    performance.now() - startFail,
    'tick',
    point.regions[0].tick,
    recovered.tick,
  );
  await stop(3, w, true);
  const fenced = await wait(0, (x) => !x.quorum && !x.leader);
  await delay(550);
  assert.equal((await control(0)).hash, fenced.hash);
  w = start(3);
  await wait(0, (x) => x.tick > fenced.tick);
  console.log('PASS quorum loss');
  await stop(0, c, true);
  await wait(1, (x) => !!x.error);
  const isolated = await control(1);
  await delay(550);
  assert.equal((await control(1)).tick, isolated.tick);
  c = start(0);
  await wait(0, (x) => x.leader === 'A' && x.tick > isolated.tick);
  console.log('PASS coordinator recovery');
  const pending = await control(1, 'manual', 'B');
  assert.equal(pending.pending.manual, true);
  await stop(0, c, true);
  c = start(0);
  const resumed = await wait(0, (x) => x.quorum && x.pending?.manual);
  assert.equal(pending.hash, resumed.hash);
  await wait(1, (x) => x.term === resumed.term && x.quorum);
  await control(1, 'cancel');
  await wait(0, (x) => x.leader === 'A' && x.tick > resumed.tick);
  console.log('PASS interrupted handoff rollback');
  b = start(2);
  await wait(2, (x) => x.leader === 'A');
  partition = true;
  for (const client of paths) client.destroy();
  const cut = await wait(1, (x) => !!x.error);
  await wait(0, (x) => x.leader === 'B' && x.tick > cut.tick + 2);
  assert.equal((await control(1)).tick, cut.tick);
  partition = false;
  await wait(1, (x) => x.leader === 'B' && x.tick > cut.tick);
  await assert.rejects(control(1, 'pause'));
  console.log('PASS live TCP partition and stale writer refusal');
} catch (e) {
  for (const p of children) console.error(p.log?.slice(-500));
  throw e;
} finally {
  proxy.close();
  for (const client of paths) client.destroy();
  for (const p of children) p.kill();
}
