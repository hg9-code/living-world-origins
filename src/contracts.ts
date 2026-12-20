import type { Action } from './agent/protocol';
/** Agent-visible DTOs only. Hidden world truth must never be passed to a policy. */
export type ObservedShape = Readonly<{
  bearingRadians: number;
  relativeDistanceBand: 0 | 1 | 2;
  colourFeatures: readonly number[];
  movement: number;
}>;
export type AgentObservation = Readonly<{
  tick: number;
  thirst: number;
  hunger: number;
  visual: readonly ObservedShape[];
  soundLevels: readonly number[];
  touch: boolean;
}>;
export type ProposedAction = Readonly<{
  kind: Action | 'drink' | 'consume' | 'harvest' | 'eat' | 'shield' | 'attack' | 'hunt';
  targetId?: string;
}>;
export type Policy = (observation: AgentObservation) => ProposedAction;
