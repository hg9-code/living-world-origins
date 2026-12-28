import { argmax, actionValues, createDQN, trainClassification, validateDQN, type DQN } from '../../../training/double-dqn';
import { movementActions } from '../../../training/movement';
import { predictOutcome, validateAffordance, type Affordance } from '../../../training/affordance-model';

export const observationSchema = 'natural11-local-nav-26-v1';
export const beliefVersion = 'navigation-belief-4-v1';
export const memoryVersion = 'private-navigation-memory-2-v1';
export const teacherVersion = 'h1r12-affordance-only-v1';
export const studentVersion = 'h1r13-behaviour-cloning-v1';
export type MotorAction = typeof movementActions[number];
export type LocalObservation = { readonly features: readonly number[]; readonly schemaVersion: typeof observationSchema };
export type PrivateBelief = { readonly probabilities: readonly number[]; readonly schemaVersion: typeof beliefVersion };
export type PrivateMemoryFeatures = { readonly features: readonly number[]; readonly schemaVersion: typeof memoryVersion };
export type TeacherInput = { observation: LocalObservation; belief?: PrivateBelief; memory?: PrivateMemoryFeatures };
export type TeacherDecision = { action: MotorAction; actionScores: readonly number[]; confidence: number; teacherVersion: string };
export interface TeacherPolicy { readonly version: string; predict(input: TeacherInput): TeacherDecision }
export interface StudentPolicy { readonly version: string; predict(input: TeacherInput): {
  action: MotorAction; actionProbabilities: readonly number[];
} }
export type Ablation = 'full' | 'no-obstacles' | 'no-goal' | 'no-predictor';

export function localInput(x: readonly number[]): TeacherInput {
  return { observation: { features: [...x], schemaVersion: observationSchema },
    belief: { probabilities: x.slice(21, 25), schemaVersion: beliefVersion },
    memory: { features: x.slice(12, 14), schemaVersion: memoryVersion } };
}

function vector(x: readonly number[], length: number) {
  return Array.isArray(x) && x.length === length && x.every(Number.isFinite);
}

export function validateInput(input: TeacherInput) {
  const x = input.observation.features;
  if (input.observation.schemaVersion !== observationSchema || !vector(x, 26)) throw Error('Invalid local observation');
  const belief = input.belief;
  if (belief && (belief.schemaVersion !== beliefVersion || !vector(belief.probabilities, 4) ||
      belief.probabilities.some((p, i) => p < 0 || p > 1 || p !== x[21 + i]) ||
      Math.abs(belief.probabilities.reduce((a,b) => a+b, 0) - 1) > 1e-6)) throw Error('Invalid belief');
  const memory = input.memory;
  if (memory && (memory.schemaVersion !== memoryVersion || !vector(memory.features, 2) ||
      memory.features.some((value, i) => value !== x[12 + i]))) throw Error('Invalid private memory');
  return x;
}

export function softmax(scores: readonly number[]) {
  if (!vector(scores, movementActions.length)) throw Error('Invalid motor scores');
  const max = Math.max(...scores), weights = scores.map(score => Math.exp(score - max));
  const total = weights.reduce((a,b) => a + b, 0);
  return weights.map(weight => weight / total);
}

export function teacherPolicy(model: Affordance, ablation: Ablation = 'full'): TeacherPolicy {
  validateAffordance(model);
  return { version: teacherVersion,
    predict(input) {
      const x = Array.from(validateInput(input));
      if (ablation === 'no-obstacles') x.fill(0, 7, 10);
      if (ablation === 'no-goal') { x.fill(0, 0, 7); x.fill(0.25, 21, 25); x[25] = 1; }
      const scores = movementActions.map((_, action) => {
        const [accept, blocked, , , energy, progress] = ablation === 'no-predictor' ?
          [1, 0, 0, 0, 0, 0] : predictOutcome(model, x, action);
        return 4 * progress + 0.3 * accept - 0.45 * blocked - energy +
          (action === 3 && x[0] === 1 && x[4] * 4 <= 0.15 ? 1 : 0) - (action >= 3 ? 0.1 : 0);
      });
      const action = argmax(scores);
      return { action: movementActions[action], actionScores: scores, confidence: softmax(scores)[action], teacherVersion };
    },
  };
}

export function createStudent(width: number, rng: () => number) {
  return createDQN(26, width, 1, rng);
}

export function validateStudent(model: DQN, width: number) {
  validateDQN(model, 26, width, 1, []);
}

export function studentPolicy(model: DQN): StudentPolicy {
  return { version: studentVersion,
    predict(input) {
      const actionProbabilities = softmax(actionValues(model, validateInput(input)));
      return { action: movementActions[argmax(actionProbabilities)], actionProbabilities };
    },
  };
}

export function trainStudent(model: DQN, rows: readonly { input: TeacherInput; decision: TeacherDecision }[],
  learningRate: number, weights: readonly number[]) {
  return trainClassification(model, rows.map(row => {
    const action = movementActions.indexOf(row.decision.action);
    return { x: validateInput(row.input), action, weight: weights[action] };
  }), learningRate);
}
