import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const cwd = mkdtempSync(join(tmpdir(), 'origins-cli-'));
const env = { ...process.env, HOST_VAULT: join(cwd, 'vault') };
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const options = { cwd, env, shell: process.platform === 'win32' };
const run = (...args) =>
  spawnSync(npm, ['run', '--silent', 'sim:host', '--', ...args], {
    ...options,
    encoding: 'utf8',
    timeout: 10000,
  });

async function world(args, ecology) {
  const host = spawn(npm, ['run', '--silent', 'sim:host', ...args], options);
  const exited = once(host, 'exit');
  let output = '';
  host.stderr.on('data', (chunk) => {
    output += chunk;
  });
  try {
    let status;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (host.exitCode !== null) throw Error(output);
      const result = run('status');
      if (result.status === 0) {
        status = JSON.parse(result.stdout);
        if (status.tick >= 2) break;
      }
      await delay(150);
    }
    assert.ok(status?.tick >= 2, output);
    assert.equal(status.leader, 'solo');
    assert.equal(run('pause').status, 0);
    assert.equal(run('save').status, 0);
    const file = join(
      cwd,
      'runs',
      ecology ? 'ecology' : 'host-8790',
      'transfer.json',
    );
    const world = JSON.parse(JSON.parse(readFileSync(file, 'utf8')).data);
    assert.equal(!!world.life, ecology);
    assert.equal(world.regions.length, 6);
    assert.ok(world.regions.every((region) => region.tick >= 2));
    console.log(
      'PASS',
      ecology ? 'ecology' : 'default',
      'tick',
      world.regions[0].tick,
    );
  } finally {
    const stopped = run('stop');
    if (stopped.status !== 0) host.kill();
    const [code] = await Promise.race([
      exited,
      delay(10000, [], { ref: false }),
    ]);
    assert.equal(code, 0, output);
  }
}

try {
  for (const path of ['scripts/host', 'src', 'public/models', 'package.json'])
    cpSync(path, join(cwd, path), { recursive: true });
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'junction');
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--model ecology/);
  for (const [args, expected] of [
    [['--xyz'], /Unknown option/],
    [['--model'], /argument|value/i],
    [['--model', 'other'], /Use --model ecology/],
    [['--model='], /Use --model ecology/],
    [['status', '--model', 'ecology'], /Use --model ecology/],
    [['migrate'], /requires target/],
    [['--port', '0'], /Port must be/],
    [['unknown'], /Unknown command/],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, expected);
  }
  await world([], false);
  await world(
    ['--', 'start', '--model', 'ecology', '--dir', 'runs/ecology'],
    true,
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
