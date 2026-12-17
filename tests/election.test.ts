import { it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { id } from '../src/peer/wire';
import { WorldRegionManager, RegionSnapshotManager } from '../src/planet/state';
import { post } from '../src/planet/service';
it('exchanges invitations without a voting ledger', async () => {
  const child = spawn(process.execPath, ['scripts/relay.mjs'], {
    env: { ...process.env, PORT: '0', VOTER_KEYS: '' },
  });
  try {
    const [line] = await once(child.stdout, 'data');
    const base = 'http://127.0.0.1:' + String(line).trim().split(' ').at(-1);
    const session = id();
    const text = (type: string) =>
      JSON.stringify({ type, version: 1, session, sdp: 'v=0\r\nm=application' });
    const signal = (op: string, room?: string, value?: string) =>
      post(base, 'signal', { op, room, text: value });
    const { room } = await signal('offer', undefined, text('offer'));
    expect((await signal('read', room)).text).toBe(text('offer'));
    await signal('answer', room, text('answer'));
    expect((await signal('poll', room)).text).toBe(text('answer'));
    await expect(post(base, 'vote', { op: 'beat' })).rejects.toThrow();
  } finally {
    child.kill();
  }
});

it('fences stale elections and commits, survives restart and refuses invalid signaling', async () => {
  if (!process.getBuiltinModule('node:sqlite')) {
    const child = spawn(process.execPath, ['scripts/relay.mjs'], {
      env: { ...process.env, PORT: '0', VOTER_KEYS: [id(), id(), id()].join(',') },
    });
    let error = '';
    child.stderr.on('data', (data) => (error += data));
    const [code] = await once(child, 'exit');
    expect(code).toBe(1);
    expect(error).toContain('unset VOTER_KEYS');
    return;
  }
  const folder = await mkdtemp(join(tmpdir(), 'origins-test-'));
  const boots = [id(), id(), id()],
    keys = [id(), id(), id()];
  async function launch() {
    const child = spawn(process.execPath, ['scripts/relay.mjs'], {
      env: {
        ...process.env,
        PORT: '0',
        VOTER_KEYS: keys.join(','),
        LEDGER: join(folder, 'test.db'),
      },
    });
    const [line] = await once(child.stdout, 'data');
    const base = 'http://127.0.0.1:' + String(line).trim().split(' ').at(-1);
    return {
      base,
      stop: async () => {
        const exit = once(child, 'exit');
        child.kill();
        await exit;
      },
    };
  }
  let service = await launch();
  try {
    const beat = (seat: number, term = 0, vote = -1, op = 'beat', extra = {}) =>
      post(service.base, 'vote', {
        boot: boots[seat],
        key: keys[seat],
        op,
        term,
        vote,
        ...extra,
      });
    expect((await beat(0)).leader).toBeNull();
    await beat(0, 1, 0);
    expect((await beat(1, 1, 1)).leader).toBeNull();
    expect((await beat(2, 1, 0)).leader).toBe(0);
    await expect(beat(0, 1, 0, 'beat', { boot: id() })).rejects.toThrow();
    const world = new WorldRegionManager(id(), id(), {
      save: async () => {},
      load: async () => {
        throw Error();
      },
    });
    const p = world.state;
    p.revision++;
    const seal = new RegionSnapshotManager();
    const snapshot = await seal.seal(p);
    await beat(0, 1, 0, 'commit', { snapshot });
    await service.stop();
    service = await launch();
    expect((await beat(0, 1, 0)).snapshot).toEqual(snapshot);
    await beat(0, 1, 0, 'leave');
    await beat(1, 2, 1);
    const elected = await beat(2, 2, 1);
    expect(elected.leader).toBe(1);
    expect(elected.snapshot).toBeUndefined();
    await beat(0, 1, 0);
    p.revision++;
    const next = await seal.seal(p);
    await expect(beat(0, 1, 0, 'commit', { snapshot: next })).rejects.toThrow();
    await expect(beat(0, 2, 1, 'commit', { snapshot: next })).rejects.toThrow();
    await beat(1, 2, 1, 'commit', { snapshot: next });
    await beat(0, 2, 1, 'leave');
    expect((await beat(2, 2, 1, 'leave')).leader).toBeNull();
    await expect(beat(1, 2, 1, 'commit', { snapshot: next })).rejects.toThrow();
    await expect(
      post(service.base, 'signal', { op: 'offer', text: 'garbage' }),
    ).rejects.toThrow();
    await expect(
      post(service.base, 'signal', { op: 'read', room: 'expired' }),
    ).rejects.toThrow();
  } finally {
    await service.stop();
    await rm(folder, { recursive: true, force: true });
  }
}, 15000);
