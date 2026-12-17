import { NPCBrain } from '../agent/brain';
import { tasks, type Task } from '../simulation/survival';
import { EpisodeManager, seedFor } from './episode';
import {
  choices,
  random,
  RLPolicy,
  type Table,
  type Controller,
} from './policy';
export type Method = 'phase02' | 'random' | 'reflex' | 'trained';
export function controller(
  method: Method,
  table: Table,
  seed: number,
): Controller {
  if (method === 'phase02') {
    const brain = new NPCBrain();
    return {
      act: (o) => {
        brain.receive(o);
        const action = brain.propose();
        if (action !== 'move' && action !== 'left' && action !== 'right')
          throw new Error('Unsupported Phase 02 reflex');
        return action;
      },
    };
  }
  const rng = random(seed ^ 0x772354);
  if (method === 'trained') return new RLPolicy(table, rng, 0.05);
  if (method === 'random')
    return { act: () => choices[Math.floor(rng() * choices.length)] };
  // Non-learning comparator tries both interactions near a large shape.
  let attempt = 0;
  return {
    act: (o) => {
      if (o.touch.includes('blocked')) return 'right';
      if (o.vision[0]?.angularSize >= 0.9 && attempt < 2)
        return attempt++ === 0 ? 'drink' : 'consume';
      attempt = 0;
      const shape = o.vision[0];
      return !shape
        ? 'left'
        : shape.bearing > 0.4
          ? 'left'
          : shape.bearing < -0.4
            ? 'right'
            : 'move';
    },
  };
}
function stats(xs: number[]) {
  if (!xs.length) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return {
    mean,
    sd: Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length),
  };
}
export class PolicyEvaluator {
  evaluate(
    table: Table,
    method: Method,
    split: 'validation' | 'test',
    n = 100,
    scenarios: readonly Task[] = tasks,
  ) {
    const manager = new EpisodeManager();
    let ms = 0,
      count = 0;
    const results = scenarios.map((task) => {
      const rows = Array.from({ length: n }, (_, i) => {
        const seed = seedFor(split, i);
        const row = manager.run(
          seed,
          task,
          controller(method, table, seed),
          method,
          i,
        );
        ms += row.inference;
        count += row.steps;
        return row;
      });
      const successes = rows.filter((r) => r.outcome === 'success').length;
      const water = rows.map((r) => r.water).filter(Boolean),
        food = rows.map((r) => r.food).filter(Boolean);
      return {
        task,
        n,
        misses: stats(rows.map((r) => r.misses)),
        successes,
        success: successes / n,
        water: water.length / n,
        food: food.length / n,
        waterSteps: stats(water),
        foodSteps: stats(food),
        reward: stats(rows.map((r) => r.reward))!,
        seconds: stats(rows.map((r) => r.seconds))!,
        blocked: stats(rows.map((r) => r.blocked))!,
        failures: rows.filter((r) => r.outcome === 'failure').length,
        violations: rows.reduce((s, r) => s + r.violations, 0),
      };
    });
    return { method, results, inferenceUs: (1000 * ms) / count };
  }
}
