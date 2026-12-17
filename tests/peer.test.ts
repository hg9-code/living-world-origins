import { Session } from '../src/peer/session';
import { it, expect, vi } from 'vitest';
import { Wire, Transfer, id, digest } from '../src/peer/wire';
import { signal, PeerNetwork } from '../src/peer/network';
import { compatible, experiences } from '../src/peer/jobs';
import { pinned } from '../src/workers/protocol';
import { TrainingSession } from '../src/workers/runtime';
import { stride } from '../src/workers/codec';
import { readFileSync } from 'node:fs';

function peers() {
  const session = id(),
    a = new Wire(session, id()),
    b = new Wire(session, id());
  const hello = a.encode('HELLO', 'host');
  b.read(hello);
  return { a, b, hello };
}
it('pins sender and session and rejects replay and unknown payloads', () => {
  const { a, b, hello } = peers();
  expect(b.remote).toBe(a.self);
  expect(() => b.read(hello)).toThrow();
  const p = JSON.parse(
    a.encode('REQUEST', { job: id(), base: pinned, episodes: 32 }),
  );
  for (const patch of [
    { sender: id() },
    { session: id() },
    { seq: 9 },
    { protocol: 2 },
    { schema: 2 },
    { length: 4 },
    { kind: 'script' },
    { extra: 1 },
  ]) {
    expect(() => b.read(JSON.stringify({ ...p, ...patch }))).toThrow();
  }
  expect(b.read(JSON.stringify(p)).kind).toBe('REQUEST');
});
it('enforces bounded amounts and rate', () => {
  const { a, b } = peers();
  expect(() => b.read('x'.repeat(12001))).toThrow();
  expect(() =>
    a.encode('REQUEST', { job: id(), base: pinned, episodes: 1000 }),
  ).toThrow();
  expect(() => {
    for (let i = 0; i < 97; i++) b.read(a.encode('HEARTBEAT', i), 123456);
  }).toThrow();
});
it('requires a valid data-only signaling description', () => {
  const s = {
    session: id(),
    version: 1,
    type: 'offer',
    sdp: 'v=0\r\nm=application 9',
  };
  expect(signal(JSON.stringify(s), 'offer').session).toBe(s.session);
  for (const patch of [
    { type: 'answer' },
    { session: '' },
    { sdp: 'v=0 m=application m=video' },
    { token: 12 },
  ])
    expect(() => signal(JSON.stringify({ ...s, ...patch }), 'offer')).toThrow();
});
it('restarts an interrupted transfer and rejects stale, corrupted and reordered chunks', async () => {
  const job = id(),
    header = {
      kind: 'CHECKPOINT' as const,
      payload: { job, bytes: 4, hash: await digest('abcd') },
    };
  const t = new Transfer(header, 0);
  await expect(
    t.add({ job, offset: 0, data: 'ab' }, 1),
  ).resolves.toBeUndefined();
  await expect(t.add({ job, offset: 0, data: 'ab' }, 2)).rejects.toThrow();
  await expect(t.add({ job, offset: 2, data: 'cd' }, 15001)).rejects.toThrow();
  await expect(
    new Transfer(header).add({ job, offset: 0, data: 'bad!' }),
  ).rejects.toThrow();
  expect(await new Transfer(header).add({ job, offset: 0, data: 'abcd' })).toBe(
    'abcd',
  );
});
it('binds candidate to exact base, job length, hash and training steps', async () => {
  const t = new TrainingSession();
  await t.restore(readFileSync('public/models/q1.json', 'utf8'));
  t.control('resume');
  for (let i = 0; i < 32; i++) t.train({ episodes: 1, ms: 1 });
  const text = await t.save(),
    hash = JSON.parse(text).sha256,
    steps = t.progress().steps - 178535;
  await compatible(text, 32, steps, hash);
  await expect(compatible(text, 256, steps, hash)).rejects.toThrow();
  await expect(compatible(text, 32, steps, pinned)).rejects.toThrow();
  await expect(compatible(text, 32, steps + 1, hash)).rejects.toThrow();
});
it('rejects private memory, hidden padding and incompatible experience rows', () => {
  const rows = Array(stride).fill(0);
  rows[0] = 2;
  rows[1] = 1;
  rows[87] = 5;
  const b = {
    version: 1,
    episode: 1,
    observation: 1,
    action: 1,
    policy: pinned,
    seed: 460000000,
    count: 1,
    rows,
  };
  expect(experiences(JSON.stringify(b))).toBe(1);
  for (const patch of [
    { memory: [] },
    { version: 2 },
    { policy: 'x' },
    { count: 2 },
  ])
    expect(() => experiences(JSON.stringify({ ...b, ...patch }))).toThrow();
  rows[44] = 1;
  expect(() => experiences(JSON.stringify(b))).toThrow();
});

it('waits for the host greeting and closes a silent channel on deadline', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  class FakeRTC {
    ondatachannel?: (e: { channel: unknown }) => void;
    close = vi.fn();
  }
  vi.stubGlobal('RTCPeerConnection', FakeRTC);
  const closed = vi.fn(),
    session = id();
  try {
    const n = new PeerNetwork(false, session, async () => {}, closed);
    const c = {
      label: 'origins-v1',
      ordered: true,
      bufferedAmount: 0,
      readyState: 'open',
      close: vi.fn(),
      send: vi.fn(),
      onopen: () => {},
      onmessage: (_e: { data: string }) => {},
    };
    (n.pc as unknown as FakeRTC).ondatachannel!({ channel: c });
    c.onopen();
    vi.advanceTimersByTime(2500);
    expect(c.send).not.toHaveBeenCalled();
    c.onmessage({ data: new Wire(session, id()).encode('HELLO', 'host') });
    expect(JSON.parse(c.send.mock.calls[0][0]).kind).toBe('HELLO');
    vi.advanceTimersByTime(16000);
    expect(closed).toHaveBeenCalledWith('Peer timeout');
    expect(c.close).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('requires consent, cancels and retries with a fresh ID after timeout', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  try {
    const log = vi.fn(),
      send = vi.fn();
    const s = new Session('', log);
    s.net = { host: true, state: 'open', send } as unknown as PeerNetwork;
    expect(() => s.start(32)).toThrow();
    s.caps = {
      train: true,
      share: false,
      slots: 1,
      algorithm: 'tabular-q-v1',
      base: pinned,
    };
    s.start(32);
    const job = s.job!;
    expect(send).toHaveBeenCalledWith('REQUEST', {
      job: job.id,
      episodes: 32,
      base: pinned,
    });
    expect(() => s.start(32)).toThrow();
    job.start -= 61000;
    s.tick();
    expect(send).toHaveBeenCalledWith('CANCEL', job.id);
    expect(s.job).toBeUndefined();
    s.start(s.lastEpisodes);
    expect(s.job?.id).not.toBe(job.id);
    s.cancel();
    expect(s.job).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('only advertises training consent from a connected helper', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  try {
    const s = new Session('', vi.fn());
    const send = vi.fn();
    const net = { host: false, state: 'open', send, wire: { remote: id() } };
    s.net = net as unknown as PeerNetwork;
    s.setTraining(true);
    expect(s.train).toBe(false);
    s.caps = {
      train: false,
      share: false,
      slots: 1,
      algorithm: 'tabular-q-v1',
      base: pinned,
    };
    net.host = true;
    s.setTraining(true);
    expect(send).not.toHaveBeenCalled();
    net.host = false;
    s.setTraining(true);
    expect(send).toHaveBeenCalledWith(
      'CAPABILITIES',
      expect.objectContaining({ train: true }),
    );
    s.setTraining(false);
    expect(send).toHaveBeenLastCalledWith(
      'CAPABILITIES',
      expect.objectContaining({ train: false }),
    );
    net.state = 'closed';
    s.setTraining(true);
    expect(s.train).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('distinguishes malformed invitations, a local offer and an obsolete answer', async () => {
  const session = id();
  const offer = {
    session,
    type: 'offer',
    version: 1,
    sdp: 'v=0\r\nm=application 9',
  };
  expect(() => signal('{', 'answer')).toThrow(/entire answer/);
  expect(() => signal(JSON.stringify(offer), 'answer')).toThrow(
    /Expected an answer/,
  );
  const accept = PeerNetwork.prototype.accept.bind({
    host: true,
    wire: { session },
  } as PeerNetwork);
  await expect(
    accept(JSON.stringify({ ...offer, type: 'answer', session: id() })),
  ).rejects.toThrow(/Wrong session/);
  await expect(
    accept(JSON.stringify({ ...offer, type: 'answer' })),
  ).rejects.toThrow(/Missing ICE/);
});

it('allows ten minutes from ICE readiness and grants time to connect after a late paste', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  class FakeRTC {
    iceGatheringState = 'complete';
    localDescription = {
      type: 'offer',
      sdp: 'v=0\r\nm=application 9\r\na=candidate:1',
    };
    createDataChannel = () => ({
      label: 'origins-v1',
      ordered: true,
      close: vi.fn(),
    });
    createOffer = vi.fn();
    setLocalDescription = vi.fn();
    setRemoteDescription = vi.fn();
    close = vi.fn();
  }
  vi.stubGlobal('RTCPeerConnection', FakeRTC);
  try {
    const ended = vi.fn();
    const a = new PeerNetwork(true, id(), async () => {}, ended);
    const idle = new PeerNetwork(true, id(), async () => {}, ended);
    vi.advanceTimersByTime(5000);
    const offer = JSON.parse(await a.describe());
    await idle.describe();
    expect(a.remainingSeconds).toBe(600);
    vi.advanceTimersByTime(599000);
    expect(a.remainingSeconds).toBe(1);
    expect(ended).not.toHaveBeenCalled();
    await a.accept(JSON.stringify({ ...offer, type: 'answer' }));
    vi.advanceTimersByTime(1500);
    expect(idle.state).toBe('closed');
    expect(ended).toHaveBeenCalledWith(
      expect.stringContaining('Pairing expired'),
    );
    expect(a.state).toBe('signaling');
    a.close();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
