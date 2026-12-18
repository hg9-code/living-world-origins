import { initialize, report, turnover } from '../biosphere/population';
import { journey, cell } from '../biosphere/terrain';
import { seasonAt, census } from './ecology';
import { id } from '../peer/fields';
import { decode } from '../workers/models';
import { pinned } from '../workers/protocol';
import { faces, SphericalWorld } from '../planet/geometry';
import {
  models,
  sameModel,
  scales,
  validModel,
  type WorldModel,
} from '../biosphere/authority';
import { migrateWorld, type MigrationPolicy } from '../planet/world-migration';
import { initial, borders, simulate, publicView } from '../planet/simulation';
import {
  migrate,
  RegionAuthorityManager,
  upgradeMinds,
  check,
  planetModel,
  RegionSnapshotManager,
  type Planet,
  type Snapshot,
} from '../planet/state';

const snapshots = new RegionSnapshotManager();
export async function engine(checkpoint: string) {
  const model = await decode(checkpoint);
  check(model.id === pinned);
  return {
    async create(
      owner: string,
      seed = 73,
      ecology = false,
      world: { model?: WorldModel; radius?: number } = {},
    ) {
      const radius = world.radius ?? 32;
      check(Object.values(scales).includes(radius as 32));
      check(!world.model || validModel(world.model));
      // No model: the legacy version 1 world, byte-compatible with old hosts.
      const legacy =
        (!world.model || sameModel(world.model, models.legacy)) && radius === 32;
      const w = new SphericalWorld(radius, seed);
      const p: Planet = {
        session: id(),
        version: legacy ? 1 : 2,
        ...(legacy ? {} : { world: world.model ?? models.legacy }),
        revision: 1,
        events: [],
        regions: faces.map((f) => initial(w, f, owner)),
      };
      upgradeMinds(p);
      if (ecology) {
        p.life = initialize(p.regions);
        for (const r of p.regions)
          if (r.id === 'S' || r.id === 'W') r.patches[0].stock = 1;
        p.life.trips.Nova = journey(cell(6, 0));
        for (const r of p.regions)
          for (const a of r.actors)
            if (a.policy === 'grazer') a.vitals = { ...a.vitals, hunger: 0.7 };
      }
      for (const r of p.regions)
        for (const a of r.actors)
          if (a.brain) a.vitals = { ...a.vitals, hunger: 0.85 };
      return snapshots.seal(p);
    },
    async fork(s: Snapshot, owner: string) {
      const p = await snapshots.restore(s);
      p.session = id();
      p.revision = 1;
      for (const r of p.regions) {
        r.owner = owner;
        r.epoch++;
      }
      return snapshots.seal(p);
    },
    async advance(s: Snapshot) {
      const p = await snapshots.restore(s);
      const prior = p.regions;
      p.regions = p.regions.map((r) =>
        simulate(
          r,
          model.model.table,
          borders(p.regions, r),
          seasonAt(r.tick + 1, r.seed, r.id),
          p.life,
          planetModel(p),
        ),
      );
      p.revision++;
      if (p.life)
        p.regions.forEach((r, i) =>
          RegionAuthorityManager.fence(prior[i], r, r.owner),
        );
      if (p.life) turnover(p);
      const events = migrate(p);
      if (p.life) p.life.migrations += events.length;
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
    /** Explicit, reported migration to another world model (never silent). */
    async migrateWorld(s: Snapshot, model: WorldModel, policy?: MigrationPolicy) {
      const p = await snapshots.restore(s);
      check(validModel(model) && !sameModel(planetModel(p), model));
      const result = migrateWorld(p, model, policy, s.hash);
      return { snapshot: await snapshots.seal(result.planet), report: result.report };
    },
    async view(s: Snapshot) {
      const p = await snapshots.restore(s);
      return {
        session: p.session,
        revision: p.revision,
        seed: p.regions[0].seed,
        radius: p.regions[0].radius,
        version: p.version,
        world: planetModel(p),
        regions: p.regions.map(publicView),
        census: census(p),
        ...(p.life ? { ecology: report(p) } : {}),
        seasons: p.regions.map((r) => seasonAt(r.tick, r.seed, r.id).season),
      };
    },
    restore: (s: Snapshot) => snapshots.restore(s),
  };
}
