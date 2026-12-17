import { VisionSensor, HearingSensor } from '../simulation/sensors';
import type { World, Config, ObjectState } from '../simulation/world';
import { broadcast, receive, witnessed } from '../cognition/social';
import { cross, dot, type SphericalWorld } from './geometry';
import type { Actor } from './simulation';
const eye = new VisionSensor(),
  ear = new HearingSensor();
export function perceive(
  a: Actor,
  others: Actor[],
  w: SphericalWorld,
  local: World,
  c: Config,
  hue?: number,
) {
  const m = a.brain;
  if (!m || !['full', 'reports', 'observation'].includes(m.arm)) return;
  for (const b of others) {
    if (a.id === b.id || !b.brain) continue;
    const d = w.distance(a.up, b.up);
    if (d > Math.max(c.sight, c.hearing)) continue;
    const angle = Math.atan2(
      dot(cross(a.up, a.forward), b.up),
      dot(a.forward, b.up),
    );
    const peer: ObjectState = {
      kind: 'rock',
      radius: 0.22,
      hue: 0.4,
      sound: 1,
      x: d * Math.cos(angle),
      y: d * Math.sin(angle),
    };
    const v = eye.sample(local, c, peer),
      audio = ear.sample(local, c, peer);
    if (audio) {
      const report = broadcast(b.brain, b.id, local.tick, audio.bearing);
      if (report) receive(m, a.id, report, local.tick);
    }
    if (
      v &&
      hue !== undefined &&
      (b.action === 'consume' || b.action === 'drink')
    )
      receive(
        m,
        a.id,
        witnessed(b.id, b.action, Math.round(hue * 100), local.tick, v.bearing),
        local.tick,
      );
  }
}
