import { exact } from '../peer/wire';
import type { RegionLink } from './link';
import type { RegionWorker } from './lane';
import { borders, type Region } from './simulation';
import {
  check,
  RegionAuthorityManager,
  migrate,
  WorldRegionManager,
  type Health,
  type Migration,
  validateRegion,
} from './state';

export class WorldClock {
  health: Health = 'PAUSED';
  busy = false;
  links = new Map<string, RegionLink>();
  pending: Migration[] = [];
  lastDuration = 0;
  transferMs = 0;
  recoveryMs = 0;
  handoffMs = 0;
  lastChange = -Infinity;
  constructor(
    readonly world: WorldRegionManager,
    private worker: RegionWorker,
    private log: (v: string) => void,
  ) {}
  get remote() {
    return this.links.get('worker');
  }
  get f() {
    return this.world.state.regions[4];
  }
  lost(link: RegionLink) {
    if (
      link.slot === 'worker' &&
      this.links.get('worker') === link &&
      (this.f.owner !== this.world.coordinator ||
        this.health === 'TRANSFERRING')
    ) {
      this.world.invalidate();
      this.health = 'UNAVAILABLE';
      this.log('Authority lost • recover from committed state');
    }
  }
  async publish(full = false, recovery = false) {
    await Promise.all(
      [...this.links.values()].map((l) => l.publish(this.f, full, recovery)),
    );
  }
  async exclusive(task: () => Promise<void>) {
    check(!this.busy);
    this.busy = true;
    try {
      await task();
    } catch (e) {
      this.health =
        this.f.owner === this.world.coordinator ? 'PAUSED' : 'UNAVAILABLE';
      throw e;
    } finally {
      this.busy = false;
      this.pending = [];
    }
  }
  async assign(away: boolean) {
    const b = this.remote,
      r = this.f;
    check(
      this.health === 'PAUSED' &&
        b?.ready &&
        away === (r.owner === this.world.coordinator) &&
        performance.now() - this.lastChange > 1500,
    );
    if (away)
      check(
        RegionAuthorityManager.eligible(
          {
            consent: b.consent,
            slots: 1,
            budget: 12000,
            ms: b.cost,
            rtt: Math.max(b.net.rtt, b.delay),
            lag: r.tick - b.ack,
          },
          r.actors.length,
        ) &&
          b.ackEpoch === r.epoch &&
          b.ack === r.tick,
      );
    await this.exclusive(async () => {
      const start = performance.now();
      this.health = 'TRANSFERRING';
      try {
        await this.world.assign(
          away ? b.peer : this.world.coordinator,
          async (candidate) => {
            if (away)
              check(
                (await b.request(
                  'AUTHORITY_TRANSFER_REQUEST',
                  candidate,
                  candidate,
                )) === true,
              );
          },
        );
      } catch (e) {
        if (away && b.ready) await b.abort(r);
        throw e;
      }
      if (away) await b.activate(this.f);
      else await b.release(this.f);
      this.lastChange = performance.now();
      this.handoffMs = this.lastChange - start;
      this.health = 'PAUSED';
      await this.publish(true);
    });
  }
  async recover() {
    check(
      this.health === 'UNAVAILABLE' && this.f.owner !== this.world.coordinator,
    );
    await this.exclusive(async () => {
      this.health = 'RECOVERING';
      const start = performance.now();
      this.remote?.net.close('Fencing previous owner');
      await this.world.recover();
      this.health = 'PAUSED';
      await this.publish(true, true);
      this.recoveryMs = performance.now() - start;
      this.log('Recovered F from tick ' + this.world.tick);
    });
  }
  async step() {
    check(this.health === 'ACTIVE' || this.health === 'PAUSED');
    await this.exclusive(async () => {
      const start = performance.now(),
        b = this.remote,
        old = this.f,
        remote = old.owner !== this.world.coordinator;
      let changed = false;
      try {
        await this.world.transact(async (p) => {
          const items = p.regions.map((r) => ({
            r,
            border: borders(p.regions, r),
          }));
          const [next, result] = await Promise.all([
            this.worker.run(items),
            remote
              ? b?.request(
                  'REGION_BORDER_UPDATE',
                  { ...old, tick: old.tick + 1 },
                  items[4].border,
                  'REGION_EVENT',
                )
              : undefined,
          ]);
          if (remote) {
            check(b?.ready && b.peer === old.owner && exact(result, 'next ms'));
            const proposal = result.next as Region;
            validateRegion(proposal, true);
            RegionAuthorityManager.fence(old, proposal, b.peer);
            check(
              JSON.stringify(next[4]) === JSON.stringify(proposal) &&
                typeof result.ms === 'number' &&
                Number.isFinite(result.ms) &&
                result.ms >= 0,
            );
            next[4] = proposal;
          }
          p.regions = next;
          this.pending = migrate(p);
          changed = this.pending.some((m) => m.from === 'F' || m.to === 'F');
          if (changed && remote)
            check(
              (await b!.request(
                'ENTITY_TRANSFER_REQUEST',
                next[4],
                next[4],
                'ENTITY_TRANSFER_PREPARE',
              )) === true,
            );
        });
      } catch (e) {
        if (remote && b?.ready) await b.abort(old);
        throw e;
      }
      if (remote) await b!.commit(this.f, changed);
      await this.publish();
      this.lastDuration = performance.now() - start;
      if (this.pending.length) this.transferMs = this.lastDuration;
    });
  }
}
