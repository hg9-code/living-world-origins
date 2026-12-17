import {
  check,
  RegionSnapshotManager,
  type Journal,
  type Snapshot,
  type WorldRegionManager,
} from './state';
import { id } from '../peer/wire';
export function iceConfig(raw: string): RTCConfiguration {
  if (!raw.trim()) return { iceServers: [] };
  const { servers, relay = false } = JSON.parse(raw);
  check(
    typeof relay === 'boolean' && Array.isArray(servers) && servers.length <= 6,
  );
  let turn = false;
  const iceServers = servers.map(({ urls, username, credential }) => {
    check(
      typeof urls === 'string' &&
        /^(stun|turn|turns):[\w.-]+(:\d{1,5})?(\?transport=(udp|tcp))?$/.test(
          urls,
        ),
    );
    if (urls.startsWith('stun:')) return { urls };
    check(
      typeof username === 'string' &&
        username.length &&
        typeof credential === 'string' &&
        credential.length,
    );
    turn = true;
    return { urls, username, credential };
  });
  check(!relay || turn);
  return { iceServers, iceTransportPolicy: relay ? 'relay' : 'all' };
}
export async function post(
  base: string,
  path: 'signal' | 'vote',
  data: unknown,
  keepalive = false,
) {
  const u = new URL('/' + path, base);
  check(
    u.protocol === 'https:' ||
      (u.protocol === 'http:' &&
        ['127.0.0.1', 'localhost'].includes(u.hostname)),
  );
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 4000);
  try {
    const r = await fetch(u, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: controller.signal,
      keepalive,
      redirect: 'error',
      credentials: 'omit',
    });
    check(r.ok);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}
export class CoordinatorElectionManager implements Journal {
  private boot = id();
  private term = 0;
  private installed = 0;
  private candidate: number | null = null;
  private active = false;
  private current?: Snapshot;
  private busy = false;
  private last = 0;
  status = 'Waiting for quorum';
  get ready() {
    return (
      this.active && performance.now() - this.last < 2500 && !document.hidden
    );
  }
  constructor(
    private base: string,
    private key: string,
    private lost: () => void,
  ) {}
  private send(op: string, snapshot?: Snapshot) {
    return post(
      this.base,
      'vote',
      {
        boot: this.boot,
        key: this.key,
        term: this.term,
        vote: this.candidate,
        installed: this.installed,
        op,
        snapshot,
      },
      op === 'leave',
    );
  }
  leave() {
    this.freeze();
    void this.send('leave').catch(() => {});
  }
  private freeze() {
    if (this.active) this.lost();
    this.active = false;
    this.installed = 0;
    this.status = 'Paused · waiting for quorum';
  }
  async poll(world: WorldRegionManager) {
    if (this.busy || document.hidden) return;
    this.busy = true;
    try {
      const r = await this.send('beat');
      if (document.hidden) return;
      if (r.term !== this.term || r.seat !== r.leader || r.count < 2)
        this.freeze();
      this.term = r.term;
      this.candidate = r.candidate;
      this.status =
        'Term ' +
        r.term +
        ' · quorum ' +
        r.count +
        '/3 · leader ' +
        (r.leader ?? 'pending') +
        ' · revision ' +
        r.revision;
      if (r.seat === r.leader && r.count >= 2) {
        this.last = performance.now();
        if (!this.active) {
          this.active = true;
          if (r.snapshot)
            await world.resume(
              await new RegionSnapshotManager().restore(r.snapshot),
            );
          else {
            check(!r.revision);
            await world.transact(() => {});
          }
          this.installed = r.term;
        }
        this.status += ' · elected';
      }
    } catch {
      this.freeze();
      this.status = 'Election unavailable · paused';
    } finally {
      this.busy = false;
    }
  }
  async save(s: Snapshot) {
    check(this.ready);
    const t = this.term;
    try {
      await this.send('commit', s);
    } catch (e) {
      this.freeze();
      throw e;
    }
    check(t === this.term && this.ready);
    this.current = s;
  }
  async load() {
    check(this.current);
    return this.current;
  }
}
