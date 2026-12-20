// Seated passenger pose for the catalog humanoid (M2R, presentation only).
// The rig has no seated clip, so one is derived from its own clips: the
// IDLE clip gives each bone's rest rotation and the REST (crouch) clip the
// axis about which hips, knees, ankles and spine flex. SEATED bends the
// same joints further (thighs forward, knees up, feet flat on the seat
// point, pelvis lowered to them) and adds a slow balance sway of the spine
// and head. It never moves the actor: the authoritative pose of a
// passenger is its seat on the hull.
import * as T from 'three';

/** Target flexion (rad) per joint and pelvis drop (rig metres). */
const flex: Record<string, number> = { thigh: 1.35, shin: 2.0, foot: 0.45, spine: 0.18 };
const pelvisDrop = 0.5;
const swayPeriod = 3.2;

const trackOf = (clip: T.AnimationClip, name: string) => clip.tracks.find((t) => t.name === name);
/** Rotation of `rest` → `pose` as (axis, angle) in the bone frame. */
function delta(rest: T.Quaternion, pose: T.Quaternion) {
  const d = rest.clone().invert().multiply(pose);
  const angle = 2 * Math.acos(Math.min(1, Math.abs(d.w)));
  const s = Math.sqrt(Math.max(1e-12, 1 - d.w * d.w)) * Math.sign(d.w || 1);
  return { axis: new T.Vector3(d.x / s, d.y / s, d.z / s), angle };
}
const quat = (values: ArrayLike<number>, k: number) => new T.Quaternion(values[4 * k], values[4 * k + 1], values[4 * k + 2], values[4 * k + 3]);

/** Builds SEATED from the rig's IDLE and REST clips (null if they lack the joints). */
export function seatedClip(idle: T.AnimationClip, rest: T.AnimationClip): T.AnimationClip | null {
  const tracks: T.KeyframeTrack[] = [];
  const times = [0, swayPeriod / 4, swayPeriod / 2, (3 * swayPeriod) / 4, swayPeriod];
  for (const t of idle.tracks) {
    const [node, path] = t.name.split('.');
    const joint = Object.keys(flex).find((j) => node.startsWith(j));
    if (path === 'quaternion') {
      const base = quat(t.values, 0);
      let values: number[];
      if (joint) {
        const r = trackOf(rest, t.name);
        if (!r) return null;
        // The REST key with the largest flexion gives the joint's axis.
        let best = { axis: new T.Vector3(1, 0, 0), angle: 0 };
        for (let k = 0; k < r.times.length; k++) {
          const d = delta(base, quat(r.values, k));
          if (d.angle > best.angle) best = d;
        }
        if (best.angle < 1e-3) return null;
        const sway = joint === 'spine' ? 0.05 : 0;
        values = times.flatMap((_, k) => {
          const q = base.clone().multiply(new T.Quaternion().setFromAxisAngle(best.axis, flex[joint] + sway * Math.sin((k / 4) * 2 * Math.PI)));
          return q.toArray();
        });
      } else if (node === 'head' || node === 'neck') {
        // Balance: the head keeps level against the spine's sway.
        values = times.flatMap((_, k) => base.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), 0.04 * Math.sin((k / 4) * 2 * Math.PI + 0.6))).toArray());
      } else values = times.flatMap(() => base.toArray());
      tracks.push(new T.QuaternionKeyframeTrack(t.name, times, values));
    } else if (path === 'position' && node.startsWith('pelvis')) {
      const r = trackOf(rest, t.name);
      if (!r) return null;
      const base = new T.Vector3().fromArray(t.values, 0);
      let drop = new T.Vector3();
      for (let k = 0; k < r.times.length; k++) {
        const d = new T.Vector3().fromArray(r.values, 3 * k).sub(base);
        if (d.length() > drop.length()) drop = d;
      }
      if (drop.length() < 1e-4) return null;
      const at = base.clone().addScaledVector(drop.normalize(), pelvisDrop);
      tracks.push(new T.VectorKeyframeTrack(t.name, times, times.flatMap(() => at.toArray())));
    } else tracks.push(new T.VectorKeyframeTrack(t.name, [0], Array.from(t.values.slice(0, t.getValueSize()))));
  }
  return new T.AnimationClip('SEATED', swayPeriod, tracks);
}
