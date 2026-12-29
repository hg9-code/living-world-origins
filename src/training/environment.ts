import { recoveryFixture, type RecoveryFamily } from './recovery-fixture';
import { sequentialFixture, FixtureError, type SequentialKind } from './sequential-fixture';
import { movementStart, resourceStart, type MovementScenario } from './movement-scenarios';
import { waterScenario, type WaterScenario } from './water-scenarios';
import { models, worldOf } from '../biosphere/authority';
import { engine } from '../host/engine';
import { RegionSnapshotManager, type Snapshot } from '../planet/state';
import { addCarry } from '../survival/inventory';
import type {
  ExperimentInput,
  ExperimentOutcome,
} from '../survival/experiment';
import type { Proposal } from '../survival/forage';
import { feedback } from './survival-q';

const owner = '00000000-0000-4000-8000-0000000000a1';
export type Episode = {
  seed: number;
  ticks: number;
  reserve: boolean;
  focus?: 'food' | 'water' | 'balanced';
  founder?: number;
  world?: 'natural9' | 'natural11';
  waterCase?: WaterScenario;
  reuseInitial?: boolean;
  movement?: MovementScenario;
  sequential?: SequentialKind;
  recovery?: RecoveryFamily;
  diagnostics?: boolean;
  walkwayMetres?: number;
  turnSteps?: number;
};

export type EpisodeCheckpoint = Readonly<{
  version: 1;
  snapshot: Snapshot;
  actor: string;
  ticks: number;
  limit: number;
  terminated: boolean;
  locomotion: boolean;
  openingReserve: ExperimentOutcome['reserve'];
}>;

export async function environment(checkpoint: string) {
  const snapshots = new RegionSnapshotManager();
  // Reuse a sealed, untouched scenario world across matched policy arms.
  const scenarioBases = new Map<string, {
    snapshot: Snapshot;
    sequential: Map<string, ReturnType<typeof sequentialFixture> | FixtureError>;
    recovery: Map<string, ReturnType<typeof recoveryFixture>>;
    water: Map<string, ReturnType<typeof waterScenario>>;
    movement: Map<string, ReturnType<typeof movementStart> | Error>;
  }>();
  const cacheLimit = 4;
  const fixtures = new Map<string, ReturnType<typeof waterScenario>>();
  let snapshot: Snapshot | undefined,
    input: ExperimentInput | undefined,
    outcome: ExperimentOutcome | undefined;
  const movementStarts = new Map<string, ReturnType<typeof movementStart>>();
  let recoveryProof: ReturnType<typeof recoveryFixture> | undefined;
  let proof: ReturnType<typeof sequentialFixture> | undefined;
  let locomotion = false;
  let integrationMs = 0;
  let fixture: ReturnType<typeof waterScenario> | undefined;
  let openingReserve: ExperimentOutcome['reserve'];
  let limit = 0,
    ticks = 0,
    actor = '',
    terminated = false,
    reward = 0;
  let policy: (input: ExperimentInput) => Proposal = (o) => o.baseline;
  const sim = await engine(checkpoint, {
    experiment: {
      get actor() {
        return actor;
      },
      get locomotion() { return locomotion; },
      choose(observation) {
        input = observation;
        return policy(observation);
      },
      integration(ms) { integrationMs = ms; },
      record(result) {
        outcome = result;
      },
    },
  });
  return {
    async reset({
      seed,
      ticks: count,
      reserve,
      focus = 'balanced',
      founder = 0,
      world: rule = 'natural9',
      waterCase,
      reuseInitial = false,
      movement, sequential, recovery,
      diagnostics = false,
      walkwayMetres = 0,
      turnSteps = 1,
    }: Episode) {
      if (!Number.isSafeInteger(count) || count < 1 || count > 20000)
        throw Error('Episode tick limit');
      const cache = sequential !== undefined || reuseInitial || waterCase !== undefined || movement !== undefined;
      const cacheKey = rule + ':' + seed;
      let base = cache ? scenarioBases.get(cacheKey) : undefined;
      if (!base) {
        base = {
          snapshot: await sim.create(owner, seed, false, { model: models[rule], radius: 128 }),
          sequential: new Map(),
          recovery: new Map(),
          water: new Map(),
          movement: new Map(),
        };
      }
      if (cache) {
        scenarioBases.delete(cacheKey);
        scenarioBases.set(cacheKey, base);
        if (scenarioBases.size > cacheLimit) scenarioBases.delete(scenarioBases.keys().next().value!);
      }
      const world = await snapshots.restore(base.snapshot);
      const founders = world.regions
        .flatMap((region) => region.actors)
        .filter((item) => item.id.startsWith(rule === 'natural11' ? 'Kin-' : 'Fern-'));
      if (rule === 'natural11') founders.sort((a, b) => a.id < b.id ? -1 : Number(a.id !== b.id));
      const selected = founders[founder % founders.length];
      if (!selected?.carry || !world.transport)
        throw Error('Training founder unavailable');
      selected.vitals = {
        ...selected.vitals,
        hunger: focus === 'water' ? 0.26 : 0.82,
        thirst: focus === 'food' ? 0.22 : rule === 'natural11' ? 0.92 : 0.84,
      };
      if (rule === 'natural11') {
        if (!selected.reserve) throw Error('Natural11 reserve missing');
        if (!reserve) selected.reserve = { food: 0, water: 0, energy: 0 };
      } else if (reserve) {
        addCarry(
          selected.carry,
          selected.id,
          'berries',
          2,
          () => 'Item-' + ++world.transport!.next,
        );
        world.transport.totals.berries =
          (world.transport.totals.berries ?? 0) + 2;
      }
      fixture = undefined;
      const bank = movement === 'shore' ? 'W1' : waterCase;
      if (bank) {
        const key = bank + ':' + selected.id;
        const placement = base.water.get(key) ??
          waterScenario(worldOf(128, seed, models[rule]), selected, bank);
        base.water.set(key, placement);
        selected.up = placement.up;
        selected.forward = placement.forward;
        fixture = { ...placement, physiology: { ...selected.vitals }, reserve: selected.reserve };
      }
      proof = undefined;
      if (sequential) {
        const key = sequential + ':' + selected.id;
        let placement = base.sequential.get(key);
        if (!placement) {
          try {
            placement = sequentialFixture(worldOf(128, seed, models[rule]), selected, sequential);
          } catch (error) {
            if (!(error instanceof FixtureError)) throw error;
            placement = error;
          }
          base.sequential.set(key, placement);
        }
        if (placement instanceof FixtureError) throw placement;
        proof = placement;
        selected.up = proof.spawn.up;
        selected.forward = proof.spawn.forward;
      }
      recoveryProof = undefined;
      if (recovery) {
        const key = recovery + ':' + selected.id;
        recoveryProof = base.recovery.get(key) ?? recoveryFixture(worldOf(128,seed,models[rule]),selected,recovery);
        base.recovery.set(key,recoveryProof);
        selected.up = recoveryProof.spawn.up;
        selected.forward = recoveryProof.spawn.forward;
      }
      locomotion = Boolean(recovery) || diagnostics || movement !== undefined || sequential !== undefined;
      if (movement && movement !== 'shore') {
        const key = movement + ':' + walkwayMetres + ':' + turnSteps + ':' + selected.id;
        const w = worldOf(128, seed, models[rule]);
        const owner = world.regions.find((r) => r.actors.includes(selected))!;
        let placement = base.movement.get(key);
        if (!placement) {
          try {
            placement = movement === 'water-approach' || movement === 'plant-approach'
              ? resourceStart(w, selected, owner, movement)
              : movementStart(w, selected, movement, walkwayMetres, turnSteps);
          } catch (error) {
            if (!(error instanceof Error) || !/matching .*fixture/.test(error.message)) throw error;
            placement = error;
          }
          base.movement.set(key, placement);
        }
        if (placement instanceof Error) throw placement;
        selected.up = placement.up;
        selected.forward = placement.forward;
      }
      openingReserve = selected.reserve && { ...selected.reserve };
      snapshot = await snapshots.seal(world);
      actor = selected.id;
      limit = count;
      ticks = 0;
      terminated = false;
      reward = 0;
      input = undefined;
      outcome = undefined;
      return actor;
    },
    fixture: () => fixture,
    recoveryProof: () => recoveryProof,
    sequentialProof: () => proof,
    async pose() {
      if (!snapshot) throw Error('Reset before pose');
      const state = await snapshots.restore(snapshot);
      const body = state.regions.flatMap(r => r.actors).find(a => a.id === actor);
      if (!body) throw Error('Missing actor');
      return { up: body.up, forward: body.forward };
    },
    // Latest pre-action DTO. The selector also receives it synchronously at each tick.
    observe() {
      return input?.observation;
    },
    reward() {
      return reward;
    },
    done() {
      return terminated || ticks >= limit;
    },
    async step(
      choose: (input: ExperimentInput) => Proposal,
      score: (input: ExperimentInput, outcome: ExperimentOutcome) => number = feedback,
    ) {
      if (!snapshot || terminated || ticks >= limit)
        throw Error('Reset before stepping');
      policy = choose;
      input = undefined;
      outcome = undefined;
      integrationMs = 0;
      snapshot = await sim.advance(snapshot);
      ticks++;
      if (!input || !outcome)
        throw Error('Selected survival actor did not act');
      const selected = outcome as ExperimentOutcome;
      terminated = selected.physiology.health <= 0;
      reward = score(input, selected);
      return {
        tick: ticks,
        integrationMs,
        actor,
        ...selected,
        reserveUsed: openingReserve && selected.reserve && {
          food: openingReserve.food - selected.reserve.food,
          water: openingReserve.water - selected.reserve.water,
          energy: openingReserve.energy - selected.reserve.energy,
        },
        reward,
        terminated,
        truncated: !terminated && ticks >= limit,
      };
    },
    episodeCheckpoint(): EpisodeCheckpoint {
      if (!snapshot) throw Error('Reset before checkpoint');
      return { version: 1, snapshot, actor, ticks, limit, terminated, locomotion, openingReserve };
    },
    async resumeEpisode(saved: EpisodeCheckpoint, expectedActor: string) {
      if (saved.version !== 1 || saved.actor !== expectedActor || !Number.isSafeInteger(saved.ticks) ||
        !Number.isSafeInteger(saved.limit) || saved.ticks < 0 || saved.ticks > saved.limit ||
        saved.limit < 1 || saved.limit > 20000)
        throw Error('Incompatible training episode');
      const state = await snapshots.restore(saved.snapshot);
      if (!state.regions.some(region => region.actors.some(body => body.id === expectedActor)))
        throw Error('Training episode actor missing');
      ({ snapshot, actor, ticks, limit, terminated, locomotion, openingReserve } = saved);
      input = undefined;
      outcome = undefined;
      fixture = undefined;
      proof = undefined;
      recoveryProof = undefined;
      reward = 0;
    },
    async checkpoint() {
      if (!snapshot) throw Error('Reset before checkpoint');
      return snapshot;
    },
  };
}
