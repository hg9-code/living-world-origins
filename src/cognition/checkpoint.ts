import { exact } from '../peer/fields';
import { createMind, owned, type Mind } from './memory';
import { receive } from './social';
const nat = (x: number) => Number.isSafeInteger(x) && x >= 0;
function requireField(ok: boolean) {
  if (!ok) throw Error('Invalid cognitive checkpoint');
}
export function validateMind(m: Mind, id: string, t: number) {
  owned(m, id);
  const template = createMind(id, m.arm, m.capacity, m.period);
  requireField(
    exact(m, Object.keys(template).join(' ')) &&
      ['food', 'water', 'rest', 'explore'].includes(m.goal) &&
      ['search', 'return', 'inspect', 'recover'].includes(m.strategy) &&
      [
        m.plans,
        m.returns,
        m.observations,
        m.attempts,
        m.wins,
        m.recalls,
        m.hits,
        m.cue + 1,
        m.planned + 1,
      ].every(nat) &&
      Number.isSafeInteger(m.cue) &&
      Number.isSafeInteger(m.planned) &&
      m.cue <= 100 &&
      m.planned <= t &&
      m.wins <= m.attempts &&
      m.hits <= m.recalls &&
      m.recalls <= m.attempts,
  );
  for (const list of [m.episodes, m.links, m.hints, m.values, m.adoptions]) {
    requireField(Array.isArray(list) && list.length <= m.capacity);
    for (const x of list)
      requireField(
        nat(x.cue) && x.cue <= 100 && ['drink', 'consume'].includes(x.skill),
      );
  }
  const signed = (x: number) => Number.isFinite(x) && Math.abs(x) <= 2;
  for (const x of m.values)
    requireField(exact(x, 'cue skill q') && signed(x.q));
  for (const x of m.hints) receive(template, id, x, t);
  for (const x of [...m.episodes, ...m.links, ...m.adoptions])
    requireField(nat(x.tick) && x.tick <= t && nat(x.count));
  const keys = 'cue skill tick count reward';
  for (const x of m.episodes)
    requireField(exact(x, keys) && x.count > 0 && signed(x.reward));
  for (const x of m.links)
    requireField(
      exact(x, keys + ' kind confidence place') &&
        signed(x.reward) &&
        Number.isFinite(x.confidence) &&
        x.confidence >= 0 &&
        x.confidence <= 1 &&
        (x.kind === 'BELIEF' ||
          (x.kind === 'REPORT' && !x.count && !x.reward) ||
          (x.kind === 'FACT' && x.count >= 2 && x.reward > 0)) &&
        (x.place === null ||
          (x.count > 0 &&
            x.reward > 0 &&
            Array.isArray(x.place) &&
            x.place.length === 3 &&
            x.place.every(Number.isFinite) &&
            Math.abs(Math.hypot(...x.place) - 1) < 1e-6)),
    );
  for (const x of m.adoptions)
    requireField(
      exact(x, 'cue skill method source tick last count') &&
        x.count > 0 &&
        nat(x.last) &&
        x.last >= x.tick &&
        x.last <= t &&
        ['seen', 'heard', 'direct'].includes(x.method) &&
        typeof x.source === 'string' &&
        /^[A-Za-z0-9-]{1,16}$/.test(x.source) &&
        (x.method === 'direct') === (x.source === id),
    );
}
