import {
  actions,
  type Action,
  type Experience,
  type NPCObservation,
} from '../agent/protocol';
import { NPCBrain } from '../agent/brain';
import { validateAction } from '../safety';
import { SensoryManager } from './sensors';
import { generate, advance, configure, type Config, type World } from './world';

export interface Episode {
  reset(seed: number): NPCObservation;
  observe(): NPCObservation;
  step(action: Action): Experience;
  getReward(): number;
  isTerminated(): boolean;
  isTruncated(): boolean;
}
export function reward(before: NPCObservation, after: NPCObservation) {
  return after.physiology.health - before.physiology.health;
}
function checksum(payload: string) {
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++)
    hash = Math.imul(hash ^ payload.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
const supported = (a: unknown): a is Action =>
  typeof a === 'string' && actions.some((x) => x === a);

export class Environment implements Episode {
  #world!: World;
  #brain!: NPCBrain;
  #config: Config;
  #sensors = new SensoryManager();
  #current!: NPCObservation;
  #reward = 0;
  #history: Action[] = [];
  #audit: { tick: number; outcome: string }[] = [];
  constructor(seed = 0, options: Partial<Config> = {}) {
    this.#config = configure(options);
    this.reset(seed);
  }
  reset(seed: number) {
    this.#world = generate(seed);
    this.#brain = new NPCBrain();
    this.#history = [];
    this.#audit = [];
    this.#reward = 0;
    this.#current = this.#sensors.read(this.#world, this.#config);
    this.#brain.receive(this.#current);
    return this.observe();
  }
  get tick() {
    return this.#world.tick;
  }
  observe() {
    return this.#current;
  }
  getReward() {
    return this.#reward;
  }
  isTerminated() {
    return this.#current.physiology.health <= 0;
  }
  isTruncated() {
    return !this.isTerminated() && this.tick >= this.#config.horizon;
  }
  propose() {
    return this.#brain.propose();
  }
  memorySnapshot() {
    return this.#brain.serialize();
  }
  // Supervisor diagnostics only. Rejected requests never become experiences.
  audit() {
    return this.#audit.map((entry) => ({ ...entry }));
  }
  #record(outcome: string) {
    if (this.#audit.length === 64) this.#audit.shift();
    this.#audit.push({ tick: this.tick, outcome });
  }
  step(action: Action): Experience {
    if (this.isTerminated() || this.isTruncated())
      throw new Error('Episode ended');
    if (!supported(action) || !validateAction({ kind: action }).allowed) {
      this.#record('rejected');
      throw new TypeError('Invalid action');
    }
    const observation = this.#current;
    advance(this.#world, action, this.#config);
    this.#history.push(action);
    const nextObservation = this.#sensors.read(
      this.#world,
      this.#config,
      observation,
    );
    this.#current = nextObservation;
    this.#brain.receive(nextObservation);
    this.#reward = reward(observation, nextObservation);
    this.#record(
      nextObservation.touch.includes('blocked')
        ? 'blocked'
        : action === 'interact' &&
            !nextObservation.touch.includes('interaction')
          ? 'miss'
          : 'accepted',
    );
    return Object.freeze({
      version: 1,
      observation,
      action,
      nextObservation,
      reward: this.#reward,
      terminated: this.isTerminated(),
      truncated: this.isTruncated(),
    });
  }

  // Local replay checkpoint. The checksum detects corruption, not malicious authors.
  serializeState() {
    const payload = {
      schemaVersion: 1,
      contentVersion: 1,
      worldSeed: this.#world.seed,
      tick: this.tick,
      config: this.#config,
      actions: this.#history,
    };
    return JSON.stringify({
      ...payload,
      worldHash: checksum(JSON.stringify([payload, this.#world])),
    });
  }
  restoreState(snapshot: string) {
    if (typeof snapshot !== 'string' || snapshot.length > 150000)
      throw new Error('Invalid snapshot size');
    const data = JSON.parse(snapshot);
    if (
      !data ||
      typeof data.worldHash !== 'string' ||
      data.schemaVersion !== 1 ||
      data.contentVersion !== 1 ||
      !Array.isArray(data.actions) ||
      data.tick !== data.actions.length ||
      data.tick > 10000 ||
      !data.actions.every(supported)
    )
      throw new Error('Invalid snapshot');
    const candidate = new Environment(data.worldSeed, data.config);
    for (const action of data.actions) candidate.step(action);
    if (candidate.serializeState() !== snapshot)
      throw new Error('Snapshot mismatch');
    this.#world = candidate.#world;
    this.#config = candidate.#config;
    this.#current = candidate.#current;
    this.#brain = candidate.#brain;
    this.#history = candidate.#history;
    this.#reward = candidate.#reward;
    this.#audit = candidate.#audit;
    return this.observe();
  }
}
