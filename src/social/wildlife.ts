import type { NPCObservation } from '../agent/protocol';
import type { Choice } from '../rl/policy';
// Scripted herbivores use only the strongest local shapes, sound and contact.
export function graze(o: NPCObservation, species: 'hare' | 'deer'): Choice {
  if (o.physiology.energy < 0.25) return 'rest';
  const thirsty = o.physiology.thirst > o.physiology.hunger;
  const target = o.vision.find(
    (f) => Math.abs(f.hue - (thirsty ? 0.56 : 0.32)) < 0.05,
  );
  if (target) {
    if (target.angularSize > 0.9) return thirsty ? 'drink' : 'consume';
    if (o.touch.includes('blocked')) return 'right';
    return target.bearing > 0.4
      ? 'left'
      : target.bearing < -0.4
        ? 'right'
        : 'move';
  }
  const sound = o.hearing[0];
  if (thirsty && sound)
    return sound.bearing > 0.4
      ? 'left'
      : sound.bearing < -0.4
        ? 'right'
        : 'move';
  return species === 'hare' ? 'left' : 'right';
}
