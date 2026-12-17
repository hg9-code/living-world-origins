import { id } from '../peer/fields';
import { decode } from '../workers/models';
import { pinned } from '../workers/protocol';
import { faces, SphericalWorld } from '../planet/geometry';
import { initial, borders, simulate, publicView } from '../planet/simulation';
import {
  migrate,
  upgradeMinds,
  check,
  RegionSnapshotManager,
  type Planet,
  type Snapshot,
} from '../planet/state';

const snapshots = new RegionSnapshotManager();
export async function engine(checkpoint: string) {
  const model = await decode(checkpoint);
  check(model.id === pinned);
  return {
    async create(owner: string, seed = 73) {
      const w = new SphericalWorld(32, seed);
      const p: Planet = {
        session: id(),
        version: 1,
        revision: 1,
        events: [],
        regions: faces.map((f) => initial(w, f, owner)),
      };
      upgradeMinds(p);
      for (const r of p.regions)
        for (const a of r.actors)
          if (a.brain) a.vitals = { ...a.vitals, hunger: 0.85 };
      return snapshots.seal(p);
    },
    async advance(s: Snapshot) {
      const p = await snapshots.restore(s);
      p.regions = p.regions.map((r) =>
        simulate(r, model.model.table, borders(p.regions, r)),
      );
      p.revision++;
      migrate(p);
      return snapshots.seal(p);
    },
    async transfer(s: Snapshot, owner: string) {
      const p = await snapshots.restore(s);
      for (const r of p.regions) {
        r.owner = owner;
        r.epoch++;
      }
      p.revision++;
      return snapshots.seal(p);
    },
    async view(s: Snapshot) {
      const p = await snapshots.restore(s);
      return {
        session: p.session,
        revision: p.revision,
        seed: p.regions[0].seed,
        radius: p.regions[0].radius,
        regions: p.regions.map(publicView),
      };
    },
    restore: (s: Snapshot) => snapshots.restore(s),
  };
}
