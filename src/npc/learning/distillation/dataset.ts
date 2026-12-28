import { movementActions } from '../../../training/movement';
import { validateInput, teacherVersion, type TeacherDecision, type TeacherInput } from './policy';

export const demonstrationSchema = 'natural11-demonstration-v1';
type Outcome = { accepted: boolean; blocked: boolean; displacementMeters: number; headingDeltaRadians: number;
  energyDelta: number; reward: number; done: boolean };
export type DemonstrationTransition = { schemaVersion: typeof demonstrationSchema; episodeId: string; tick: number;
  input: TeacherInput; decision: TeacherDecision; outcome: Outcome };

function checkDecision(decision: TeacherDecision) {
  const scores = decision.actionScores;
  if (decision.teacherVersion !== teacherVersion || !Array.isArray(scores) || scores.length !== movementActions.length ||
      !scores.every(Number.isFinite) || !movementActions.includes(decision.action) ||
      scores[movementActions.indexOf(decision.action)] !== Math.max(...scores) ||
      !Number.isFinite(decision.confidence) || decision.confidence < 0 || decision.confidence > 1)
    throw Error('Invalid teacher decision');
}
function checkOutcome(outcome: Outcome) {
  if (typeof outcome.accepted !== 'boolean' || typeof outcome.blocked !== 'boolean' || typeof outcome.done !== 'boolean' ||
      ![outcome.displacementMeters, outcome.headingDeltaRadians, outcome.energyDelta, outcome.reward].every(Number.isFinite) ||
      outcome.displacementMeters < 0) throw Error('Invalid committed motor outcome');
}

export function demonstrationRecorder(episodeId: string) {
  if (!episodeId) throw Error('Missing episode ID');
  const rows: DemonstrationTransition[] = [];
  let pending: { tick: number; input: TeacherInput; decision: TeacherDecision } | undefined;
  return {
    recordDecision(tick: number, input: TeacherInput, decision: TeacherDecision) {
      if (pending || tick !== rows.length + 1 || rows.at(-1)?.outcome.done) throw Error('Invalid decision order');
      validateInput(input);
      checkDecision(decision);
      pending = structuredClone({ tick, input, decision });
    },
    recordOutcome(tick: number, outcome: Outcome) {
      if (!pending || tick !== pending.tick) throw Error('Outcome missing matching decision');
      checkOutcome(outcome);
      rows.push({ schemaVersion: demonstrationSchema, episodeId, ...pending, outcome: { ...outcome } });
      pending = undefined;
    },
    finishEpisode(): readonly DemonstrationTransition[] {
      if (pending || !rows.at(-1)?.outcome.done) throw Error('Incomplete episode');
      return rows;
    },
  };
}

export type Episode = { id: string; seed: number; fixture: string; family: string; layout: string;
  rows: DemonstrationTransition[] };
export type Split = 'train' | 'validation' | 'heldOut';

export function validateDataset(splits: Record<Split, readonly Episode[]>, seeds: Record<Split, readonly number[]>, maxTicks: number) {
  const seen = new Set<string>();
  const owners = new Map<number, Split>(), layouts = new Map<string, Split>();
  for (const split of ['train','validation','heldOut'] as const) {
    for (const seed of seeds[split]) {
      if (!Number.isSafeInteger(seed) || owners.has(seed)) throw Error('Overlapping world seeds');
      owners.set(seed, split);
    }
  }
  for (const split of ['train','validation','heldOut'] as const) {
    if (!splits[split].length) throw Error('Missing demonstration split');
    for (const episode of splits[split]) {
      if (seen.has(episode.id) || owners.get(episode.seed) !== split || !episode.layout ||
          !episode.family || !episode.fixture || episode.rows.length < 1 || episode.rows.length > maxTicks ||
          (layouts.has(episode.layout) && layouts.get(episode.layout) !== split))
        throw Error('Invalid dataset grouping');
      seen.add(episode.id);
      layouts.set(episode.layout, split);
      const recorder = demonstrationRecorder(episode.id);
      for (const row of episode.rows) {
        if (row.schemaVersion !== demonstrationSchema || row.episodeId !== episode.id) throw Error('Invalid transition schema');
        recorder.recordDecision(row.tick, row.input, row.decision);
        recorder.recordOutcome(row.tick, row.outcome);
      }
      recorder.finishEpisode();
    }
  }
}

export function curriculumGate(stage: 'R1' | 'R2' | 'O3', cases: readonly { status: string }[]) {
  const runnable = cases.filter(row => row.status === 'SUCCESS' || row.status === 'POLICY_FAILURE').length;
  const completed = cases.filter(row => row.status === 'SUCCESS').length;
  const required = stage === 'R1' ? 0.9 : 0.75;
  const successRate = runnable ? completed / runnable : null;
  return { stage, runnable, completed, required, successRate, passed: runnable > 0 && successRate! >= required };
}
