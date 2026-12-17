import { calls, type SocialFrame, type Act } from './protocol';
import type { Choice } from '../rl/policy';

// Optional personal action selector. A call has no assigned meaning and
// an apparent handoff earns no special reward. Choice zero defers to S1.
const options = ['delegate', 'yield', ...calls] as const;
const state = (o: SocialFrame) =>
  [
    Number(o.neighbors.length > 0),
    o.witness.pulses[0]?.tone ?? 0,
    Number((o.vision[0]?.angularSize ?? 0) > 0.9),
  ].join('/');
export class ExchangePolicy {
  #rows: Record<string, number[]> = {};
  #values(o: SocialFrame) {
    return this.#rows[state(o)] ?? Array(options.length).fill(0);
  }
  choose(o: SocialFrame, base: Choice, rng: () => number): Act {
    const row = this.#values(o);
    // Explore all seven options. Use the existing motor policy for ties.
    const i =
      rng() < 0.25
        ? Math.floor(rng() * options.length)
        : row.indexOf(Math.max(...row));
    const selected = options[i];
    return selected === 'delegate' ? base : selected;
  }
  update(before: SocialFrame, action: Act, after: SocialFrame, reward: number) {
    const i = Math.max(
      0,
      options.findIndex((option) => option === action),
    );
    const row = this.#values(before);
    const target =
      reward +
      (after.physiology.health > 0
        ? 0.94 * Math.max(...this.#values(after))
        : 0);
    row[i] += 0.15 * (target - row[i]);
    this.#rows[state(before)] = row;
  }
  snapshot() {
    return structuredClone(this.#rows);
  }
}
