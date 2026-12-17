import { PolicyValidator, type ModelCheckpoint } from '../rl/checkpoint';
import { PolicyEvaluator } from '../rl/evaluator';
import { pinned, type Review, type Scores } from './protocol';
export type ModelStatus =
  'candidate' | 'evaluating' | 'approved' | 'rejected' | 'archived';
export type Entry = {
  id: string;
  model: ModelCheckpoint;
  checkpoint: string;
  status: ModelStatus;
  review?: Review;
};
export async function decode(checkpoint: string) {
  const model = await PolicyValidator.load(checkpoint);
  const id: string = JSON.parse(checkpoint).sha256;
  return { id, model, checkpoint };
}
function score(model: ModelCheckpoint, bytes: number): Scores {
  const { results, inferenceUs } = new PolicyEvaluator().evaluate(
    model.table,
    'trained',
    'validation',
    100,
  );
  return {
    bytes,
    latency: inferenceUs,
    success: results.map((r) => r.success),
    water: results.map((r) => r.water),
    food: results.map((r) => r.food),
    seconds: results.map((r) => r.seconds.mean),
    violations: results.reduce((a, r) => a + r.violations, 0),
  };
}
export function passes(c: Scores, b: Scores) {
  return (
    c.bytes <= 500000 &&
    c.violations === 0 &&
    c.latency <= Math.max(100, 5 * b.latency) &&
    c.success.every(
      (v, i) =>
        v >= b.success[i] && c.water[i] >= b.water[i] && c.food[i] >= b.food[i],
    ) &&
    c.success.some((v, i) => v > b.success[i])
  );
}
export async function evaluate(
  candidate: string,
  incumbent: string,
): Promise<Review> {
  const c = await decode(candidate),
    b = await decode(incumbent);
  const next = score(c.model, candidate.length),
    prior = score(b.model, incumbent.length);
  return {
    candidate: next,
    incumbent: prior,
    passed: passes(next, prior),
    hash: c.id,
    against: b.id,
  };
}
export interface ModelEvaluator {
  evaluate(candidate: string, incumbent: string): Promise<Review>;
}
export class ModelRegistry {
  #entries: Entry[] = [];
  get active() {
    return structuredClone(this.#entries.find((e) => e.status === 'approved'));
  }
  status(id: string) {
    return this.#entries.find((e) => e.id === id)?.status;
  }
  get history() {
    return structuredClone(this.#entries);
  }
  async bootstrap(text: string) {
    const e = await decode(text);
    if (e.id !== pinned || this.#entries.length) throw Error('Unapproved base');
    this.#entries.push({ ...e, status: 'approved' });
  }
  async submit(text: string) {
    const e = await decode(text);
    if (this.#entries.some((v) => v.id === e.id))
      throw Error('Duplicate version');
    if (this.#entries.length >= 8) {
      const i = this.#entries.findIndex(
        (v) =>
          v.id !== pinned &&
          ['archived', 'rejected', 'candidate'].includes(v.status),
      );
      if (i < 0) throw Error('Registry full');
      this.#entries.splice(i, 1);
    }
    this.#entries.push({ ...e, status: 'candidate' });
    return e.id;
  }
  async review(id: string, evaluator: ModelEvaluator) {
    const c = this.#entries.find((e) => e.id === id),
      b = this.active;
    if (!c || !b || c.status !== 'candidate') throw Error('Missing candidate');
    c.status = 'evaluating';
    try {
      const report = await evaluator.evaluate(c.checkpoint, b.checkpoint);
      if (
        report.hash !== id ||
        report.against !== b.id ||
        this.active?.id !== b.id ||
        !report.passed ||
        !passes(report.candidate, report.incumbent)
      ) {
        c.status = 'rejected';
      } else c.status = 'candidate';
      c.review = structuredClone(report);
      return c.status === 'candidate';
    } catch (error) {
      c.status = 'rejected';
      throw error;
    }
  }
  approve(id: string) {
    const candidate = this.#entries.find((e) => e.id === id),
      old = this.#entries.find((e) => e.status === 'approved');
    if (
      !old ||
      candidate?.status !== 'candidate' ||
      !candidate.review?.passed ||
      candidate.review.against !== old.id
    )
      throw Error('Review required');
    old.status = 'archived';
    candidate.status = 'approved';
    this.#entries = this.#entries
      .filter((e) => e !== candidate)
      .concat(candidate);
  }
  rollback() {
    const prior = this.#entries
      .slice()
      .reverse()
      .find((e) => e.status === 'archived');
    if (!prior) throw Error('No rollback');
    this.#entries.find((e) => e.status === 'approved')!.status = 'archived';
    prior.status = 'approved';
    this.#entries = this.#entries.filter((e) => e !== prior).concat(prior);
  }
}
