import type {
  AudioFeature,
  NPCObservation,
  VisualFeature,
} from '../agent/protocol';
import type { Choice } from '../rl/policy';
export const calls = [
  'warn',
  'attention',
  'presence',
  'request',
  'response',
] as const;
export type Act = Choice | (typeof calls)[number] | 'yield';
export type Gesture = Choice | 'call' | 'still';
export type Sight = Readonly<{
  bearing: number;
  angularSize: number;
  heading: number;
  gesture: Gesture;
}>;
export type Pulse = AudioFeature & Readonly<{ tone: number }>;
// Sampled immediately before simultaneous execution. Do not mix with next-frame geometry.
export type Witness = Readonly<{
  tick: number;
  shapes: readonly VisualFeature[];
  actors: readonly Sight[];
  pulses: readonly Pulse[];
}>;
export type SocialFrame = NPCObservation &
  Readonly<{
    socialVersion: 1;
    neighbors: readonly VisualFeature[];
    witness: Witness;
  }>;
export type DecisionBatch = {
  version: 1;
  round: number;
  actions: Record<string, Act>;
};
export type PersonalStep = Readonly<{
  before: SocialFrame;
  action: Act;
  after: SocialFrame;
  reward: number;
}>;
