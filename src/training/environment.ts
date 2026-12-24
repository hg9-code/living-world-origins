import { models } from '../biosphere/authority';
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
};

export async function environment(checkpoint: string) {
  const snapshots = new RegionSnapshotManager();
  let snapshot: Snapshot | undefined,
    input: ExperimentInput | undefined,
    outcome: ExperimentOutcome | undefined;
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
      choose(observation) {
        input = observation;
        return policy(observation);
      },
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
    }: Episode) {
      if (!Number.isSafeInteger(count) || count < 1 || count > 20000)
        throw Error('Episode tick limit');
      const initial = await sim.create(owner, seed, false, {
        model: models.natural9,
        radius: 128,
      });
      const world = await snapshots.restore(initial);
      const founders = world.regions
        .flatMap((region) => region.actors)
        .filter((item) => item.id.startsWith('Fern-'));
      const selected = founders[founder % founders.length];
      if (!selected?.carry || !world.transport)
        throw Error('Training founder unavailable');
      selected.vitals = {
        ...selected.vitals,
        hunger: focus === 'water' ? 0.26 : 0.82,
        thirst: focus === 'food' ? 0.22 : 0.84,
      };
      if (reserve) {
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
    async step(choose: (input: ExperimentInput) => Proposal) {
      if (!snapshot || terminated || ticks >= limit)
        throw Error('Reset before stepping');
      policy = choose;
      input = undefined;
      outcome = undefined;
      snapshot = await sim.advance(snapshot);
      ticks++;
      if (!input || !outcome)
        throw Error('Selected survival actor did not act');
      const selected = outcome as ExperimentOutcome;
      terminated = selected.physiology.health <= 0;
      reward = feedback(input, selected);
      return {
        tick: ticks,
        actor,
        ...selected,
        reward,
        terminated,
        truncated: !terminated && ticks >= limit,
      };
    },
    async checkpoint() {
      if (!snapshot) throw Error('Reset before checkpoint');
      return snapshot;
    },
  };
}
