export const actions = Object.freeze([
  'move',
  'left',
  'right',
  'stop',
  'rest',
  'observe',
  'interact',
  'retreat',
  'warn',
] as const);
export type Action = (typeof actions)[number];
export type Contact = 'ground' | 'blocked' | 'interaction';
export type Physiology = Readonly<{
  hunger: number;
  thirst: number;
  fatigue: number;
  energy: number;
  temperature: number;
  health: number;
}>;
export type Body = Readonly<{
  orientation: number;
  speed: number;
  direction: -1 | 0 | 1;
  balanced: boolean;
}>;
export type AudioFeature = Readonly<{ bearing: number; intensity: number }>;
export type VisualFeature = Readonly<{
  bearing: number;
  distanceBand: 0 | 1 | 2;
  angularSize: number;
  hue: number;
}>;
export type NPCObservation = Readonly<{
  version: 1;
  tick: number;
  sampledAt: number;
  vision: readonly VisualFeature[];
  hearing: readonly AudioFeature[];
  touch: readonly Contact[];
  proprioception: Body;
  physiology: Physiology;
}>;
export type Experience = Readonly<{
  version: 1;
  observation: NPCObservation;
  action: Action;
  reward: number;
  nextObservation: NPCObservation;
  terminated: boolean;
  truncated: boolean;
}>;
// The worker boundary carries DTOs only.
export type BrainRequest =
  { type: 'observe'; observation: NPCObservation } | { type: 'reset' };
export type BrainResponse = { type: 'proposal'; action: Action };
