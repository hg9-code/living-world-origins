import type { NPCObservation } from '../agent/protocol';
import {
  choices,
  empty,
  RLPolicy,
  type Choice,
  type Table,
} from '../rl/policy';
import type { Sight, Witness } from './protocol';

type Demo = Readonly<{ key: string; action: Choice; tick: number }>;
const keyFor = (hue: number, b: number, size: number) =>
  [
    Math.floor(hue * 4),
    b < -0.4 ? 0 : b > 0.4 ? 2 : 1,
    Number(size >= 0.9),
  ].join('');
function encode(o: NPCObservation) {
  const f = o.vision[0];
  return f ? keyFor(f.hue, f.bearing, f.angularSize) : 'scan';
}
export class ObservedActionBuffer {
  #records: Demo[] = [];
  add(d: Demo) {
    if (this.#records.length === 64) this.#records.shift();
    this.#records.push(Object.freeze(d));
  }
  entries() {
    return this.#records.slice();
  }
}
// Infer the apparent stimulus from two visible silhouettes. The estimate
// uses fixed silhouette radii in this toy environment, never true positions.
export class SocialObservationProcessor {
  project(actor: Sight, frame: Witness): Demo | undefined {
    const action = actor.gesture;
    if (action === 'call' || action === 'still') return;
    const range = 0.25 / Math.sin(actor.angularSize / 2);
    let nearest = Infinity,
      key = '';
    for (const s of frame.shapes) {
      const r = 0.45 / Math.sin(s.angularSize / 2);
      const x = r * Math.cos(s.bearing) - range * Math.cos(actor.bearing);
      const y = r * Math.sin(s.bearing) - range * Math.sin(actor.bearing);
      const a = Math.atan2(y, x) - actor.heading;
      const b = Math.atan2(Math.sin(a), Math.cos(a));
      const d = Math.hypot(x, y);
      if (Math.abs(b) > 0.325 * Math.PI || d >= nearest || d < 0.45) continue;
      nearest = d;
      key = keyFor(s.hue, b, 2 * Math.asin(0.45 / d));
    }
    if (key) return { action, key, tick: frame.tick };
  }
}
export function checkTable(table: Table) {
  if (!table || Object.getPrototypeOf(table) !== Object.prototype)
    throw new Error('Invalid S1 table');
  for (const [key, row] of Object.entries(table)) {
    if (
      !/^(scan|[0-3][0-2][01])$/.test(key) ||
      !Array.isArray(row) ||
      row.length !== choices.length ||
      !row.every((x) => Number.isFinite(x) && Math.abs(x) <= 1000)
    )
      throw new Error('Invalid S1 row');
  }
}
export class ObservationalLearner {
  readonly demos = new ObservedActionBuffer();
  #processor = new SocialObservationProcessor();
  #last = -1;
  #table: Table;
  constructor(table: Table = {}) {
    checkTable(table);
    this.#table = structuredClone(table);
  }
  #update(key: string, action: Choice, target: number, rate: number) {
    const row = (this.#table[key] ??= Array(choices.length).fill(0));
    const i = choices.indexOf(action);
    row[i] += rate * (target - row[i]);
  }
  witness(frame: Witness) {
    if (frame.tick <= this.#last) return 0;
    this.#last = frame.tick;
    let count = 0;
    for (const actor of frame.actors) {
      const d = this.#processor.project(actor, frame);
      if (!d) continue;
      this.demos.add(d);
      // A bounded imitation prior, with no estimate of the actor's return.
      this.#update(d.key, d.action, 0.65, 0.16);
      count++;
    }
    return count;
  }
  choose(o: NPCObservation, rng: () => number, epsilon: number) {
    return choices[new RLPolicy(this.#table, rng, epsilon).choose(encode(o))];
  }
  reinforce(
    before: NPCObservation,
    action: Choice,
    reward: number,
    after: NPCObservation,
    terminal: boolean,
  ) {
    const target =
      reward +
      (terminal
        ? 0
        : 0.94 * Math.max(...(this.#table[encode(after)] ?? empty)));
    this.#update(encode(before), action, target, 0.18);
  }
  parameters() {
    return structuredClone(this.#table);
  }
}
