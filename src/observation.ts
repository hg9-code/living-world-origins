import type { AgentObservation, ObservedShape } from './contracts';
/** Explicitly takes only pre-filtered visible features; never takes World or entity registry. */
export function makeObservation(
  tick: number,
  thirst: number,
  hunger: number,
  visible: readonly ObservedShape[],
): AgentObservation {
  // Project each field explicitly. Structural typing permits extra properties on inputs.
  const visual = visible.map(
    ({ bearingRadians, relativeDistanceBand, colourFeatures, movement }) =>
      Object.freeze({
        bearingRadians,
        relativeDistanceBand,
        movement,
        colourFeatures: Object.freeze([...colourFeatures]),
      }),
  );
  return Object.freeze({
    tick,
    thirst,
    hunger,
    visual: Object.freeze(visual),
    soundLevels: Object.freeze([]),
    touch: false,
  });
}
