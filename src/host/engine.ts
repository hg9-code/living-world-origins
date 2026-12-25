import type { SurvivalExperiment } from '../survival/experiment';
import { initialize, report, turnover } from '../biosphere/population';
import { journey, cell, point, locate } from '../biosphere/terrain';
import { geography } from '../biosphere/geography';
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
import { initial, borders, simulate, publicView, ledgers } from '../planet/simulation';
import { fenceSurvival, settle } from '../survival/record';
import { emptyMemory } from '../survival/forage';
import { wildlifeTurnover } from '../biosphere/wildlife';
import { worldOf } from '../biosphere/authority';
import { perceiveFood } from '../survival/step';
import { drinkNear } from '../survival/water';
import { faunaDiet1 } from '../survival/rules';
import { wildlifeConfig } from '../biosphere/wildlife';
import { region as faceOf } from '../planet/geometry';
import {
  applyCommand,
  commandRegions,
  heldIds,
  resolvePlans,
  stepTransport,
  type PlanOutcome,
  type Command,
  type CommandResult,
} from '../transport/vessels';
import { fenceVessels } from '../transport/check';
import { InlinePlanner, type PlanExecutor } from '../transport/planner';
import {
  migrate,
  RegionAuthorityManager,
  upgradeMinds,
  check,
  expectedContinents,
  addWildlife,
  addTransport,
  addSurvival,
  addReserves,
  planetModel,
  RegionSnapshotManager,
  type Planet,
  type Snapshot,
} from '../planet/state';

const snapshots = new RegionSnapshotManager();
function exploreTarget(seed: number, model: WorldModel) {
  const g = geography(seed, model.geography);
  const site = g.siteCell('E');
  if (site === cell(0, 0, 'E')) return cell(6, 0);
  // Breadth-first over open land from the site; the first cell at least six
  // cells away (deterministic: fixed neighbour order).
  const open = (n: number) => ['grass', 'forest'].includes(g.kind(n, 0));
  const seen = new Set([site]);
  let layer = [site];
  for (let d = 0; layer.length; d++) {
    if (d >= 6) return layer[0];
    const next: number[] = [];
    for (const n of layer)
      for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const m = locate(point(n, x, y));
        if (!seen.has(m) && open(m)) {
          seen.add(m);
          next.push(m);
        }
      }
    if (!next.length) return layer[0];
    layer = next;
  }
  return site;
}
export async function engine(checkpoint: string, options: { planner?: PlanExecutor; experiment?: SurvivalExperiment } = {}) {
  const model = await decode(checkpoint);
  check(model.id === pinned);
  // vessels-2 voyage planning runs in this executor, never inside a tick:
  // `advance` only reads finished results (resolvePlans) and hands new
  // requests over. Default: time-sliced on this thread; the Dedicated Host
  // passes its worker-thread pool.
  const planner: PlanExecutor = options.planner ?? new InlinePlanner();
  /** Outcomes of planning requests resolved by the last ticks (bounded). */
  const outcomes: PlanOutcome[] = [];
  const handOver = (p: Planet) => {
    for (const q of p.transport?.plans ?? []) planner.submit(q);
  };
  return {
    planner,
    outcomes,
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
        regions: faces.map((f) => initial(w, f, owner, world.model ?? models.legacy)),
      };
      const continents = expectedContinents(p);
      if (continents) p.continents = continents;
      if (world.model?.fauna) addWildlife(p);
      if (world.model?.transport) addTransport(p);
      upgradeMinds(p);
      if (world.model?.survival) addSurvival(p, world.model.forage);
      // reserve-1 (natural11): every entity's finite reserve, granted once here.
      if (world.model?.reserve) addReserves(p);
      if (ecology) {
        p.life = initialize(p.regions);
        for (const r of p.regions)
          if (r.id === 'S' || r.id === 'W') r.patches[0].stock = 1;
        // Nova's first exploration: six cells east of the E site (the
        // original target on face-centre sites; continents-2 picks the
        // nearest open land cell to that point instead of possible sea).
        p.life.trips.Nova = journey(exploreTarget(seed, world.model ?? models.legacy));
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
      // Passengers and guided walkers are moved by the transport rules (M2).
      const held = p.transport ? heldIds(p) : undefined;
      p.regions = p.regions.map((r) =>
        simulate(
          r,
          model.model.table,
          borders(p.regions, r),
          seasonAt(r.tick + 1, r.seed, r.id),
          p.life,
          planetModel(p),
          p.fauna,
          held,
          options.experiment,
        ),
      );
      p.revision++;
      if (p.life || p.fauna)
        p.regions.forEach((r, i) =>
          RegionAuthorityManager.fence(prior[i], r, r.owner),
        );
      if (p.survival) {
        // survival-1 (S2): bounded food, biomass, carry and need changes per
        // region, then item ids, unit totals and counters at planet level.
        const { seed, radius } = p.regions[0];
        const w = worldOf(radius, seed, planetModel(p));
        p.regions.forEach((r, i) => fenceSurvival(prior[i], r, w));
        settle(p.regions, p.regions.map((r) => ledgers.get(r)), p.transport!, p.survival);
      }
      if (p.life) turnover(p);
      if (p.survival)
        for (const r of p.regions)
          for (const a of r.actors) {
            // Ecology births (deer) join with an empty carry and memory.
            a.carry ??= [];
            a.forage ??= emptyMemory(planetModel(p).forage === 'forage-2');
          }
      if (p.fauna) wildlifeTurnover(p.regions, p.fauna);
      if (p.transport) {
        const before = structuredClone({ regions: prior });
        const { seed, radius } = p.regions[0];
        const w = worldOf(radius, seed, planetModel(p));
        // Finished routes become orders (or are rejected as stale) before
        // the vessels move; nothing is searched here.
        const resolved = resolvePlans(p, w, (id) => planner.result(id));
        for (const o of resolved) planner.forget(o.id);
        outcomes.push(...resolved);
        if (outcomes.length > 256) outcomes.splice(0, outcomes.length - 256);
        stepTransport(p, w);
        // No teleport: every hull moved within its speed and current limits.
        fenceVessels(before, p, (a, b) => w.distance(a, b));
      }
      const events = migrate(p);
      if (p.life) p.life.migrations += events.length;
      const sealed = await snapshots.seal(p);
      handOver(p);
      return sealed;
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
        ...(p.survival ? { survival: { stats: p.survival.stats, log: p.survival.log } } : {}),
        seasons: p.regions.map((r) => seasonAt(r.tick, r.seed, r.id).season),
      };
    },
    /**
     * One authoritative transport transaction (vessels-1 / vessels-2 worlds, M2 / M2R):
     * launch, provision, walk, board, disembark, load, unload, voyage or
     * stop. Authority fencing: `peer` must own every region the command
     * touches, at the epochs the issuer saw (`epochs`, by face). A rejected
     * command changes nothing but the rejection counter and log.
     */
    async command(
      s: Snapshot,
      peer: string,
      cmd: Command,
      epochs?: Partial<Record<string, number>>,
    ): Promise<{ snapshot: Snapshot; result: CommandResult }> {
      const p = await snapshots.restore(s);
      check(!!p.transport);
      const touched = commandRegions(p, cmd);
      for (const f of touched) {
        const r = p.regions.find((x) => x.id === f)!;
        if (r.owner !== peer) return { snapshot: s, result: { ok: false, reason: 'not the owner of region ' + f } };
        if (epochs && epochs[f] !== undefined && epochs[f] !== r.epoch)
          return { snapshot: s, result: { ok: false, reason: 'stale authority epoch for region ' + f } };
      }
      const { seed, radius } = p.regions[0];
      const result = applyCommand(p, worldOf(radius, seed, planetModel(p)), cmd);
      void faceOf;
      p.revision++;
      const snapshot = await snapshots.seal(p);
      handOver(p);
      return { snapshot, result };
    },
    restore: (s: Snapshot) => snapshots.restore(s),
    /**
     * Fill this process's query caches for the next tick of a checkpoint
     * without stepping it (S2R cold start): restore and validate, then the
     * same read-only sense queries the next tick makes (edible flora and
     * drinking places in sight, water within hearing, animal drinking
     * places). No state, planner request or outcome is touched, and the
     * caches never change results (exactness tests, pinned digests), so a
     * warmed and a cold process seal identical ticks. The Dedicated Host
     * calls it before its first tick and before a standby proposes one.
     */
    async warm(s: Snapshot) {
      const t = performance.now();
      const p = await snapshots.restore(s);
      const model = planetModel(p);
      if (p.version === 2 && model.survival)
        for (const r of p.regions) {
          const w = worldOf(r.radius, r.seed, model);
          for (const a of r.actors) if (a.vitals.health > 0) perceiveFood(w, r, a);
          // Animals look for water only when thirsty (tryDrink, stepWild,
          // dietLanding: birds within 30 m).
          for (const x of r.wildlife ?? []) {
            if ((x.thirst ?? 0) < faunaDiet1.need) continue;
            const bird = x.species === 'finch' || x.species === 'chough' || x.species === 'gull';
            const range = wildlifeConfig.perception[x.species];
            drinkNear(w, x.up, faunaDiet1.reach, x.species === 'gull');
            drinkNear(w, x.up, bird ? Math.min(30, range) : range, x.species === 'gull');
          }
        }
      return performance.now() - t;
    },
  };
}
