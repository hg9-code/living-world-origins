/** Agent-visible DTOs only. Hidden world truth must never be passed to a policy. */
export type ObservedShape = Readonly<{ bearingRadians: number; relativeDistanceBand: 0 | 1 | 2; colourFeatures: readonly number[]; movement: number }>;
export type AgentObservation = Readonly<{ tick: number; thirst: number; hunger: number; visual: readonly ObservedShape[]; soundLevels: readonly number[]; touch: boolean }>;
export type ProposedAction = Readonly<{ kind: 'move' | 'rest' | 'consume' | 'retreat' | 'warn' | 'shield' | 'attack' | 'hunt'; targetId?: string }>;
export type TargetInfo = Readonly<{ material: 'plant' | 'animal' | 'unknown'; entityClass: 'flora' | 'fauna' | 'humanoid' | 'inanimate'; wouldIntentionallyHarm: boolean }>;
