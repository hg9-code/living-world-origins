import { ExchangePolicy } from './exchange';
import { NPCBrain } from '../agent/brain';
import { choices, random, type Choice } from '../rl/policy';
import { RewardCalculator } from '../rl/reward';
import { validateAction } from '../safety';
import {
  advance,
  angle,
  configure,
  distance,
  generate,
  unit,
  type Config,
  type ObjectState,
  type World,
} from '../simulation/world';
import {
  SensoryManager,
  HearingSensor,
  VisionSensor,
} from '../simulation/sensors';
import { habitat, harvest, regrow, type Scene, type Patch } from './ecology';
import { ObservationalLearner } from './learner';
import {
  calls,
  type Act,
  type Gesture,
  type SocialFrame,
  type Witness,
  type PersonalStep,
  type Pulse,
  type Sight,
} from './protocol';
import { graze } from './wildlife';

export type Profile = {
  exchange?: boolean;
  sight?: number;
  hearing?: number;
  effort?: number;
  policy?: 'external' | 'individual' | 'social' | 'Q1';
};
export type Options = {
  humans?: number;
  animals?: number;
  scene?: Scene;
  period?: number;
  noise?: number;
  horizon?: number;
  profiles?: Profile[];
};
type Body = {
  exchange?: ExchangePolicy;
  id: string;
  species: 'human' | 'hare' | 'deer';
  world: World;
  config: Config;
  brain: NPCBrain;
  learner: ObservationalLearner;
  policy: string;
  frame: SocialFrame;
  history: PersonalStep[];
  action: Act;
  reward: number;
};
const vision = new VisionSensor(),
  hearing = new HearingSensor(),
  senses = new SensoryManager(),
  calculator = new RewardCalculator();
const legal = new Set<string>([...choices, ...calls, 'yield']);
const silent = (): Witness =>
  Object.freeze({
    tick: -1,
    shapes: Object.freeze([]),
    actors: Object.freeze([]),
    pulses: Object.freeze([]),
  });
function collider(a: Body): ObjectState {
  return {
    kind: 'rock',
    radius: 0.25,
    x: a.world.x,
    y: a.world.y,
    hue: 0.75,
    sound: 0,
  };
}
function gesture(a: Act): Gesture {
  if (a === 'yield' || a === 'stop') return 'still';
  return calls.some((c) => c === a) ? 'call' : (a as Choice);
}
function snapshotHash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16);
}
export class MultiAgentEnvironment {
  #options: Options;
  #seed = 0;
  #round = 0;
  #bodies: Body[] = [];
  #patches: Patch[] = [];
  #log: Record<string, Act>[] = [];
  #stats = {
    violations: 0,
    contests: 0,
    shared: 0,
    yielded: 0,
    plants: 0,
    drinks: 0,
    grazed: 0,
    signals: 0,
  };
  constructor(seed = 0, options: Options = {}) {
    this.#options = structuredClone(options);
    this.reset(seed);
  }
  get round() {
    return this.#round;
  }
  metrics() {
    return { ...this.#stats };
  }
  reset(seed: number) {
    const {
      humans = 4,
      animals = 0,
      scene = 'field',
      period = 1,
      noise = 0,
      horizon = 400,
      profiles = [],
    } = this.#options;
    const n = humans + animals;
    if (
      ![humans, animals, horizon].every(Number.isInteger) ||
      humans < 1 ||
      animals < 0 ||
      n > 16 ||
      horizon < 1 ||
      horizon > 2000 ||
      ![
        'field',
        'lesson',
        'novel',
        'blocked',
        'practice',
        'transfer',
        'pool',
        'grove',
      ].includes(scene) ||
      ((scene === 'grove' || scene === 'pool') && n > 8)
    )
      throw new RangeError('Habitat bounds');
    const { spots, patches, ambient, water } = habitat(seed, scene, n);
    if (spots.length !== n) throw new RangeError('Scene population');
    const bodies = spots.map((s, i): Body => {
      const profile = profiles[i] ?? {};
      const species = i < humans ? 'human' : i % 2 ? 'hare' : 'deer';
      if (
        !['external', 'individual', 'social', 'Q1'].includes(
          profile.policy ?? 'external',
        ) ||
        (profile.exchange !== undefined &&
          typeof profile.exchange !== 'boolean')
      )
        throw new Error('Invalid profile');
      const world = generate(seed);
      const config = configure({
        ambient,
        period,
        noise,
        sight: profile.sight ?? 9,
        hearing: profile.hearing ?? 9,
        effort: profile.effort ?? 0.025,
        hungerRate: 0.035,
        thirstRate: 0.035,
        damage: 0.5,
      });
      world.x = s.x;
      world.y = s.y;
      world.objects = [];
      world.body = { ...world.body, orientation: s.angle };
      const field = scene === 'field' || scene === 'grove' || scene === 'pool';
      world.physiology = {
        ...world.physiology,
        hunger: field ? 0.72 - i * 0.006 : water ? 0.1 : 0.72,
        thirst: field ? 0.61 + i * 0.003 : water ? 0.72 : 0.1,
      };
      return {
        exchange:
          profile.exchange && species === 'human'
            ? new ExchangePolicy()
            : undefined,
        id: 'a' + i,
        species,
        world,
        config,
        brain: new NPCBrain(),
        learner: new ObservationalLearner(),
        policy: species === 'human' ? (profile.policy ?? 'external') : 'script',
        history: [],
        reward: 0,
        action: 'stop',
        frame: Object.freeze({
          ...senses.read(world, config),
          socialVersion: 1,
          neighbors: Object.freeze([]),
          witness: silent(),
        }),
      };
    });
    this.#seed = seed;
    this.#bodies = bodies;
    this.#patches = patches;
    this.#round = 0;
    this.#log = [];
    this.#stats = {
      violations: 0,
      contests: 0,
      shared: 0,
      yielded: 0,
      plants: 0,
      drinks: 0,
      grazed: 0,
      signals: 0,
    };
    for (const a of bodies) {
      a.frame = this.#sense(a, silent());
      a.brain.receive(a.frame);
    }
    return this.getActiveAgents();
  }
  #find(id: string) {
    const a = this.#bodies.find((b) => b.id === id);
    if (!a) throw new RangeError('Unknown agent');
    return a;
  }
  #living() {
    return this.#bodies.filter((a) => a.world.physiology.health > 0);
  }
  getActiveAgents() {
    return this.#round >= (this.#options.horizon ?? 400)
      ? []
      : this.#living().map((a) => a.id);
  }
  observe(id: string) {
    return this.#find(id).frame;
  }
  getAgentReward(id: string) {
    return this.#find(id).reward;
  }
  getAgentStatus(id: string) {
    const a = this.#find(id);
    return {
      id,
      species: a.species,
      policy: a.policy,
      action: a.action,
      health: a.world.physiology.health,
      active: this.getActiveAgents().includes(id),
    };
  }
  // Detached supervisor diagnostics. Never handed to cognition.
  inspect(id: string) {
    const a = this.#find(id);
    return {
      exchange: a.exchange?.snapshot(),
      memory: JSON.parse(a.brain.serialize()),
      history: a.history.slice(),
      adaptation: a.learner.parameters(),
      demos: a.learner.demos.entries(),
    };
  }
  view() {
    return {
      bodies: this.#bodies.map((a) => ({
        ...this.getAgentStatus(a.id),
        x: a.world.x,
        y: a.world.y,
        angle: a.world.body.orientation,
      })),
      patches: this.#patches.map((p) => ({
        x: p.shape.x,
        y: p.shape.y,
        kind: p.shape.kind,
        stock: p.stock,
      })),
    };
  }
  propose(id: string) {
    const a = this.#find(id);
    if (a.species !== 'human') return graze(a.frame, a.species);
    if (a.policy === 'individual' || a.policy === 'social') {
      const rng = random(
        this.#seed + this.#round * 31 + this.#bodies.indexOf(a) * 1009,
      );
      const base = a.learner.choose(a.frame, rng, 0.2);
      return a.exchange?.choose(a.frame, base, rng) ?? base;
    }
    throw new Error('Provide an external controller');
  }
  #scenery() {
    return this.#patches.filter((p) => p.stock > 0).map((p) => p.shape);
  }
  #sense(a: Body, witness: Witness): SocialFrame {
    const scenery = this.#scenery();
    const peers = this.#living()
      .filter((b) => b !== a)
      .map(collider);
    a.world.objects = [...scenery, ...peers];
    const frame = senses.read(
      a.world,
      a.config,
      this.#round ? a.frame : undefined,
      scenery,
    );
    const neighbors =
      frame.sampledAt === frame.tick
        ? vision.read(a.world, a.config, peers)
        : a.frame.neighbors;
    return Object.freeze({ ...frame, socialVersion: 1, neighbors, witness });
  }
  #sample(a: Body, actors: Body[], actions: Record<string, Act>): Witness {
    const w = a.world;
    if (w.tick !== a.frame.sampledAt) return a.frame.witness;
    const visible: Sight[] = [],
      pulses: Pulse[] = [];
    const peers = actors.filter((b) => b !== a);
    // Reuse the exact colliders used for this frame, including centre-ray occlusion.
    const shapes = w.objects.slice(w.objects.length - peers.length);
    peers.forEach((b, i) => {
      if (b.species !== 'human') return;
      const target = shapes[i],
        act = actions[b.id];
      const f = vision.sample(w, a.config, target);
      if (f)
        visible.push(
          Object.freeze({
            bearing: f.bearing,
            angularSize: f.angularSize,
            heading: angle(
              b.world.body.orientation -
                w.body.orientation +
                Math.sin(w.tick + f.bearing) * a.config.noise,
            ),
            gesture: gesture(act),
          }),
        );
      const tone = calls.findIndex((c) => c === act);
      if (tone >= 0) {
        const signal = hearing.sample(
          { ...w, objects: w.objects.filter((o) => o !== target) },
          a.config,
          { ...target, sound: 0.9 },
        );
        if (signal)
          pulses.push(Object.freeze({ ...signal, tone: 300 + tone * 110 }));
      }
    });
    visible.sort((x, y) => x.bearing - y.bearing);
    pulses.sort((x, y) => y.intensity - x.intensity);
    return Object.freeze({
      tick: w.tick,
      shapes: a.frame.vision,
      actors: Object.freeze(visible.slice(0, 12)),
      pulses: Object.freeze(pulses.slice(0, 8)),
    });
  }
  step(input: Readonly<Record<string, Act>> = {}) {
    const active = this.getActiveAgents();
    if (!active.length) throw new Error('Episode ended');
    const actors = this.#living();
    const actions: Record<string, Act> = {};
    for (const id of Object.keys(input))
      if (!active.includes(id)) throw new Error('Unknown or inactive agent');
    for (const a of actors) {
      const action = Object.hasOwn(input, a.id)
        ? input[a.id]
        : a.policy === 'external' || a.policy === 'Q1'
          ? 'stop'
          : this.propose(a.id);
      const motor =
        action === 'yield'
          ? 'stop'
          : calls.some((c) => c === action)
            ? 'warn'
            : action;
      if (
        !legal.has(action) ||
        (motor !== 'drink' &&
          motor !== 'consume' &&
          !validateAction({ kind: motor as Choice | 'warn' }).allowed)
      ) {
        this.#stats.violations++;
        throw new Error('Unsafe or unsupported action');
      }
      actions[a.id] = action;
    }
    const samples = actors.map((a) => this.#sample(a, actors, actions));
    // Rotating stable priority breaks ties independently of object insertion order.
    const pivot = this.#round % actors.length;
    const order = actors.slice(pivot).concat(actors.slice(0, pivot));
    const reachable = new Map<Body, Patch>();
    for (const a of order) {
      const patch = this.#patches.find(
        (p) => p.stock && distance(a.world, p.shape) <= p.shape.radius + 0.6,
      );
      if (patch) reachable.set(a, patch);
    }
    for (const p of this.#patches)
      if (p.stock && p.shape.kind !== 'rock')
        this.#resolve(p, order, actions, reachable);
    const scenery = this.#scenery();
    for (const a of actors) {
      a.action = actions[a.id];
      if (calls.some((c) => c === a.action)) this.#stats.signals++;
    }
    for (let i = 0; i < 5; i++)
      for (const a of order) {
        const w = a.world,
          act = a.action;
        if (w.physiology.health <= 0) continue;
        // A plant may regrow under a body. Permit exit from an overlapping
        // patch without allowing entry through intact vegetation.
        w.objects = [
          ...scenery.filter(
            (o) => o.kind !== 'plant' || distance(w, o) >= o.radius + 0.25,
          ),
          ...actors.filter((b) => b !== a).map(collider),
        ];
        const motor =
          act === 'move' ||
          act === 'retreat' ||
          act === 'rest' ||
          act === 'interact' ||
          (!i && (act === 'left' || act === 'right'))
            ? act
            : 'stop';
        advance(w, motor, a.config);
      }
    this.#round++;
    for (const p of this.#patches) regrow(p, this.#round);
    actors.forEach((a, i) => {
      const before = a.frame,
        after = this.#sense(a, samples[i]);
      a.frame = after;
      a.brain.receive(after);
      a.reward = calculator.calculate(before, after).reward;
      if (a.history.length >= 64) a.history.shift();
      a.history.push(
        Object.freeze({ before, after, action: a.action, reward: a.reward }),
      );
      a.exchange?.update(before, a.action, after, a.reward);
      if (a.policy === 'social') a.learner.witness(after.witness);
      if (
        (a.policy === 'social' || a.policy === 'individual') &&
        choices.some((c) => c === a.action)
      )
        a.learner.reinforce(
          before,
          a.action as Choice,
          a.reward,
          after,
          after.physiology.health <= 0,
        );
    });
    this.#log.push(actions);
  }
  #resolve(
    p: Patch,
    order: Body[],
    actions: Record<string, Act>,
    reachable: Map<Body, Patch>,
  ) {
    const o = p.shape;
    const nearby = order.filter((a) => reachable.get(a) === p);
    const contenders = nearby.filter((a) => {
      const kind = actions[a.id];
      return (
        (kind === 'consume' || kind === 'drink') &&
        validateAction(
          { kind },
          {
            entityClass: o.kind === 'plant' ? 'flora' : 'inanimate',
            material: o.kind === 'plant' ? 'plant' : 'water',
            wouldIntentionallyHarm: false,
          },
        ).allowed
      );
    });
    if (contenders.length > p.stock) this.#stats.contests++;
    if (contenders.length > 1 && p.stock > 1) this.#stats.shared++;
    if (contenders.length && nearby.some((a) => actions[a.id] === 'yield'))
      this.#stats.yielded++;
    for (const a of contenders) {
      if (!harvest(p, this.#round)) break;

      const state = a.world.physiology;
      if (o.kind === 'plant') {
        a.world.physiology = {
          ...state,
          hunger: unit(state.hunger - o.nutrition),
        };
        this.#stats.plants++;
        if (a.species !== 'human') this.#stats.grazed++;
      } else {
        a.world.physiology = { ...state, thirst: unit(state.thirst - 0.75) };
        this.#stats.drinks++;
      }
    }
  }
  serializeState() {
    const data = {
      version: 1,
      seed: this.#seed,
      options: this.#options,
      actions: this.#log,
      violations: this.#stats.violations,
    };
    return JSON.stringify({
      ...data,
      checksum: snapshotHash(JSON.stringify(data)),
    });
  }
  restoreState(text: string) {
    if (text.length > 1000000) throw new Error('Snapshot too large');
    const { version, seed, options, actions, violations, checksum } =
      JSON.parse(text);
    if (
      !Number.isSafeInteger(violations) ||
      violations < 0 ||
      version !== 1 ||
      !Array.isArray(actions) ||
      actions.length > 2000 ||
      checksum !==
        snapshotHash(
          JSON.stringify({ version, seed, options, actions, violations }),
        )
    )
      throw new Error('Invalid snapshot');
    const e = new MultiAgentEnvironment(seed, options);
    for (const batch of actions) e.step(batch);
    e.#stats.violations = violations;
    if (e.serializeState() !== text) throw new Error('Snapshot mismatch');
    this.#options = e.#options;
    this.#seed = e.#seed;
    this.#round = e.#round;
    this.#bodies = e.#bodies;
    this.#log = e.#log;
    this.#patches = e.#patches;
    this.#stats = e.#stats;
  }
}
