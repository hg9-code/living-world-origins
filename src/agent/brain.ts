import type { Action, NPCObservation } from './protocol';

export type BeliefState = Readonly<{
  blocked: boolean;
  visibleCount: number;
  energyChange: number;
}>;
export class ObservationProcessor {
  process(current: NPCObservation, previous?: NPCObservation): BeliefState {
    return Object.freeze({
      blocked: current.touch.includes('blocked'),
      visibleCount: current.vision.length,
      energyChange:
        current.physiology.energy -
        (previous?.physiology.energy ?? current.physiology.energy),
    });
  }
}

// FIFO ring, with expiration measured in simulation ticks.
export class WorkingMemory {
  #slots: (NPCObservation | undefined)[] = [];
  #start = 0;
  #size = 0;
  constructor(
    private readonly capacity = 16,
    private readonly retention = 40,
  ) {
    if (
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > 1024 ||
      !Number.isSafeInteger(retention) ||
      retention < 1
    )
      throw new RangeError('Invalid memory bounds');
  }
  remember(o: NPCObservation) {
    while (
      this.#size &&
      (this.#size === this.capacity ||
        o.tick - this.#slots[this.#start]!.tick >= this.retention)
    ) {
      this.#slots[this.#start] = undefined;
      this.#start = (this.#start + 1) % this.capacity;
      this.#size--;
    }
    this.#slots[(this.#start + this.#size++) % this.capacity] = o;
  }
  entries() {
    return Array.from(
      { length: this.#size },
      (_, i) => this.#slots[(this.#start + i) % this.capacity]!,
    );
  }
  toJSON() {
    return this.entries();
  }
}

export class EpisodicMemory {
  #events: WorkingMemory;
  constructor(capacity = 32) {
    this.#events = new WorkingMemory(capacity, Number.MAX_SAFE_INTEGER);
  }
  record(o: NPCObservation) {
    if (o.touch.includes('blocked') || o.touch.includes('interaction'))
      this.#events.remember(o);
  }
  entries() {
    return this.#events.entries();
  }
  toJSON() {
    return this.entries();
  }
}

// Temporary exploratory reflex. No reward, location or model parameters.
export class ActionSelector {
  select(o: NPCObservation, belief: BeliefState): Action {
    if (belief.blocked) return 'right';
    return o.tick % 53 === 52 ? 'left' : 'move';
  }
}

export class NPCBrain {
  #recent: WorkingMemory;
  #episodes: EpisodicMemory;
  #processor = new ObservationProcessor();
  #selector = new ActionSelector();
  #previous?: NPCObservation;
  #belief?: BeliefState;
  constructor(capacity = 16, retention = 40, episodes = 32) {
    this.#recent = new WorkingMemory(capacity, retention);
    this.#episodes = new EpisodicMemory(episodes);
  }
  receive(o: NPCObservation) {
    this.#belief = this.#processor.process(o, this.#previous);
    this.#recent.remember(o);
    this.#episodes.record(o);
    this.#previous = o;
  }
  propose(): Action {
    if (!this.#previous || !this.#belief)
      throw new Error('Missing observation');
    return this.#selector.select(this.#previous, this.#belief);
  }
  serialize() {
    return JSON.stringify({
      version: 1,
      recent: this.#recent,
      episodes: this.#episodes,
      belief: this.#belief,
    });
  }
}
