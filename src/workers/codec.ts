import type { NPCObservation } from '../agent/protocol';
import { choices, type Choice } from '../rl/policy';

// Fixed, zero-padded sensory projection. No extensible object fields cross the inference port.
export const width = 80;
const flag = (v: number) => v === 0 || v === 1;
export function pack(o: NPCObservation) {
  if (o.version !== 1 || o.vision.length > 12 || o.hearing.length > 8)
    throw Error('Observation schema');
  const p = o.physiology,
    b = o.proprioception;
  const row = new Float64Array(width);
  row.set([
    o.tick,
    o.sampledAt,
    p.hunger,
    p.thirst,
    p.energy,
    p.fatigue,
    p.health,
    p.temperature,
    b.orientation,
    b.speed,
    b.direction,
    +b.balanced,
    +o.touch.includes('blocked'),
    +o.touch.includes('interaction'),
    o.vision.length,
    o.hearing.length,
  ]);
  o.vision.forEach((v, i) =>
    row.set([v.bearing, v.distanceBand, v.angularSize, v.hue], 16 + 4 * i),
  );
  o.hearing.forEach((v, i) => row.set([v.bearing, v.intensity], 64 + 2 * i));
  return row;
}
export function unpack(r: Float64Array): NPCObservation {
  if (r.length !== width || !r.every(Number.isFinite))
    throw Error('Sensory dimensions');
  const [
    tick,
    sampledAt,
    hunger,
    thirst,
    energy,
    fatigue,
    health,
    temperature,
    orientation,
    speed,
    direction,
    balanced,
    blocked,
    contact,
    n,
    m,
  ] = r;
  const unit = (x: number) => x >= 0 && x <= 1;
  const angle = (x: number) => Math.abs(x) <= Math.PI;
  if (
    ![tick, sampledAt, n, m].every((i) => Number.isSafeInteger(i) && i >= 0) ||
    sampledAt > tick ||
    n > 12 ||
    m > 8 ||
    ![hunger, thirst, energy, fatigue, health].every(unit) ||
    temperature < 0 ||
    temperature > 100 ||
    !angle(orientation) ||
    speed < 0 ||
    speed > 2 ||
    ![-1, 0, 1].includes(direction) ||
    ![balanced, blocked, contact].every(flag) ||
    r.subarray(16 + n * 4, 64).some(Boolean) ||
    r.subarray(64 + m * 2).some(Boolean)
  )
    throw Error('Sensory range');
  const vision = Array.from({ length: n }, (_, i) => {
    const [bearing, distanceBand, angularSize, hue] = r.subarray(16 + i * 4);
    if (
      !angle(bearing) ||
      ![0, 1, 2].includes(distanceBand) ||
      angularSize < 0 ||
      !angle(angularSize) ||
      !unit(hue)
    )
      throw Error('Vision');
    return {
      bearing,
      distanceBand: distanceBand as 0 | 1 | 2,
      angularSize,
      hue,
    };
  });
  const hearing = Array.from({ length: m }, (_, i) => {
    const [bearing, intensity] = r.subarray(64 + 2 * i);
    if (!angle(bearing) || !unit(intensity)) throw Error('Hearing');
    return { bearing, intensity };
  });
  return {
    version: 1,
    tick,
    sampledAt,
    physiology: { hunger, thirst, energy, fatigue, health, temperature },
    proprioception: {
      orientation,
      speed,
      direction: direction as -1 | 0 | 1,
      balanced: !!balanced,
    },
    touch: blocked
      ? ['ground', 'blocked']
      : contact
        ? ['ground', 'interaction']
        : ['ground'],
    vision,
    hearing,
  };
}

// One stream per NPC and model epoch. Terminal flags and both observations survive sampling.
export const stride = 2 * width + 7;
export class Replay {
  private rows: Float64Array;
  count = 0;
  evicted = 0;
  terminalEvictions = 0;
  sampledOut = 0;
  private head = 0;
  constructor(
    readonly capacity: number,
    readonly every = 1,
  ) {
    if (
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > 4096 ||
      !Number.isInteger(every) ||
      every < 1
    )
      throw Error('Replay limits');
    this.rows = new Float64Array(stride * capacity);
  }
  append(
    id: number,
    version: number,
    before: NPCObservation,
    action: Choice,
    reward: number,
    after: NPCObservation,
    terminated: boolean,
    truncated: boolean,
  ) {
    const a = pack(before),
      b = pack(after);
    unpack(a);
    unpack(b);
    if (
      !Number.isInteger(id) ||
      id < 0 ||
      id > 15 ||
      !Number.isSafeInteger(version) ||
      version < 1 ||
      !choices.includes(action) ||
      !Number.isFinite(reward) ||
      after.tick <= before.tick ||
      (terminated && truncated)
    )
      throw Error('Invalid transition');
    if (!terminated && !truncated && Math.floor(before.tick / 5) % this.every) {
      this.sampledOut++;
      return;
    }
    const offset = this.head * stride;
    if (this.count === this.capacity) {
      this.evicted++;
      if (this.rows[offset + 5] || this.rows[offset + 6])
        this.terminalEvictions++;
    } else this.count++;
    this.rows.set(
      [
        id,
        version,
        before.tick,
        choices.indexOf(action),
        reward,
        +terminated,
        +truncated,
      ],
      offset,
    );
    this.rows.set(a, offset + 7);
    this.rows.set(b, offset + 7 + width);
    this.head = (this.head + 1) % this.capacity;
  }
  batch(limit: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 256)
      throw Error('Batch size');
    const n = Math.min(limit, this.count),
      out = new Float64Array(n * stride);
    for (let i = 0; i < n; i++) {
      const offset =
        ((this.head + this.capacity - n + i) % this.capacity) * stride;
      out.set(this.rows.subarray(offset, offset + stride), i * stride);
    }
    return out;
  }
  stats() {
    return {
      bytes: this.rows.byteLength,
      count: this.count,
      evicted: this.evicted,
      terminalEvictions: this.terminalEvictions,
      sampledOut: this.sampledOut,
    };
  }
}
