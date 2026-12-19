import { requireWebCrypto } from '../webcrypto';
import { MultiAgentEnvironment } from '../social/environment';
import { ObservationalLearner } from '../social/learner';
import { controller } from '../rl/evaluator';
import { random, type Choice, type Controller, type Table } from '../rl/policy';
import { RLTrainer, settings } from '../rl/trainer';
import { checkpoint, save } from '../rl/checkpoint';
import { Replay, pack, unpack, width } from './codec';
import { decode, evaluate } from './models';
import {
  pinned,
  validate,
  type Envelope,
  type Progress,
  type Frame,
  type Role,
  type Jobs,
} from './protocol';
import demo from '../social/demo.json?raw';

export function simulate(seed: number, rounds: number) {
  const env = new MultiAgentEnvironment(seed, {
    humans: 4,
    animals: 4,
    profiles: Array.from({ length: 4 }, () => ({ policy: 'social' })),
  });
  for (let i = 0; i < rounds && env.getActiveAgents().length; i++) env.step();
  return env.serializeState();
}
class Simulation {
  env!: MultiAgentEnvironment;
  replay!: Replay;
  frame(): Frame {
    const view = this.env.view(),
      senses = new Float64Array(4 * width),
      active: number[] = [];
    for (let i = 0; i < 4; i++) {
      senses.set(pack(this.env.observe('a' + i)), i * width);
      if (view.bodies[i].active) active.push(i);
    }
    return {
      round: this.env.round,
      view,
      active,
      senses,
      replay: this.replay.stats(),
    };
  }
  open({ seed, capacity }: Jobs['open'][0]) {
    this.env = new MultiAgentEnvironment(seed, {
      humans: 4,
      animals: 4,
      horizon: 180,
    });
    this.replay = new Replay(capacity);
    return this.frame();
  }
  step({ round, actions, epoch }: Jobs['step'][0]) {
    if (this.env.round !== round) throw Error('Stale round');
    const input: Record<string, Choice> = {};
    const before = actions.map((act, i) => {
      const id = 'a' + i;
      if (!!act !== this.env.getAgentStatus(id).active)
        throw Error('Missing or inactive agent');
      if (act) input[id] = act;
      return this.env.observe(id);
    });
    this.env.step(input);
    actions.forEach((act, i) => {
      if (!act) return;
      const id = 'a' + i,
        after = this.env.observe(id);
      const ended = after.physiology.health <= 0;
      this.replay.append(
        i,
        epoch,
        before[i],
        act,
        this.env.getAgentReward(id),
        after,
        ended,
        !ended && this.env.round === 180,
      );
    });
    return this.frame();
  }
}
class Inference {
  private policies: Controller[] = [];
  private base = '';
  async load({ checkpoint, approval }: Jobs['load'][0]) {
    const { id, model } = await decode(checkpoint);
    if (id !== approval) throw Error('Approval mismatch');
    if (id === pinned) this.base = checkpoint;
    else if (!this.base || !(await evaluate(checkpoint, this.base)).passed)
      throw Error('Unapproved policy');
    const tables: Table[] = JSON.parse(demo).tables;
    this.policies = [
      ...tables.map((table, i): Controller => {
        const agent = new ObservationalLearner(table),
          rng = random(91 + i);
        return { act: (o) => agent.choose(o, rng, 0.05) };
      }),
      controller('trained', model.table, 500),
      controller('reflex', model.table, 501),
    ];
    return id;
  }
  infer({ ids, senses }: Jobs['infer'][0]) {
    if (!this.policies.length) throw Error('Model not loaded');
    return ids.map((id, i) =>
      this.policies[id].act(
        unpack(senses.subarray(i * width, (i + 1) * width)),
      ),
    );
  }
}
export class TrainingSession {
  private trainer = new RLTrainer();
  private stage: Progress['stage'] = 'idle';
  private loss = 0;
  progress(): Progress {
    const t = this.trainer;
    return {
      stage: this.stage,
      episode: t.episode,
      steps: t.steps,
      loss: this.loss,
      bytes: Object.keys(t.table).length * 9 * 8,
    };
  }
  start(seed: number) {
    if (this.stage === 'running' || this.stage === 'paused')
      throw Error('Stop first');
    this.trainer = new RLTrainer({ ...settings, seed });
    this.stage = 'running';
    this.loss = 0;
    return this.progress();
  }
  control(kind: 'pause' | 'resume' | 'stop') {
    if (
      (kind === 'pause' && this.stage !== 'running') ||
      (kind === 'resume' && this.stage !== 'paused')
    )
      throw Error('Invalid state');
    this.stage =
      kind === 'pause' ? 'paused' : kind === 'resume' ? 'running' : 'stopped';
    return this.progress();
  }
  train({ episodes, ms }: Jobs['train'][0]) {
    if (this.stage !== 'running') throw Error('Inactive training');
    const end = performance.now() + ms;
    for (let i = 0; i < episodes; i++) {
      const metric = this.trainer.trainOne();
      this.loss = metric.loss;
      if (this.trainer.episode >= this.trainer.config.episodes) {
        this.stage = 'complete';
        break;
      }
      if (performance.now() >= end) break;
    }
    return this.progress();
  }
  async save() {
    if (!this.trainer.episode) throw Error('No progress');
    // Unreviewed scores are placeholders. Review always reruns held-out rollouts.
    return save(checkpoint(this.trainer, [0, 0, 0, 0]));
  }
  async restore(text: string) {
    const { model: m } = await decode(text);
    if (
      m.config.episodes !== settings.episodes ||
      m.config.gamma !== settings.gamma ||
      m.config.alpha !== settings.alpha
    )
      throw Error('Unsupported training schedule');
    this.trainer = new RLTrainer(m.config, m.table, m.episode, m.steps);
    this.stage = m.episode === m.config.episodes ? 'complete' : 'paused';
    this.loss = 0;
    return this.progress();
  }
}
export function runtime(role: Role) {
  const sim = role === 'simulation' ? new Simulation() : null;
  const policy = role === 'inference' ? new Inference() : null;
  const session = role === 'training' ? new TrainingSession() : null;
  const handlers: {
    [K in keyof Jobs]: (input: Jobs[K][0]) => Jobs[K][1] | Promise<Jobs[K][1]>;
  } = {
    ping: () => {
      requireWebCrypto();
      return true;
    },
    probe: (v) => v,
    simulate: (v) => simulate(v.seed, v.rounds),
    open: (v) => sim!.open(v),
    step: (v) => sim!.step(v),
    snapshot: () => sim!.env.serializeState(),
    batch: (n) => sim!.replay.batch(n),
    load: (v) => policy!.load(v),
    infer: (v) => policy!.infer(v),
    start: (v) => session!.start(v),
    pause: () => session!.control('pause'),
    resume: () => session!.control('resume'),
    stop: () => session!.control('stop'),
    train: (v) => session!.train(v),
    checkpoint: () => session!.save(),
    restore: (v) => session!.restore(v),
    evaluate: (v) => evaluate(v.candidate, v.incumbent),
    // Terrain patches run in src/biosphere/terrain-worker.ts, never here.
    patch: () => {
      throw Error('Terrain jobs need the terrain worker');
    },
    props: () => {
      throw Error('Terrain jobs need the terrain worker');
    },
  };
  return async (request: Envelope): Promise<Envelope> => {
    validate(request, role, true);
    const start = performance.now();
    try {
      const payload = await handlers[request.kind](request.payload as never);
      const reply: Envelope = {
        ...request,
        type: 'result',
        payload,
        ms: performance.now() - start,
      };
      validate(reply, role, false);
      return reply;
    } catch (error) {
      return {
        ...request,
        type: 'error',
        payload: String(error).slice(0, 240),
        ms: performance.now() - start,
      };
    }
  };
}
