import { candidate } from './social';
import type { Physiology } from '../agent/protocol';
import { random, type Choice } from '../rl/policy';
import { arms, matches, record, owned, type Mind, type Skill } from './memory';
export const exploration = (m: Mind) =>
  0.04 + 0.24 * (1 - (m.wins + 1) / (m.attempts + 2));
export function select(m: Mind, t: number, base: Choice): Choice {
  if (arms.indexOf(m.arm) < 3) return base;
  const trial = candidate(m);
  if (trial) return trial.skill;
  const rng = random(
    t * 113 + m.owner.charCodeAt(m.owner.length - 1) + m.attempts * 31,
  );
  const score = (skill: Skill) => m.values.find(matches(m.cue, skill))?.q ?? 0;
  const a = score('consume'),
    b = score('drink');
  if (a !== b && rng() > exploration(m)) return a > b ? 'consume' : 'drink';
  return rng() < 0.5 ? 'consume' : 'drink';
}
export function learn(
  m: Mind,
  id: string,
  tick: number,
  skill: Choice,
  before: Physiology,
  after: Physiology,
) {
  owned(m, id);
  if ((skill !== 'consume' && skill !== 'drink') || m.cue < 0) return;
  const cue = m.cue,
    same = matches(cue, skill),
    gain = before.hunger + before.thirst - after.hunger - after.thirst;
  const reward = gain > 0.01 ? gain : -0.15;
  if (m.links.some((x) => same(x) && x.reward > 0)) {
    m.recalls++;
    if (reward > 0) m.hits++;
  }
  m.attempts++;
  if (reward > 0) m.wins++;
  m.planned = -1;
  const trial = candidate(m);
  record(
    m,
    id,
    { skill, cue, tick, reward },
    trial?.skill === skill ? trial : undefined,
  );
  m.hints = m.hints.filter((x) => !same(x));
  if (arms.indexOf(m.arm) < 3) return;
  const q = m.values.find(same)?.q ?? 0;
  m.values = [
    { cue, skill, q: q + 0.45 * (reward - q) },
    ...m.values.filter((x) => !same(x)),
  ].slice(0, m.capacity);
}
