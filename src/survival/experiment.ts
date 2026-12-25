import type { V } from '../planet/geometry';
import type { Reserve } from './reserve';
import type { Choice } from '../rl/policy';
import type { Proposal, SurvivalObservation } from './forage';

/** Local experiment only. The default engine has no proposed-action override. */
export type ExperimentInput = Readonly<{
  observation: SurvivalObservation;
  baseline: Proposal;
  q1: Choice;
  recovering: boolean;
  /** Actor's own carried reserves as empty/low/high bins, for experiments only. */
  personalReserve?: readonly [number, number, number];
}>;
export type ExperimentOutcome = Readonly<{
  proposal: Proposal;
  accepted: boolean;
  blocked: boolean;
  loop: boolean;
  drinking?: Readonly<{
    reachable?: boolean;
    natural: boolean;
    thirstBefore: number;
    movedMetres: number;
    proposedMetres: number;
    source?: Readonly<{ id: string; position: V }>;
    result: string;
  }>;
  reserve?: Readonly<Reserve>;
  physiology: SurvivalObservation['physiology'];
}>;
export type SurvivalExperiment = Readonly<{
  actor: string;
  choose(input: ExperimentInput): Proposal;
  record(result: ExperimentOutcome): void;
}>;
