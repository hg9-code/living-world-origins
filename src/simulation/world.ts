import type { Action, Contact, Physiology, Body } from '../agent/protocol';

export const dt = 1 / 20;
const defaults = {
  sight: 9,
  fov: Math.PI * 0.65,
  hearing: 12,
  noise: 0,
  period: 1,
  horizon: 2000,
  hungerRate: 0.012,
  thirstRate: 0.018,
  effort: 0.025,
  recovery: 0.05,
  damage: 0.08,
  ambient: 22,
};
export type Config = Readonly<typeof defaults>;
export function configure(options: Partial<Config>): Config {
  const c = { ...defaults, ...options };
  for (const [key, value] of Object.entries(c)) {
    if (
      !Object.hasOwn(defaults, key) ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > (key === 'horizon' ? 10000 : 100)
    )
      throw new RangeError('Invalid ' + key);
  }
  if (
    c.fov > Math.PI * 2 ||
    c.noise > 1 ||
    ![c.period, c.horizon].every((n) => Number.isInteger(n) && n >= 1)
  )
    throw new RangeError('Invalid configuration');
  return Object.freeze(c);
}
export type Point = { x: number; y: number };
export type ObjectState = Point & {
  radius: number;
  hue: number;
  sound: number;
} & (
    | { kind: 'rock' | 'water' }
    | { kind: 'plant'; nutrition: number; toxicity: number }
  );
export type World = Point & {
  seed: number;
  tick: number;
  objects: ObjectState[];
  body: Body;
  physiology: Physiology;
  contacts: Contact[];
  warning: Point | null;
};
export function generate(seed: number): World {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new RangeError('Expected uint32 seed');
  let state = seed;
  const random = () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const objects: ObjectState[] = [];
  for (let i = 0; i < 36; i++) {
    const x = ((i % 6) - 2.5) * 5 + random() * 2 - 1,
      y = (Math.floor(i / 6) - 2.5) * 5 + random() * 2 - 1;
    const kind = random();
    if (i === 0 || (i > 2 && kind < 0.35))
      objects.push({ x, y, kind: 'rock', radius: 1, hue: 0.08, sound: 0 });
    else if (i === 1 || (i > 2 && kind < 0.8))
      objects.push({
        x,
        y,
        kind: 'plant',
        radius: 0.45,
        hue: 0.32,
        sound: 0,
        nutrition: random(),
        toxicity: random(),
      });
    else
      objects.push({ x, y, kind: 'water', radius: 1.2, hue: 0.56, sound: 0.8 });
  }
  return {
    seed,
    tick: 0,
    x: 0,
    y: 0,
    objects,
    body: { orientation: 0, speed: 0, direction: 0, balanced: true },
    physiology: {
      hunger: 0.1,
      thirst: 0.1,
      fatigue: 0,
      energy: 1,
      temperature: 37,
      health: 1,
    },
    contacts: ['ground'],
    warning: null,
  };
}
export const unit = (n: number) => Math.max(0, Math.min(1, n));
export const distance = (a: Point, b: Point) =>
  Math.hypot(a.x - b.x, a.y - b.y);
export const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export function evolve(p: Physiology, c: Config, action: Action): Physiology {
  const effort =
    action === 'rest'
      ? -c.recovery
      : action === 'move' || action === 'retreat'
        ? c.effort
        : c.effort * 0.2;
  const hunger = unit(p.hunger + c.hungerRate * dt),
    thirst = unit(p.thirst + c.thirstRate * dt);
  const temperature =
    p.temperature +
    dt *
      ((37 + (c.ambient - 22) * 0.05 - p.temperature) * 0.1 +
        Math.max(0, effort));
  const stressed =
    hunger >= 1 ||
    thirst >= 1 ||
    p.energy <= 0 ||
    Math.abs(temperature - 37) > 2;
  return {
    hunger,
    thirst,
    temperature,
    energy: unit(p.energy - effort * dt),
    fatigue: unit(p.fatigue + effort * dt),
    health: unit(p.health - (stressed ? c.damage * dt : 0)),
  };
}

export function advance(w: World, action: Action, c: Config) {
  const orientation = angle(
    w.body.orientation +
      ((action === 'left' ? 1 : action === 'right' ? -1 : 0) * Math.PI) / 4,
  );
  const direction = action === 'move' ? 1 : action === 'retreat' ? -1 : 0;
  const next = {
    x: w.x + direction * 2 * dt * Math.cos(orientation),
    y: w.y + direction * 2 * dt * Math.sin(orientation),
  };
  w.contacts = ['ground'];
  w.warning = action === 'warn' ? { x: w.x, y: w.y } : null;
  const blocked =
    !!direction &&
    (Math.max(Math.abs(next.x), Math.abs(next.y)) > 16 ||
      w.objects.some(
        (o) => o.kind !== 'water' && distance(next, o) <= o.radius + 0.25,
      ));
  if (blocked) w.contacts.push('blocked');
  else Object.assign(w, next);
  if (
    action === 'interact' &&
    w.objects.some((o) => distance(w, o) <= o.radius + 0.5)
  )
    w.contacts.push('interaction');
  w.body = {
    orientation,
    direction: blocked ? 0 : direction,
    speed: blocked || !direction ? 0 : 2,
    balanced: !blocked,
  };
  w.physiology = evolve(w.physiology, c, action);
  w.tick++;
}
