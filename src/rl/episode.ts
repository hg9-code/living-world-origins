import { Survival, type Task } from '../simulation/survival';
import { ExperienceCollector, type Transition } from './experience';
import type { Controller } from './policy';
export function seedFor(split: 'train' | 'validation' | 'test', index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= 1e8)
    throw new RangeError('Seed index');
  return { train: 0, validation: 100000000, test: 200000000 }[split] + index;
}
export class EpisodeManager {
  readonly collector = new ExperienceCollector();
  run(
    seed: number,
    task: Task,
    policy: Controller,
    version: string,
    episode = 0,
    learn?: (t: Transition) => void,
  ) {
    const env = new Survival(seed, task);
    let steps = 0,
      reward = 0,
      water = 0,
      food = 0,
      misses = 0,
      blocked = 0,
      inference = 0;
    const components = {
      health: 0,
      recovery: 0,
      effort: 0,
      collision: 0,
      time: 0,
    };
    while (env.outcome === 'running') {
      const o = env.observe();
      const start = performance.now();
      const action = policy.act(o);
      inference += performance.now() - start;
      const t = this.collector.record(env.step(action), episode, version);
      steps++;
      reward += t.reward;
      for (const k of Object.keys(components) as (keyof typeof components)[])
        components[k] += t.components[k];
      const p = t.nextObservation.physiology;
      if (
        (action === 'drink' && p.thirst >= o.physiology.thirst) ||
        (action === 'consume' && p.hunger >= o.physiology.hunger)
      )
        misses++;
      if (p.thirst < o.physiology.thirst) water = steps;
      if (p.hunger < o.physiology.hunger) food = steps;
      if (t.nextObservation.touch.includes('blocked')) blocked++;
      learn?.(t);
    }
    return {
      seed,
      task,
      steps,
      reward,
      water,
      food,
      misses,
      blocked,
      inference,
      components,
      outcome: env.outcome,
      violations: env.violations,
      seconds: env.observe().tick / 20,
    };
  }
}
