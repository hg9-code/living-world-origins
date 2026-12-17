import { type Task } from '../simulation/survival';
import { EpisodeManager, seedFor } from './episode';
import {
  choices,
  RLPolicy,
  Encoder,
  empty,
  random,
  type Table,
} from './policy';
export const settings = { alpha: 0.1, gamma: 0.94, seed: 713, episodes: 12000 };
export type Settings = typeof settings;
export function curriculum(index: number): Task {
  if (index < 1500) return 'water';
  if (index < 3000) return 'food';
  if (index < 4500) return 'rocks';
  return (['water', 'food', 'rocks', 'both', 'both', 'both'] as const)[
    index % 6
  ];
}
export class RLTrainer {
  manager = new EpisodeManager();
  constructor(
    readonly config = settings,
    readonly table: Table = {},
    public episode = 0,
    public steps = 0,
  ) {}
  trainOne(task = curriculum(this.episode)) {
    const { alpha, gamma, seed, episodes } = this.config;
    const index = this.episode;
    const rng = random(seed + index);
    const epsilon = Math.max(0.08, 0.55 - (0.5 * index) / episodes);
    const policy = new RLPolicy(this.table, rng);
    const encoder = new Encoder();
    let key = '',
      explored = 0,
      loss = 0;
    const result = this.manager.run(
      seedFor('train', index),
      task,
      {
        act: (o) => {
          if (!key) key = encoder.encode(o);
          if (rng() < epsilon) {
            explored++;
            return choices[Math.floor(rng() * choices.length)];
          }
          return choices[policy.choose(key)];
        },
      },
      'q1-' + index,
      index,
      (t) => {
        const next = encoder.encode(t.nextObservation);
        const row = (this.table[key] ??= Array(choices.length).fill(0));
        const i = choices.indexOf(t.action);
        const target =
          t.reward +
          (t.terminated ? 0 : gamma * Math.max(...(this.table[next] ?? empty)));
        const delta = target - row[i];
        row[i] += alpha * (1 - (0.85 * index) / episodes) * delta;
        loss += delta * delta;
        key = next;
        this.steps++;
      },
    );
    this.episode++;
    const { inference, ...metrics } = result;
    return {
      ...metrics,
      episode: this.episode,
      trainingStep: this.steps,
      explored,
      epsilon,
      loss: loss / result.steps,
      success: result.outcome === 'success',
    };
  }
}
