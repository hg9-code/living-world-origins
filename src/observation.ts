import type { AgentObservation, ObservedShape } from './contracts';
/** Explicitly takes only pre-filtered visible features; never takes World or entity registry. */
export function makeObservation(tick: number, thirst: number, hunger: number, visible: readonly ObservedShape[]): AgentObservation {
  return Object.freeze({ tick, thirst, hunger, visual: visible.map(v => Object.freeze({ ...v, colourFeatures: Object.freeze([...v.colourFeatures]) })), soundLevels: Object.freeze([] as number[]), touch: false });
}
