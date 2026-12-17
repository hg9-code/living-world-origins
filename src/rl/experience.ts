import type { Survival } from '../simulation/survival';
import { choices } from './policy';
export type Transition = ReturnType<Survival['step']> & {
  schema: 1;
  tick: number;
  policyVersion: string;
  episode: number;
};
export type ExperienceBatch = {
  schema: 1;
  transitions: readonly Transition[];
  policyHash: string;
};
export class ExperienceBuffer {
  #items: Transition[] = [];
  #cursor = 0;
  constructor(private capacity = 256) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 65536)
      throw new RangeError('Capacity');
  }
  push(t: Transition) {
    if (
      t.schema !== 1 ||
      !choices.includes(t.action) ||
      !Number.isFinite(t.reward) ||
      t.tick !== t.observation.tick ||
      t.nextObservation.tick <= t.tick ||
      (t.terminated && t.truncated)
    )
      throw new Error('Transition');
    for (const o of [t.observation, t.nextObservation]) {
      if (
        o.version !== 1 ||
        o.vision.length > 12 ||
        o.hearing.length > 8 ||
        o.touch.length > 2 ||
        o.vision.some(
          (f) =>
            ![f.angularSize, f.bearing, f.hue, f.distanceBand].every(
              Number.isFinite,
            ),
        ) ||
        o.hearing.some(
          (f) => ![f.intensity, f.bearing].every(Number.isFinite),
        ) ||
        ![
          'hunger',
          'thirst',
          'fatigue',
          'temperature',
          'energy',
          'health',
        ].every((k) =>
          Number.isFinite(o.physiology[k as keyof typeof o.physiology]),
        ) ||
        !Number.isFinite(o.proprioception.speed) ||
        !Number.isFinite(o.proprioception.orientation) ||
        ![-1, 0, 1].includes(o.proprioception.direction) ||
        typeof o.proprioception.balanced !== 'boolean' ||
        !o.touch.every((c) => ['blocked', 'ground', 'interaction'].includes(c))
      )
        throw new Error('Observation');
    }
    this.#items[this.#cursor] = t;
    this.#cursor = (this.#cursor + 1) % this.capacity;
  }
  entries() {
    return this.#items
      .slice(this.#cursor)
      .concat(this.#items.slice(0, this.#cursor));
  }
}
export class ExperienceCollector {
  constructor(readonly buffer = new ExperienceBuffer()) {}
  record(
    step: ReturnType<Survival['step']>,
    episode: number,
    policyVersion: string,
  ) {
    const t = {
      ...step,
      schema: 1 as const,
      tick: step.observation.tick,
      episode,
      policyVersion,
    };
    this.buffer.push(t);
    return t;
  }
}
