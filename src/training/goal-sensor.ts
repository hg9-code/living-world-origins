import { authority, type ModelWorld } from '../biosphere/authority';
import { cross, dot, mix, normal, region, tangent, type Pose, type V } from '../planet/geometry';

/** An experimental, non-solid visible marker placed at reset by the host. */
export function senseMarker(w: ModelWorld, pose: Pose, marker: V, range = 4) {
  const metres = w.distance(pose.up, marker);
  if (metres > range) return null;
  const direction = metres > 1e-6 ? tangent(pose.up, marker) : pose.forward;
  const bearing = Math.atan2(dot(cross(pose.up, pose.forward), direction), dot(pose.forward, direction));
  if (Math.abs(bearing) > Math.PI / 2) return null;
  const A = authority(w);
  const eye = w.radius + A.relief.sample(pose.up).height + 1.5;
  const target = w.radius + A.relief.sample(marker).height + 0.55;
  const count = Math.max(2, Math.ceil(metres / 0.12));
  const sameFace = region(pose.up) === region(marker);
  const solids = sameFace ? A.flora?.solids(normal(mix(pose.up, 1, marker, 1)), metres + 2) ?? [] : [];
  for (let i = 1; i < count; i++) {
    const t = i / count;
    const ray = mix(pose.up, eye * (1 - t), marker, target * t);
    const at = normal(ray);
    if (A.relief.sample(at).height >= Math.hypot(...ray) - w.radius) return null;
    const local = sameFace ? solids : A.flora?.solids(at, 2) ?? [];
    if (local.some(solid => w.distance(at, solid.up) < solid.radius)) return null;
  }
  return { bearing: Math.round(bearing * 32) / 32 + 0, metres: Math.round(metres * 20) / 20 };
}
