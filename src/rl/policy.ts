import type { NPCObservation } from '../agent/protocol';
export const choices = Object.freeze([
  'move',
  'left',
  'right',
  'stop',
  'rest',
  'interact',
  'drink',
  'consume',
  'retreat',
] as const);
export type Choice = (typeof choices)[number];
export type Table = Record<string, number[]>;
export type PersonalAdaptation = { baseVersion: string; adjustments: Table };
export interface Controller {
  act(o: NPCObservation): Choice;
}
export function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const side = (a: number) => (a < -0.4 ? 0 : a > 0.4 ? 2 : 1);
export class Encoder {
  #last = 3;
  constructor(previous: number | null = null) {
    if (previous !== null) this.#last = side(previous);
  }
  encode(o: NPCObservation) {
    const f = o.vision[0];
    const need =
      Number(o.physiology.thirst > 0.55) +
      2 * Number(o.physiology.hunger > 0.55);
    const key = f
      ? [
          Math.floor(f.hue * 4),
          side(f.bearing),
          Number(f.angularSize >= 0.9),
        ].join('')
      : 'x' + this.#last + (o.hearing.length ? side(o.hearing[0].bearing) : 3);
    this.#last = f ? side(f.bearing) : 3;
    return (
      String(need) +
      key +
      Number(o.touch.includes('blocked')) +
      (o.vision[1] ? side(o.vision[1].bearing) : 3)
    );
  }
}
export const empty = Object.freeze(choices.map(() => 0));
export class RLPolicy implements Controller {
  private memory = new Encoder();
  constructor(
    private readonly table: Readonly<Table>,
    private readonly rng: () => number,
    private readonly epsilon = 0,
  ) {}
  choose(key: string) {
    const row = this.table[key] ?? empty;
    if (this.rng() < this.epsilon)
      return Math.floor(this.rng() * choices.length);
    const best = Math.max(...row);
    let index = 0,
      count = 0;
    for (let i = 0; i < row.length; i++)
      if (row[i] === best && this.rng() < 1 / ++count) index = i;
    return index;
  }
  act(o: NPCObservation) {
    return choices[this.choose(this.memory.encode(o))];
  }
}
