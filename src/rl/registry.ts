import { PolicyValidator, type ModelCheckpoint } from './checkpoint';
import { PolicyEvaluator } from './evaluator';

// Explicit supervisor operation. Stored checkpoints and returned copies never alias.
export class PolicyRegistry {
  #history: ModelCheckpoint[] = [];
  current() {
    return structuredClone(this.#history.at(-1));
  }
  promote(model: ModelCheckpoint) {
    PolicyValidator.check(model);
    const evaluator = new PolicyEvaluator();
    const candidate = evaluator.evaluate(
      model.table,
      'trained',
      'validation',
    ).results;
    const baseline = evaluator.evaluate({}, 'reflex', 'validation').results;
    const previous = this.current();
    const prior =
      previous &&
      evaluator.evaluate(previous.table, 'trained', 'validation').results;
    if (
      candidate.some(
        (r, i) =>
          r.violations ||
          r.success < baseline[i].success ||
          r.success < (prior?.[i].success ?? 0),
      ) ||
      !candidate.some((r, i) => r.success > baseline[i].success)
    )
      throw new Error('Failed validation');
    this.#history.push(structuredClone(model));
    if (this.#history.length > 8) this.#history.shift();
  }
  rollback() {
    if (this.#history.length < 2) throw new Error('No previous policy');
    this.#history.pop();
    return this.current();
  }
}
