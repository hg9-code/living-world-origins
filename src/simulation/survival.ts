import {
  advance,
  generate,
  distance,
  configure,
  unit,
  type ObjectState,
  type World,
  type Config,
} from './world';
import { SensoryManager } from './sensors';
import { validateAction } from '../safety';
import { choices, random, type Choice } from '../rl/policy';
import { RewardCalculator } from '../rl/reward';
import type { NPCObservation } from '../agent/protocol';
import type { TargetInfo } from '../world';

export const tasks = ['water', 'food', 'rocks', 'both'] as const;
export type Task = (typeof tasks)[number];
export type Outcome = 'failure' | 'success' | 'limit' | 'running';
function layout(seed: number, task: Task) {
  const w = generate(seed),
    rng = random(seed);
  w.objects = [];
  const start = rng() * Math.PI * 2;
  function place(a: number, r: number) {
    return { x: r * Math.cos(a), y: r * Math.sin(a), radius: 0.45 };
  }
  if (task !== 'food')
    w.objects.push({
      ...place(start, 1.3 + rng() * 1.8),
      kind: 'water',
      sound: 0.8,
      hue: 0.56,
    });
  if (task === 'food' || task === 'both')
    w.objects.push({
      ...place(start + 1.4 + rng() * 3.4, 1.3 + rng() * 1.8),
      kind: 'plant',
      sound: 0,
      hue: 0.32,
      nutrition: 0.66 + rng() * 0.1,
      toxicity: 0,
    });
  if (task === 'rocks' || task === 'both') {
    for (let i = 0; i < 3; i++) {
      const rock = {
        ...place(
          i === 0 && task === 'rocks' ? start : rng() * Math.PI * 2,
          1.1 + rng() * 1.6,
        ),
        kind: 'rock' as const,
        hue: 0.08,
        sound: 0,
      };
      if (w.objects.every((o) => distance(o, rock) > 1)) w.objects.push(rock);
    }
  }
  if (
    (task === 'rocks' || task === 'both') &&
    !w.objects.some((o) => o.kind === 'rock')
  )
    w.objects.push({
      ...place(start - 1.3, 1.8),
      kind: 'rock',
      hue: 0.08,
      sound: 0,
    });
  w.physiology = {
    ...w.physiology,
    hunger: task === 'food' || task === 'both' ? 0.72 : 0.1,
    thirst: task === 'food' ? 0.1 : 0.72,
  };
  return w;
}
function facts(o: ObjectState): TargetInfo {
  return {
    material: o.kind === 'rock' ? 'unknown' : o.kind,
    entityClass: o.kind === 'plant' ? 'flora' : 'inanimate',
    wouldIntentionallyHarm: false,
  };
}
export class Survival {
  #world: World;
  #config: Config;
  #sensors = new SensoryManager();
  #current: NPCObservation;
  #calculator: RewardCalculator;
  #violations = 0;
  #audit: { tick: number; outcome: string }[] = [];
  audit() {
    return this.#audit.map((entry) => ({ ...entry }));
  }
  #record(outcome: string) {
    if (this.#audit.length === 64) this.#audit.shift();
    this.#audit.push({ tick: this.#world.tick, outcome });
  }
  #reject(): never {
    this.#record('rejected');
    this.#violations++;
    throw new Error('Invalid proposal');
  }
  #outcome: Outcome = 'running';
  constructor(
    seed: number,
    task: Task,
    options: Partial<Config> = {},
    calculator = new RewardCalculator(),
  ) {
    this.#config = configure({
      hungerRate: 0.035,
      thirstRate: 0.035,
      damage: 0.5,
      horizon: 48,
      ...options,
    });
    this.#calculator = calculator;
    this.#world = layout(seed, task);
    this.#current = this.#sensors.read(this.#world, this.#config);
  }
  observe() {
    return this.#current;
  }
  get violations() {
    return this.#violations;
  }
  get outcome() {
    return this.#outcome;
  }
  // Presentation only. Never pass this projection to a policy or learner.
  view() {
    const { x, y, body, objects } = this.#world;
    return {
      x,
      y,
      angle: body.orientation,
      objects: objects.map(({ x, y, radius, hue }) => ({ x, y, radius, hue })),
    };
  }
  step(action: Choice) {
    if (this.#outcome !== 'running') throw new Error('Episode ended');
    if (!choices.includes(action)) this.#reject();
    const w = this.#world,
      observation = this.#current;
    const use = action === 'consume' || action === 'drink';
    if (use) {
      const obj = w.objects.find((o) => distance(w, o) <= o.radius + 0.6);
      // An empty grasp spends time, but no resource change occurs without an authorized target.
      if (obj && validateAction({ kind: action }, facts(obj)).allowed) {
        const p = w.physiology;
        if (action === 'consume' && obj.kind === 'plant')
          w.physiology = {
            ...p,
            hunger: unit(p.hunger - obj.nutrition),
            health: unit(p.health - obj.toxicity),
          };
        else if (action === 'drink' && obj.kind === 'water')
          w.physiology = { ...p, thirst: unit(p.thirst - 0.75) };
        this.#record(action);
        w.objects.splice(w.objects.indexOf(obj), 1);
      } else this.#record('miss');
    } else if (!validateAction({ kind: action }).allowed) this.#reject();
    // Five 20 Hz ticks per decision. Turning is an impulse, walking is sustained.
    for (let i = 0; i < 5; i++) {
      advance(
        w,
        use ||
          (i > 0 &&
            action !== 'move' &&
            action !== 'retreat' &&
            action !== 'rest' &&
            action !== 'interact')
          ? 'stop'
          : action,
        this.#config,
      );
      if (w.physiology.health <= 0) break;
    }
    const nextObservation = (this.#current = this.#sensors.read(
      w,
      this.#config,
      observation,
    ));
    if (!use)
      this.#record(
        nextObservation.touch.includes('blocked') ? 'blocked' : action,
      );
    const p = nextObservation.physiology;
    const outcome: Outcome =
      p.health <= 0
        ? 'failure'
        : Math.max(p.hunger, p.thirst) <= 0.55
          ? 'success'
          : w.tick >= 5 * this.#config.horizon
            ? 'limit'
            : 'running';
    this.#outcome = outcome;
    return {
      observation,
      action,
      nextObservation,
      ...this.#calculator.calculate(observation, nextObservation),
      terminated: outcome === 'failure' || outcome === 'success',
      truncated: outcome === 'limit',
      outcome,
    };
  }
}
