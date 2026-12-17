import type {
  AudioFeature,
  VisualFeature,
  NPCObservation,
} from '../agent/protocol';
import {
  angle,
  distance,
  unit,
  type Config,
  type ObjectState,
  type World,
} from './world';

// Trace a centre ray up to the near surface. Water lies below eye level.
function obstructed(w: World, target: ObjectState, d: number) {
  if (d <= target.radius) return false;
  const dx = (target.x - w.x) / d,
    dy = (target.y - w.y) / d;
  return w.objects.some((o) => {
    if (o === target || o.kind === 'water') return false;
    const x = o.x - w.x,
      y = o.y - w.y;
    const along = Math.max(0, Math.min(d - target.radius, x * dx + y * dy));
    return (x - along * dx) ** 2 + (y - along * dy) ** 2 <= o.radius ** 2;
  });
}
const bearing = (w: World, o: ObjectState) =>
  angle(Math.atan2(o.y - w.y, o.x - w.x) - w.body.orientation);
// Key noise by perceived signal, never by world seed, id or registry order.
function jitter(tick: number, b: number, amount: number) {
  return amount * Math.sin(tick * 17 + b * 43);
}
export class VisionSensor {
  sample(w: World, c: Config, o: ObjectState): VisualFeature | undefined {
    const d = distance(w, o);
    if (d > c.sight) return;
    const b = bearing(w, o);
    if (Math.abs(b) > c.fov / 2 || obstructed(w, o, d)) return;
    return Object.freeze({
      bearing: angle(b + jitter(w.tick, b, c.noise)),
      distanceBand: d < 2 ? 0 : d < 5 ? 1 : 2,
      angularSize: 2 * Math.asin(Math.min(1, o.radius / d)),
      hue: o.hue,
    });
  }
  read(w: World, c: Config, objects = w.objects) {
    const out: VisualFeature[] = [];
    for (const o of objects) {
      const feature = this.sample(w, c, o);
      if (feature) out.push(feature);
    }
    out.sort((a, b) => b.angularSize - a.angularSize || a.bearing - b.bearing);
    return Object.freeze(out.slice(0, 12));
  }
}
export class HearingSensor {
  sample(w: World, c: Config, o: ObjectState): AudioFeature | undefined {
    if (o.sound <= 0) return;
    const d = distance(w, o);
    if (d > c.hearing) return;
    const b = bearing(w, o);
    const intensity = unit(
      (o.sound * (obstructed(w, o, d) ? 0.35 : 1)) / (1 + d * d),
    );
    // Quantize both channels so a known source level cannot be inverted
    // into an exact unseen location.
    const sector = Math.PI / 12;
    const noisy = angle(b + jitter(w.tick, b, c.noise));
    return Object.freeze({
      bearing: Math.round(noisy / sector) * sector || 0,
      intensity: Math.ceil(intensity * 64) / 64,
    });
  }
  read(w: World, c: Config) {
    const out: AudioFeature[] = [];
    for (const o of w.objects) {
      const feature = this.sample(w, c, o);
      if (feature) out.push(feature);
    }
    out.sort((a, b) => b.intensity - a.intensity || a.bearing - b.bearing);
    return Object.freeze(out.slice(0, 8));
  }
}
export class TouchSensor {
  read(w: World) {
    return Object.freeze(w.contacts.slice());
  }
}
export class ProprioceptionSensor {
  read({ body: { orientation, speed, direction, balanced } }: World) {
    return Object.freeze({ orientation, speed, direction, balanced });
  }
}
export class InternalStateSensor {
  read({
    physiology: { hunger, thirst, fatigue, temperature, energy, health },
  }: World) {
    return Object.freeze({
      hunger,
      thirst,
      fatigue,
      temperature,
      energy,
      health,
    });
  }
}
export class SensoryManager {
  private vision = new VisionSensor();
  private hearing = new HearingSensor();
  private touch = new TouchSensor();
  private body = new ProprioceptionSensor();
  private internal = new InternalStateSensor();
  read(
    w: World,
    c: Config,
    previous?: NPCObservation,
    scenery = w.objects,
  ): NPCObservation {
    const cached =
      previous && w.tick - previous.sampledAt < c.period ? previous : undefined;
    return Object.freeze({
      version: 1,
      tick: w.tick,
      sampledAt: cached?.sampledAt ?? w.tick,
      vision: cached?.vision ?? this.vision.read(w, c, scenery),
      hearing: cached?.hearing ?? this.hearing.read(w, c),
      touch: this.touch.read(w),
      proprioception: this.body.read(w),
      physiology: this.internal.read(w),
    });
  }
}
