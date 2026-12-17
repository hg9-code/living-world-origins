import type { NPCObservation } from '../agent/protocol';
export const weights = {
  recovery: 8,
  health: 3,
  time: 0.035,
  collision: 0.12,
  waste: 0.06,
};
export class RewardCalculator {
  constructor(private w = weights) {}
  calculate(a: NPCObservation, b: NPCObservation) {
    const p = a.physiology,
      q = b.physiology;
    const components = {
      recovery: this.w.recovery * (p.thirst - q.thirst + p.hunger - q.hunger),
      health: this.w.health * (q.health - p.health),
      time: -this.w.time,
      collision: b.touch.includes('blocked') ? -this.w.collision : 0,
      effort: -this.w.waste * Math.max(0, p.energy - q.energy),
    };
    return {
      components,
      reward: Object.values(components).reduce((a, b) => a + b, 0),
    };
  }
}
