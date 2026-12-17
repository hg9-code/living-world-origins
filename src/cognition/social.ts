import { matches, owned, type Mind, type Hint, type Skill } from './memory';
import { exact } from '../peer/fields';
export function receive(m: Mind, id: string, h: Hint, t: number) {
  owned(m, id);
  if (
    !exact(h, 'version source method cue skill tick confidence sector') ||
    h.version !== 1 ||
    h.source === id ||
    typeof h.source !== 'string' ||
    !/^[A-Za-z0-9-]{1,16}$/.test(h.source) ||
    !['seen', 'heard'].includes(h.method) ||
    !['consume', 'drink'].includes(h.skill) ||
    ![h.tick, h.cue, h.sector].every(Number.isSafeInteger) ||
    h.tick < 0 ||
    h.tick > t ||
    t - h.tick > 12 ||
    h.cue < 0 ||
    h.cue > 100 ||
    Math.abs(h.sector) > 12 ||
    !(Number.isFinite(h.confidence) && h.confidence > 0 && h.confidence <= 1)
  )
    throw Error('Social signal');
  if (
    m.arm !== 'full' &&
    m.arm !== (h.method === 'heard' ? 'reports' : 'observation')
  )
    return;
  m.observations++;
  const same = matches(h.cue, h.skill);
  if (m.links.some((x) => same(x) && x.count > 0)) return;
  m.hints = [{ ...h }, ...m.hints.filter((x) => !same(x))].slice(0, m.capacity);
  m.links = [
    {
      cue: h.cue,
      skill: h.skill,
      tick: h.tick,
      confidence: Math.min(0.3, h.confidence),
      count: 0,
      reward: 0,
      place: null,
      kind: h.method === 'heard' ? ('REPORT' as const) : ('BELIEF' as const),
    },
    ...m.links.filter((x) => !same(x)),
  ].slice(0, m.capacity);
}
export function candidate(m: Mind) {
  return m.hints.find(
    (h) =>
      h.cue === m.cue &&
      !m.links.some((x) => x.count > 0 && matches(h.cue, h.skill)(x)),
  );
}
export function witnessed(
  source: string,
  skill: Skill,
  cue: number,
  tick: number,
  bearing: number,
): Hint {
  return {
    version: 1,
    source,
    skill,
    cue,
    method: 'seen',
    tick,
    confidence: 0.25,
    sector: Math.round((bearing * 12) / Math.PI),
  };
}
export function broadcast(
  m: Mind,
  id: string,
  t: number,
  bearing: number,
): Hint | undefined {
  owned(m, id);
  const x = m.links.find((x) => x.kind === 'FACT' && t - x.tick <= 2);
  if (!x || !['reports', 'full'].includes(m.arm)) return;
  return {
    ...witnessed(id, x.skill, x.cue, x.tick, bearing),
    method: 'heard',
    confidence: x.confidence,
  };
}
export function prevalence(group: Mind[], cue: number, skill: Skill) {
  const events = group.flatMap((m) =>
    m.adoptions
      .filter(matches(cue, skill))
      .map((x) => ({ ...x, owner: m.owner })),
  );
  return { events, ratio: events.length / Math.max(1, group.length) };
}
