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
};

export async function environment(checkpoint: string) {
  const snapshots = new RegionSnapshotManager();
  // Reuse a sealed, untouched scenario world across matched policy arms.
  let scenarioBase: { seed: number; rule: string; snapshot: Snapshot } | undefined;
  const fixtures = new Map<string, ReturnType<typeof waterScenario>>();
  let snapshot: Snapshot | undefined,
    input: ExperimentInput | undefined,
    outcome: ExperimentOutcome | undefined;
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
      world: rule = 'natural9',
      waterCase,
      reuseInitial = false,
    }: Episode) {
      if (!Number.isSafeInteger(count) || count < 1 || count > 20000)
        throw Error('Episode tick limit');
      const cache = reuseInitial || waterCase !== undefined;
      const reuse = cache && scenarioBase?.seed === seed && scenarioBase.rule === rule;
      const initial = reuse ? scenarioBase!.snapshot : await sim.create(owner, seed, false, {
        model: models[rule],
        radius: 128,
      });
      if (cache && !reuse) {
        scenarioBase = { seed, rule, snapshot: initial };
        fixtures.clear();
      }
      const world = await snapshots.restore(initial);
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
      if (waterCase) {
        const key = waterCase + ':' + selected.id;
        const placement = fixtures.get(key) ??
          waterScenario(worldOf(128, seed, models[rule]), selected, waterCase);
        fixtures.set(key, placement);
        selected.up = placement.up;
        selected.forward = placement.forward;
        fixture = { ...placement, physiology: { ...selected.vitals }, reserve: selected.reserve };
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
    async checkpoint() {
      if (!snapshot) throw Error('Reset before checkpoint');
      return snapshot;
    },
  };
}
