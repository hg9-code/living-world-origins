import { select } from './learning';
import type { NPCObservation } from '../agent/protocol';
import { exact } from '../peer/fields';
import { type Choice } from '../rl/policy';
import {
  arms,
  confidence,
  forget,
  owned,
  type Mind,
  type Skill,
} from './memory';

export function checkObservation(o: NPCObservation) {
  const fields = (v: object, k: string) =>
    exact(v, k) && Object.values(v).every(Number.isFinite);
  if (
    !exact(
      o,
      'version tick sampledAt vision hearing touch proprioception physiology',
    ) ||
    o.version !== 1 ||
    !Number.isSafeInteger(o.tick) ||
    o.tick < 0 ||
    o.sampledAt !== o.tick ||
    !fields(o.physiology, 'health hunger thirst temperature fatigue energy') ||
    !exact(o.proprioception, 'orientation speed direction balanced') ||
    typeof o.proprioception.balanced !== 'boolean' ||
    ![0, 1, -1].includes(o.proprioception.direction) ||
    ![o.proprioception.orientation, o.proprioception.speed].every(
      Number.isFinite,
    ) ||
    o.touch.length > 2 ||
    !o.touch.every((c) => ['ground', 'blocked', 'interaction'].includes(c)) ||
    o.vision.length > 12 ||
    !o.vision.every(
      (f) =>
        fields(f, 'bearing hue angularSize distanceBand') &&
        f.hue >= 0 &&
        f.hue <= 1 &&
        Math.abs(f.bearing) <= Math.PI &&
        f.angularSize >= 0 &&
        f.angularSize <= Math.PI &&
        [0, 1, 2].includes(f.distanceBand),
    ) ||
    o.hearing.length > 8 ||
    !o.hearing.every(
      (f) =>
        fields(f, 'bearing intensity') && f.intensity > 0 && f.intensity <= 1,
    )
  )
    throw Error('Observation');
}
const steer = (angle: number): Choice =>
  Math.abs(angle) < 0.4 ? 'move' : angle > 0 ? 'left' : 'right';
export function think(
  m: Mind,
  id: string,
  o: NPCObservation,
  base: Choice,
): Choice {
  owned(m, id);
  checkObservation(o);
  const t = o.tick,
    p = o.physiology,
    f = o.vision[0],
    cue = f ? Math.round(f.hue * 100) : -1;
  // A distant visual feature cannot justify attributing a nearby interaction to it.
  if ((base === 'consume' || base === 'drink') && (!f || f.angularSize < 0.94))
    base = 'left';
  forget(m, t);
  const changed = m.cue !== cue;
  m.cue = cue;
  const level = arms.indexOf(m.arm);
  const need = (s: Skill) => (s === 'consume' ? p.hunger : p.thirst);
  if (level < 2) {
    const hit = (level ? m.links : m.episodes).find(
      (x) => x.cue === cue && x.reward > 0 && need(x.skill) > 0.2,
    );
    return hit && f?.angularSize >= 0.94 ? hit.skill : base;
  }
  const benefit = (skill: Skill) =>
    need(skill) +
    0.12 *
      Math.max(
        0,
        ...m.links
          .filter((x) => x.skill === skill && x.reward > 0)
          .map((x) => confidence(x, t)),
      );
  if (
    m.planned < 0 ||
    t - m.planned >= m.period ||
    changed ||
    o.touch.includes('blocked')
  ) {
    m.planned = t;
    m.plans++;
    m.goal =
      Math.max(p.hunger, p.thirst) < 0.22
        ? p.fatigue > 0.6
          ? 'rest'
          : 'explore'
        : benefit('consume') >= benefit('drink')
          ? 'food'
          : 'water';
  }
  if (m.goal === 'rest') {
    m.strategy = 'recover';
    return 'rest';
  }
  const skill = m.goal === 'food' ? 'consume' : 'drink';
  const site = m.links.find(
    (x) => x.skill === skill && x.place && confidence(x, t) > 0.2,
  );
  if (m.goal !== 'explore' && site?.place && cue !== site.cue) {
    const [x, y, z] = site.place;
    if (x > 0 && Math.hypot(y, z) < 0.00001) {
      site.place = null;
      site.confidence *= 0.4;
      m.planned = -1;
    } else {
      m.strategy = 'return';
      m.returns++;
      return steer(Math.atan2(z, y));
    }
  }
  if (f && m.goal !== 'explore') {
    m.strategy = 'inspect';
    if (f.angularSize < 0.94)
      return o.touch.includes('blocked') ? 'left' : steer(f.bearing);
    const learned = m.links.find(
      (x) => x.cue === cue && x.reward > 0 && need(x.skill) > 0.15,
    );
    return select(m, t, learned?.skill ?? base);
  }
  m.strategy = 'search';
  return base;
}
