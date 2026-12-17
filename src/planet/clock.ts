import { faces } from './geometry';
import { WorkerResultVerificationManager } from './verification';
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
  verification = new WorkerResultVerificationManager();
  workerMs = 0;
  get index() {
    return faces.indexOf(this.world.face);
  }
  get f() {
    return this.selected;
  }
  get selected() {
    return this.world.state.regions[this.index];
  }
  lost(link: RegionLink) {
    if (
      link.slot === 'worker' &&
      this.links.get('worker') === link &&
      (this.selected.owner !== this.world.coordinator ||
        this.health === 'TRANSFERRING')
    ) {
      this.world.invalidate();
      this.health = 'UNAVAILABLE';
      this.log('Authority lost • recover from committed state');
    }
  }
  async publish(full = false, recovery = false) {
    await Promise.all(
      [...this.links.values()].map((l) =>
        l.publish(this.selected, full, recovery),
      ),
    );
  }
  async exclusive(task: () => Promise<void>) {
    check(!this.busy);
    this.busy = true;
    try {
      await task();
    } catch (e) {
      this.health =
        this.selected.owner === this.world.coordinator
          ? 'PAUSED'
          : 'UNAVAILABLE';
      throw e;
    } finally {
      this.busy = false;
      this.pending = [];
    }
  }
  async assign(away: boolean) {
    const b = this.remote,
      r = this.selected;
    check(
      this.health === 'PAUSED' &&
        b?.ready &&
        away === (r.owner === this.world.coordinator) &&
        performance.now() - this.lastChange > 1500,
    );
    if (away)
      check(
        this.verification.mode !== 'TRUSTED_LOCAL' &&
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
      if (away) await b.activate(this.selected);
      else await b.release(this.selected);
      this.lastChange = performance.now();
      this.handoffMs = this.lastChange - start;
      this.health = 'PAUSED';
      await this.publish(true);
    });
  }
  async recover() {
    check(
      this.health === 'UNAVAILABLE' &&
        this.selected.owner !== this.world.coordinator,
    );
    await this.exclusive(async () => {
      this.health = 'RECOVERING';
      const start = performance.now();
      this.remote?.net.close('Fencing previous owner');
      await this.world.recover();
      this.health = 'PAUSED';
      await this.publish(true, true);
      this.recoveryMs = performance.now() - start;
      this.log(
        'Recovered ' + this.world.face + ' from tick ' + this.world.tick,
      );
    });
  }
  async step() {
    check(this.health === 'ACTIVE' || this.health === 'PAUSED');
    await this.exclusive(async () => {
      const start = performance.now(),
        b = this.remote,
        old = this.selected,
        remote = old.owner !== this.world.coordinator;
      let changed = false;
      try {
        await this.world.transact(async (p) => {
          const items = p.regions.map((r) => ({
            r,
            border: borders(p.regions, r),
          }));
          const [next, result] = await Promise.all([
            this.worker.run(
              remote ? items.filter((_, i) => i !== this.index) : items,
            ),
            remote
              ? b?.request(
                  'REGION_BORDER_UPDATE',
                  { ...old, tick: old.tick + 1 },
                  items[this.index].border,
                  'REGION_EVENT',
                )
              : undefined,
          ]);
          if (remote) {
            check(b?.ready && b.peer === old.owner && exact(result, 'next ms'));
            const proposal = result.next as Region;

            check(
              typeof result.ms === 'number' &&
                Number.isFinite(result.ms) &&
                result.ms >= 0,
            );
            this.workerMs = result.ms;
            next.splice(
              this.index,
              0,
              await this.verification.verify(
                old,
                proposal,
                b.peer,
                async () => (await this.worker.run([items[this.index]]))[0],
              ),
            );
          }
          p.regions = next;
          this.pending = migrate(p);
          changed = this.pending.some(
            (m) => m.from === old.id || m.to === old.id,
          );
          if (changed && remote)
            check(
              (await b!.request(
                'ENTITY_TRANSFER_REQUEST',
                next[this.index],
                next[this.index],
                'ENTITY_TRANSFER_PREPARE',
              )) === true,
            );
        });
      } catch (e) {
        if (remote && b?.ready) await b.abort(old);
        throw e;
      }
      if (remote) await b!.commit(this.selected, changed);
      await this.publish();
      this.lastDuration = performance.now() - start;
      if (this.pending.length) this.transferMs = this.lastDuration;
    });
  }
}
