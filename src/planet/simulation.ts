import type { SurvivalExperiment } from '../survival/experiment';
import { legacyModel, worldOf, type WorldModel } from '../biosphere/authority';
import { geography } from '../biosphere/geography';
import { authorize, guide } from '../biosphere/navigation';
import { forage, type Life } from '../biosphere/population';
import { think } from '../cognition/brain';
import { learn } from '../cognition/learning';
import { integrate, type Mind } from '../cognition/memory';
import { perceive } from './social';
import {
  ProprioceptionSensor,
  InternalStateSensor,
} from '../simulation/sensors';
import { survey, type Trail } from './navigation';
import {
  axes,
  cross,
  dot,
  faces,
  mix,
  normal,
  region,
  SphericalWorld,
  type Face,
  type Pose,
  type V,
} from './geometry';
import {
  advance,
  evolve,
  configure,
  generate,
  type World,
  type ObjectState,
} from '../simulation/world';
import { SensoryManager } from '../simulation/sensors';
import {
  choices,
  Encoder,
  random,
  RLPolicy,
  type Table,
  type Choice,
} from '../rl/policy';
import { validateAction } from '../safety';
import { stepWildlife, type Fauna, type Wild } from '../biosphere/wildlife';
import {
  storeView,
  vesselView,
  type Store,
  type Vessel,
} from '../transport/vessels';
import { founderSites, sharedSite } from '../biosphere/founders';
import { pinned } from '../workers/protocol';
import type { NPCObservation } from '../agent/protocol';
import type { CargoEntry } from '../transport/vessels';
import { faunaDiet1, survival1 } from '../survival/rules';
import {
  regrow,
  regrowPools,
  type BiomassDelta,
  type FoodDelta,
} from '../survival/resources';
import type { ForageMemory } from '../survival/forage';
import {
  newLedger,
  stepActor,
  stepHeld,
  type Ledger,
  type StepContext,
  type Survivor,
} from '../survival/step';

export const period = 120;
export type Actor = Pose & {
  id: string;
  trail?: Trail;
  brain?: Mind;
  policy: 'survey' | 'orbit' | 'grazer' | typeof pinned;
  body: World['body'];
  vitals: World['physiology'];
  contacts: World['contacts'];
  action: Choice;
  distance: number;
  age: number;
  memory: string[];
  previous: number | null;
  meals: number;
  /** survival-1 worlds (natural8): carried plant food and foraging memory. */
  carry?: CargoEntry[];
  forage?: ForageMemory;
  /** reserve-1 worlds (natural11): remaining emergency reserve (granted once, never refilled). */
  reserve?: import('../survival/reserve').Reserve;
};
export type Patch = { up: V; kind: 'plant' | 'water'; stock: number };
export type Region = {
  id: Face;
  seed: number;
  radius: number;
  tick: number;
  epoch: number;
  owner: string;
  ambient: number;
  actors: Actor[];
  patches: Patch[];
  /**
   * Wildlife entities inside this region (worlds with a fauna rule only,
   * OPT.4R highlands). Simulated by the region owner like its actors.
   */
  wildlife?: Wild[];
  /**
   * Maritime vehicles and ground stores inside this region (worlds with the
   * vessels-1 / cargo-1 rules only, M2). Simulated by the region owner.
   */
  vessels?: Vessel[];
  stores?: Store[];
  /**
   * survival-1 worlds (natural8, S2): harvested food sources of this region
   * ([placement id, units, tick of last change], sorted; absent = full) and
   * grazed cell pools ([cell, pool, remaining ‰, tick]). Deltas only.
   */
  food?: FoodDelta[];
  biomass?: BiomassDelta[];
};
/** Survival results of the last `simulate` of a region (settled at planet level). */
export const ledgers = new WeakMap<Region, Ledger>();
export type Border = Patch[];
export function actor(
  id: string,
  policy: Actor['policy'],
  up: V,
  forward: V,
): Actor {
  const w = generate(1);
  return {
    id,
    policy,
    up,
    forward,
    body: w.body,
    vitals: w.physiology,
    contacts: w.contacts,
    action: 'stop',
    distance: 0,
    age: 0,
    memory: [],
    previous: null,
    meals: 0,
  };
}
/**
 * Canonical start of a region: founding actors and the two resource patches
 * (2 m and −3 m along `forward`) around the region's resource site. The site
 * is the face centre for legacy, compatible and continents-1 worlds (the
 * original checkpoint coordinates, unchanged) and a land site chosen from
 * the geography for continents-2 (OPT.4), whose face centres may be ocean.
 * Resource identity is (region, index, kind); only the anchor differs.
 */
export function initial(
  w: SphericalWorld,
  f: Face,
  owner: string,
  model: WorldModel = legacyModel,
): Region {
  const { up, forward } = siteFrame(w.seed, model, f, w.radius);
  const point = (d: number) => w.travel({ up, forward }, d).up;
  const actors: Actor[] = [];
  // founders-1 (M1): this region's continental founders, placed once.
  const founders = model.population
    ? founderSites(w.seed, w.radius, model).find((s) => s.face === f)?.founders ?? []
    : [];
  // Nova's heading: +z (tangent at the E face centre), projected onto the
  // tangent plane of a geography site.
  const novaForward: V =
    up === axes[f] ? [0, 0, 1] : normal(mix([0, 0, 1], 1, up, -up[2]));
  if (f === 'E') actors.push(actor('Nova', 'orbit', up, novaForward));
  if (f === 'F' || f === 'E') {
    actors.push(actor('Fern-' + f, pinned, up, forward));
    actors.push(
      actor(
        'Deer-' + f,
        'grazer',
        point(-2),
        w.travel({ up, forward }, -2).forward,
      ),
    );
  }
  for (const x of founders) actors.push(actor(x.id, pinned, x.up, x.forward));
  return {
    id: f,
    radius: w.radius,
    seed: w.seed,
    tick: 0,
    owner,
    epoch: 1,
    ambient: 22,
    actors,
    patches: [
      { up: point(2), kind: 'plant', stock: 3 },
      { up: point(-3), kind: 'water', stock: 3 },
    ],
    ...(model.fauna ? { wildlife: [] } : {}),
    ...(model.transport ? { vessels: [], stores: [] } : {}),
  };
}
/**
 * Anchor direction and tangent heading of a region's resource site. In a
 * founders-1 world (M1) a region hosting a continent's founders uses that
 * founder site (which depends on the radius); other regions are unchanged.
 */
export function siteFrame(seed: number, model: WorldModel, f: Face, radius?: number): { up: V; forward: V } {
  if (model.population) {
    if (radius === undefined) throw Error('siteFrame: founders-1 sites need the radius');
    const s = founderSites(seed, radius, model).find((x) => x.face === f);
    if (s) return { up: s.up, forward: s.forward };
    // habitat-1 (S2R.1): the shared regions' NPCs start at a safe habitat.
    const h = sharedSite(seed, radius, model, f);
    if (h) return { up: h.up, forward: h.forward };
  }
  const centre = axes[f];
  const base: V = f === 'N' || f === 'S' ? [1, 0, 0] : [0, 1, 0];
  const up = geography(seed, model.geography).site(f);
  // Face-centre sites keep the original frame bit for bit.
  if (up === centre) return { up, forward: base };
  const along = dot(base, up);
  return { up, forward: normal(mix(base, 1, up, -along)) };
}
function patchObject(w: SphericalWorld, a: Actor, p: Patch): ObjectState {
  const d = w.distance(a.up, p.up),
    side = cross(a.up, a.forward);
  const angle = Math.atan2(dot(side, p.up), dot(a.forward, p.up));
  return {
    ...(p.kind === 'plant'
      ? { kind: 'plant' as const, nutrition: 0.6, toxicity: 0 }
      : { kind: 'water' as const }),
    x: d * Math.cos(angle),
    y: d * Math.sin(angle),
    radius: 0.45,
    hue: p.kind === 'water' ? 0.56 : 0.32,
    sound: p.kind === 'water' ? 0.8 : 0,
  };
}
const motion = new ProprioceptionSensor();
const internal = new InternalStateSensor();
const sensors = new SensoryManager();
function decide(
  o: NPCObservation,
  previous: number | null,
  table: Table,
  age: number,
) {
  const enc = new Encoder(previous);
  const key = enc.encode(o);
  return {
    key,
    action: choices[new RLPolicy(table, random(age + 901)).choose(key)],
  };
}
export function simulate(
  r: Region,
  table: Table,
  border: Border = [],
  conditions?: { temperatureOffset: number; growthTicks: number; season?: string },
  life?: Life,
  model?: WorldModel,
  fauna?: Fauna,
  /**
   * Entities the transport rules move this tick (M2): passengers aboard a
   * vessel and walkers on a host-guided approach. Their own policy does not
   * move them; they age and their physiology evolves (resting aboard,
   * walking ashore). Memories, minds and policies are left untouched.
   */
  held?: ReadonlySet<string>,
  experiment?: SurvivalExperiment,
): Region {
  const next = structuredClone(r),
    w = worldOf(r.radius, r.seed, model);
  next.tick++;
  // Wildlife (fauna rule): every entity's move is validated by the
  // authoritative relief, water and flora of this world.
  const survival = model?.survival;
  const ledger = survival ? newLedger() : undefined;
  const season = conditions?.season ?? 'summer';
  if (ledger) ledgers.set(next, ledger);
  if (next.wildlife)
    stepWildlife(
      next.wildlife,
      w,
      next.tick,
      fauna,
      held,
      ledger && {
        food: next.food!,
        biomass: next.biomass!,
        ledger,
        region: next.id,
      },
    );
  next.ambient =
    22 -
    10 * Math.abs(axes[r.id][1]) +
    3 * Math.sin((next.tick + r.seed) / 80) +
    (conditions?.temperatureOffset ?? 0);
  const config = survival
    ? configure({
        ambient: next.ambient,
        hungerRate: survival1.hungerRate,
        thirstRate: survival1.thirstRate,
        effort: survival1.effort,
        recovery: survival1.recovery,
        damage: survival1.damage,
        hearing: survival1.hearing,
      })
    : configure({
        ambient: next.ambient,
        hungerRate: 0.002,
        thirstRate: 0.003,
      });
  if (ledger) {
    // Food and biomass regrowth: season, climate, soil and water of each
    // source's own habitat (src/survival/resources.ts).
    const t = conditions?.temperatureOffset ?? 0;
    const grown = regrow(w, next.food!, next.tick, season, t);
    const pools = regrowPools(w, next.biomass!, next.tick, season, faunaDiet1.regrow);
    if (grown) ledger.counts.regrown = grown;
    if (pools) ledger.counts.poolsRegrown = pools;
  }
  for (const p of next.patches)
    if (
      next.tick %
        (p.kind === 'plant' ? (conditions?.growthTicks ?? 30) : 30) ===
      0
    )
      p.stock = Math.min(3, p.stock + 1);
  if (life && next.actors.length) next.actors.push(...next.actors.splice(0, 1));
  for (const a of next.actors) {
    if (a.vitals.health <= 0) continue;
    a.age++;
    if (ledger) {
      const d = survivalActor(a as Survivor, next, r, w, table, config, ledger, border, life, held, experiment);
      if (a.memory.length > 8) a.memory.splice(0, a.memory.length - 8);
      const measure = experiment?.locomotion && experiment.actor === a.id;
      const start = measure ? performance.now() : 0;
      Object.assign(a, w.travel(a, d));
      a.distance += Math.abs(d);
      if (measure) experiment.integration?.(performance.now() - start);
      continue;
    }
    if (held?.has(a.id)) {
      a.action = 'rest';
      a.vitals = evolve(a.vitals, config, a.action);
      continue;
    }
    let distance = 0;
    const trip = life?.trips[a.id];
    const directed =
      life &&
      trip &&
      (a.policy === 'orbit' ||
        trip.route.length ||
        trip.status === 'REPLAN_REQUIRED' ||
        trip.status === 'PARTIAL_PATH');
    const before = a.forward;
    if (life && directed) {
      distance = guide(a, w, life, next.tick);
      a.action = distance ? 'move' : 'rest';
      a.vitals = evolve(a.vitals, config, a.action);
    } else if (a.policy === 'survey' && a.trail) {
      const step = Math.min(1.6, w.radius * 0.05);
      const scans = [0, 0.55, -0.55, 1.1, -1.1, 1.65, -1.65].map((angle) => {
        const forward = mix(
          a.forward,
          Math.cos(angle),
          cross(a.up, a.forward),
          Math.sin(angle),
        );
        const samples = [0.25, 0.5, 0.75, 1].map((k) =>
          w.terrain(w.travel({ up: a.up, forward }, k * step).up),
        );
        return {
          angle,
          water: samples.some((t) => t.water),
          rise: samples[3].height - w.terrain(a.up).height,
        };
      });
      const decision = survey(a.trail, w.radius, scans);
      distance = decision.distance;
      a.action = distance ? 'move' : 'stop';
      if (!validateAction({ kind: a.action }).allowed) throw Error('Safety');
      a.forward = normal(
        mix(
          a.forward,
          Math.cos(decision.angle),
          cross(a.up, a.forward),
          Math.sin(decision.angle),
        ),
      );
      a.memory.push(a.trail.returning ? 'return' : 'explore');
    } else if (a.policy === 'orbit') {
      distance = (2 * Math.PI * w.radius) / period;
      a.action = 'move';
      if (!validateAction({ kind: a.action }).allowed) throw Error('Safety');
      a.memory.push('move');
    } else {
      const visible = [...next.patches, ...border].filter(
        (p) => p.stock > 0 && w.distance(a.up, p.up) <= 12,
      );
      const local: World = {
        tick: r.tick,
        seed: r.seed,
        x: 0,
        y: 0,
        objects: visible.map((p) => patchObject(w, a, p)),
        physiology: a.vitals,
        body: { ...a.body, orientation: 0 },
        contacts: a.contacts,
        warning: null,
      };
      const o = sensors.read(local, config);
      const target = next.patches.find(
        (p) => p.stock > 0 && w.distance(a.up, p.up) < 1,
      );
      const d = decide(o, a.previous, table, a.age);
      if (a.brain) {
        perceive(a, r.actors, w, local, config, o.vision[0]?.hue);
        d.action = think(a.brain, a.id, o, d.action);
      }
      a.action =
        a.policy === 'grazer'
          ? life
            ? forage(a, next, w)
            : target?.kind === 'plant'
              ? 'consume'
              : a.age % 24 === 0
                ? 'right'
                : 'move'
          : d.action;
      a.previous = o.vision[0]?.bearing ?? null;
      if (
        life &&
        ((a.action === 'consume' && a.vitals.hunger < 0.25) ||
          (a.action === 'drink' && a.vitals.thirst < 0.25))
      )
        a.action = 'rest';
      const facts = target
        ? {
            material: target.kind,
            entityClass:
              target.kind === 'plant'
                ? ('flora' as const)
                : ('inanimate' as const),
            wouldIntentionallyHarm: false,
          }
        : undefined;
      const allowed = validateAction({ kind: a.action }, facts).allowed;
      if (!allowed) a.action = 'stop';
      if (target && (a.action === 'consume' || a.action === 'drink')) {
        target.stock--;
        a.meals++;
        const need = a.action === 'consume' ? 'hunger' : 'thirst';
        local.physiology = {
          ...a.vitals,
          [need]: Math.max(0, a.vitals[need] - 0.6),
        };
      }
      const motor =
        a.action === 'consume' || a.action === 'drink' ? 'interact' : a.action;
      // Each legacy step runs in a fresh tangent chart centred on this actor.
      advance(local, motor, config);
      if (life) {
        const proposed = local.body.direction * 0.1;
        a.vitals = local.physiology;
        const accepted = authorize(a, w, life, next.tick, proposed);
        if (proposed !== 0 && accepted === 0) {
          local.body = { ...local.body, direction: 0, speed: 0 };
          local.contacts = ['blocked'];
        }
        local.physiology = a.vitals;
      }
      if (a.brain) {
        learn(
          a.brain,
          a.id,
          r.tick,
          d.action,
          o.physiology,
          internal.read(local),
        );
        const body = motion.read(local);
        integrate(a.brain, r.radius, body.orientation, body.direction * 0.1);
      }
      a.vitals = local.physiology;
      a.contacts = local.contacts;
      a.body = local.body;
      const angle = local.body.orientation;
      a.forward = normal(
        mix(
          a.forward,
          Math.cos(angle),
          cross(a.up, a.forward),
          Math.sin(angle),
        ),
      );
      distance = local.body.direction * 0.1;
      a.memory.push(d.key + ' ' + a.action);
    }
    if (life && (directed || a.policy === 'survey' || a.policy === 'orbit')) {
      distance = authorize(a, w, life, next.tick, distance);
      if (a.brain)
        integrate(
          a.brain,
          r.radius,
          Math.atan2(
            dot(cross(a.up, before), a.forward),
            dot(before, a.forward),
          ),
          distance,
        );
    }
    if (a.memory.length > 8) a.memory.splice(0, a.memory.length - 8);
    Object.assign(a, w.travel(a, distance));
    a.distance += Math.abs(distance);
  }
  return next;
}
/**
 * One survival-1 tick of an actor (natural8): every policy perceives food
 * and water locally, may forage, and walks only where the world allows.
 * Returns the validated distance walked.
 */
function survivalActor(
  a: Survivor,
  next: Region,
  r: Region,
  w: ReturnType<typeof worldOf>,
  table: Table,
  config: ReturnType<typeof configure>,
  ledger: Ledger,
  border: Border,
  life: Life | undefined,
  held: ReadonlySet<string> | undefined,
  experiment?: SurvivalExperiment,
): number {
  const ctx: StepContext = {
    experiment,
    w,
    r: next,
    config,
    ledger,
    base: (x, o, local) => {
      const blocked = o.touch.includes('blocked');
      if (x.policy !== pinned)
        return blocked || (x.policy === 'grazer' && x.age % 24 === 0)
          ? 'right'
          : 'move';
      const d = decide(o, x.previous, table, x.age);
      if (x.brain) {
        perceive(x, r.actors, w, local, config, o.vision[0]?.hue);
        d.action = think(x.brain, x.id, o, d.action);
      }
      return d.action;
    },
    after: (x, o, local, choice) => {
      if (!x.brain) return;
      learn(x.brain, x.id, r.tick, choice, o.physiology, internal.read(local));
      const body = motion.read(local);
      integrate(x.brain, r.radius, body.orientation, body.direction * survival1.step);
    },
    authorize: life ? (x, d, reject) => authorize(x, w, life, next.tick, d, reject) : undefined,
  };
  // Plants and water near a border are perceived through the world, not
  // the legacy border patches.
  void border;
  if (held?.has(a.id)) {
    stepHeld(ctx, a);
    return 0;
  }
  const trip = life?.trips[a.id];
  const directed =
    life &&
    trip &&
    (a.policy === 'orbit' ||
      trip.route.length ||
      trip.status === 'REPLAN_REQUIRED' ||
      trip.status === 'PARTIAL_PATH');
  if (life && directed && Math.max(a.vitals.hunger, a.vitals.thirst) < survival1.needThreshold) {
    // An ecology trip (navigation.guide, authorised there and below).
    let distance = guide(a, w, life, next.tick);
    a.action = distance ? 'move' : 'rest';
    a.vitals = evolve(a.vitals, config, a.action);
    distance = authorize(a, w, life, next.tick, distance);
    a.memory.push(a.action);
    return distance;
  }
  return stepActor(ctx, a);
}
export function publicView(r: Region) {
  return {
    id: r.id,
    tick: r.tick,
    epoch: r.epoch,
    owner: r.owner,
    ambient: r.ambient,
    stock: r.patches.map((p) => p.stock),
    actors: r.actors.map(({ id, up, forward, distance, action }) => ({
      id,
      up,
      forward,
      distance,
      action,
    })),
    // Presentation pose of the region's wildlife (natural4 only).
    ...(r.wildlife
      ? {
          wildlife: r.wildlife.map(({ id, species, up, forward, alt, speed, climb, state }) => ({
            id,
            species,
            up,
            forward,
            alt,
            speed,
            climb,
            state,
          })),
        }
      : {}),
    // Maritime vehicles and ground stores (vessels-1 worlds only).
    ...(r.vessels ? { vessels: r.vessels.map(vesselView), stores: (r.stores ?? []).map(storeView) } : {}),
    // Harvested food sources (natural8): what a viewer needs to draw a
    // depleted plant. Full sources are absent.
    ...(r.food ? { food: r.food.map(([id, units]) => [id, units] as [string, number]) } : {}),
  };
}
export type View = ReturnType<typeof publicView>;
export function borders(all: Region[], r: Region) {
  return all
    .filter((b) => dot(axes[b.id], axes[r.id]) === 0)
    .flatMap((b) =>
      b.patches.filter((p) =>
        r.actors.some(
          (a) =>
            a.policy !== 'orbit' &&
            new SphericalWorld(r.radius, r.seed).distance(a.up, p.up) <= 12,
        ),
      ),
    );
}
