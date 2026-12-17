import { controller } from '../rl/evaluator';
import { random, type Table } from '../rl/policy';
import { MultiAgentEnvironment } from './environment';
import { ObservationalLearner } from './learner';

export const conditions = [
  'independent',
  'trained',
  'random',
  'blocked',
  'novel',
] as const;
export type Condition = (typeof conditions)[number];
export const design = {
  version: 1,
  policy: 'social-q1',
  teacher: 'Q1-713-7500',
  runs: 12,
  lessons: 12,
  frames: 10,
  practice: 12,
  tests: 60,
  limit: 24,
  seeds: {
    lesson: 410000000,
    practice: 420000000,
    test: 430000000,
    transfer: 440000000,
  },
};
export type Student = {
  condition: Condition;
  run: number;
  table: Table;
  visible: number;
  examples: number;
  training: boolean[];
  violations: number;
};
export class SocialExperienceEvaluator {
  // A new individual observes the demo through its own witness channel.
  demonstrate(
    teacher: Table,
    condition: Condition,
    seed: number,
    table: Table,
  ) {
    const env = new MultiAgentEnvironment(seed, {
      humans: 2,
      scene:
        condition === 'blocked'
          ? 'blocked'
          : condition === 'novel'
            ? 'novel'
            : 'lesson',
    });
    const actor = controller(
      condition === 'random' ? 'random' : 'trained',
      teacher,
      seed,
    );
    const student = new ObservationalLearner(table);
    let visible = 0,
      examples = 0;
    for (let i = 0; i < design.frames; i++) {
      env.step({ a0: actor.act(env.observe('a0')), a1: 'stop' });
      const frame = env.observe('a1').witness;
      visible += frame.actors.length;
      examples += student.witness(frame);
    }
    return {
      table: student.parameters(),
      examples,
      visible,
      violations: env.metrics().violations,
    };
  }
  trial(
    learner: ObservationalLearner,
    seed: number,
    training: boolean,
    transfer = false,
  ) {
    const env = new MultiAgentEnvironment(seed, {
      humans: 1,
      scene: transfer ? 'transfer' : 'practice',
    });
    const rng = random(seed ^ 0x234567);
    let water = 0,
      food = 0,
      reward = 0;
    while (env.round < design.limit && env.getActiveAgents().length) {
      const before = env.observe('a0');
      const action = learner.choose(before, rng, training ? 0.3 : 0.05);
      env.step({ a0: action });
      const after = env.observe('a0'),
        r = env.getAgentReward('a0');
      reward += r;
      if (after.physiology.hunger < before.physiology.hunger) food = env.round;
      if (after.physiology.thirst < before.physiology.thirst) water = env.round;
      const done = !!(food || water) || after.physiology.health <= 0;
      if (training) learner.reinforce(before, action, r, after, done);
      if (done) break;
    }
    return {
      success: !!(water || food),
      water,
      food,
      reward,
      seconds: env.observe('a0').tick / 20,
      violations: env.metrics().violations,
    };
  }
  train(teacher: Table, condition: Condition, run: number): Student {
    let table: Table = {},
      visible = 0,
      examples = 0,
      violations = 0;
    if (condition !== 'independent')
      for (let i = 0; i < design.lessons; i++) {
        const demo = this.demonstrate(
          teacher,
          condition,
          design.seeds.lesson + run * 100 + i,
          table,
        );
        visible += demo.visible;
        examples += demo.examples;
        table = demo.table;
        violations += demo.violations;
      }
    const learner = new ObservationalLearner(table);
    const training = Array.from({ length: design.practice }, (_, i) => {
      const t = this.trial(
        learner,
        design.seeds.practice + run * 100 + i,
        true,
      );
      violations += t.violations;
      return t.success;
    });
    return {
      condition,
      run,
      table: learner.parameters(),
      training,
      visible,
      examples,
      violations,
    };
  }
  evaluate(s: Student, transfer: boolean, n = design.tests) {
    const trials = Array.from({ length: n }, (_, i) =>
      this.trial(
        new ObservationalLearner(s.table),
        (transfer ? design.seeds.transfer : design.seeds.test) + i,
        false,
        transfer,
      ),
    );
    const water = trials.map((t) => t.water).filter(Boolean),
      food = trials.map((t) => t.food).filter(Boolean);
    return {
      condition: s.condition,
      run: s.run,
      transfer,
      n,
      success: mean(trials.map((t) => Number(t.success))),
      water: water.length / (n / 2),
      food: food.length / (n / 2),
      waterSteps: water.length ? mean(water) : null,
      foodSteps: food.length ? mean(food) : null,
      seconds: mean(trials.map((t) => t.seconds)),
      reward: mean(trials.map((t) => t.reward)),
      violations: trials.reduce((sum, t) => sum + t.violations, 0),
      visible: s.visible,
      examples: s.examples,
      firstSuccess: s.training.indexOf(true) + 1 || null,
      early: mean(s.training.slice(0, 6).map(Number)),
      late: mean(s.training.slice(6).map(Number)),
    };
  }
}
function mean(v: number[]) {
  return v.reduce((a, b) => a + b, 0) / v.length;
}
export function summarize(
  rows: ReturnType<SocialExperienceEvaluator['evaluate']>[],
) {
  function stats(values: number[]) {
    if (!values.length) return null;
    const avg = mean(values);
    return {
      n: values.length,
      mean: avg,
      sd: Math.sqrt(mean(values.map((v) => (v - avg) ** 2))),
    };
  }
  return [false, true].flatMap((transfer) =>
    conditions.map((condition) => {
      const group = rows.filter(
        (r) => r.transfer === transfer && r.condition === condition,
      );
      const results = Object.fromEntries(
        (
          [
            'success',
            'water',
            'food',
            'waterSteps',
            'foodSteps',
            'seconds',
            'reward',
            'visible',
            'examples',
            'early',
            'late',
            'firstSuccess',
          ] as const
        ).map((k) => [
          k,
          stats(group.flatMap((r) => (r[k] === null ? [] : [r[k]]))),
        ]),
      );
      const gain = stats(
        group.map(
          (r) =>
            r.success -
            rows.find(
              (a) =>
                a.run === r.run &&
                a.condition === 'independent' &&
                a.transfer === transfer,
            )!.success,
        ),
      );
      return {
        condition,
        transfer,
        ...results,
        gain,
        violations: group.reduce((n, r) => n + r.violations, 0),
      };
    }),
  );
}

// Secondary, simultaneous field trials. Rotate spawn assignments across methods.
export function fieldTrial(students: Student[], run: number) {
  const group = conditions.map((condition) =>
    students.find((s) => s.run === run && s.condition === condition)!,
  );
  const env = new MultiAgentEnvironment(450001000 + run, {
    humans: group.length,
    animals: 3,
    horizon: 160,
  });
  const people = group.map((_, i) => {
    const s = group[(i + run) % group.length];
    return {
      id: 'a' + i,
      condition: s.condition,
      learner: new ObservationalLearner(s.table),
      rng: random(780000 + i + run * 100),
      water: 0,
      food: 0,
    };
  });
  while (env.getActiveAgents().length) {
    const active = env.getActiveAgents();
    const actions = Object.fromEntries(
      people
        .filter((p) => active.includes(p.id))
        .map((p) => [p.id, p.learner.choose(env.observe(p.id), p.rng, 0.05)]),
    );
    const before = people.map((p) => env.observe(p.id).physiology);
    env.step(actions);
    people.forEach((p, i) => {
      const next = env.observe(p.id).physiology;
      if (next.thirst < before[i].thirst && !p.water) p.water = env.round;
      if (next.hunger < before[i].hunger && !p.food) p.food = env.round;
    });
  }
  return {
    seed: 450001000 + run,
    metrics: env.metrics(),
    people: people.map(({ condition, id, food, water }) => ({
      condition,
      id,
      food,
      water,
      seconds: env.observe(id).tick / 20,
      alive: env.observe(id).physiology.health > 0,
    })),
  };
}
