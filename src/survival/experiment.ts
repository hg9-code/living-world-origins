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
  locomotion?: Readonly<{
    slope: number;
    blocked: readonly [boolean, boolean, boolean];
  }>;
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
  diagnostic?: Readonly<{
    motor: Choice;
    reason: string | null;
    headingDelta: number;
    proposedMetres: number;
    movedMetres: number;
    validationMs: number;
    /** Time to resolve the command and compute its local motor state. */
    motorMs?: number;
  }>;
  reserve?: Readonly<Reserve>;
  physiology: SurvivalObservation['physiology'];
}>;
export type SurvivalExperiment = Readonly<{
  actor: string;
  locomotion?: boolean;
  choose(input: ExperimentInput): Proposal;
  integration?(ms: number): void;
  record(result: ExperimentOutcome): void;
}>;
