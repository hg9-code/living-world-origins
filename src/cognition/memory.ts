import { cross, dot, SphericalWorld, type V } from '../planet/geometry';
export const arms = [
  'episodic',
  'semantic',
  'planning',
  'individual',
  'observation',
  'reports',
  'full',
] as const;
export type Arm = (typeof arms)[number];
export type Skill = 'consume' | 'drink';
export type Method = 'direct' | 'seen' | 'heard';
export type Hint = {
  version: 1;
  source: string;
  method: Method;
  cue: number;
  skill: Skill;
  tick: number;
  confidence: number;
  sector: number;
};
export type Event = {
  cue: number;
  skill: Skill;
  tick: number;
  reward: number;
  count: number;
};
type Knowledge = Event & {
  kind: 'FACT' | 'BELIEF' | 'REPORT';
  confidence: number;
  place: V | null;
};
export type Mind = {
  schema: 1;
  owner: string;
  arm: Arm;
  capacity: number;
  period: number;
  episodes: Event[];
  links: Knowledge[];
  values: { cue: number; skill: Skill; q: number }[];
  hints: Hint[];
  adoptions: {
    skill: Skill;
    cue: number;
    method: Method;
    source: string;
    tick: number;
    last: number;
    count: number;
  }[];
  goal: 'food' | 'water' | 'rest' | 'explore';
  strategy: 'search' | 'return' | 'inspect' | 'recover';
  planned: number;
  plans: number;
  cue: number;
  attempts: number;
  wins: number;
  recalls: number;
  hits: number;
  observations: number;
  returns: number;
};
export function createMind(
  owner: string,
  arm: Arm = 'full',
  capacity = 6,
  period = 4,
): Mind {
  if (
    !arms.includes(arm) ||
    !Number.isInteger(capacity) ||
    capacity < 1 ||
    capacity > 8 ||
    !Number.isInteger(period) ||
    period < 1 ||
    period > 32
  )
    throw Error('Cognitive budget');
  return {
    schema: 1,
    owner,
    arm,
    capacity,
    period,
    episodes: [],
    links: [],
    values: [],
    hints: [],
    adoptions: [],
    goal: 'explore',
    strategy: 'search',
    planned: -1,
    plans: 0,
    cue: -1,
    attempts: 0,
    wins: 0,
    recalls: 0,
    hits: 0,
    observations: 0,
    returns: 0,
  };
}
export function owned(m: Mind, id: string) {
  if (m.owner !== id || m.schema !== 1) throw Error('Private mind');
  return m;
}
export const matches =
  (cue: number, skill: Skill) => (x: { cue: number; skill: Skill }) =>
    x.cue === cue && x.skill === skill;
export const confidence = (
  x: { confidence: number; tick: number },
  tick: number,
) => x.confidence * Math.max(0, 1 - (tick - x.tick) / 600);
export function forget(m: Mind, t: number) {
  m.episodes = m.episodes.filter(
    (x) =>
      t - x.tick < 60 + Math.min(180, x.count * 30) + (x.reward > 0 ? 60 : 0),
  );
  m.links = m.links.filter((x) => confidence(x, t) > 0.05);
  m.hints = m.hints.filter((x) => t - x.tick < 12);
  m.values = m.values.filter((v) => m.links.some(matches(v.cue, v.skill)));
}
export function record(
  m: Mind,
  id: string,
  e: Omit<Event, 'count'>,
  hint?: Hint,
) {
  owned(m, id);
  const same = matches(e.cue, e.skill),
    good = e.reward > 0;
  const prev = m.episodes.find((x) => same(x) && x.reward > 0 === good);
  const event = { ...e, count: (prev?.count ?? 0) + 1 };
  const rank = (x: Event) =>
    x.tick + Math.min(60, x.count * 10) + (x.reward > 0 ? 40 : 0);
  m.episodes = [event, ...m.episodes.filter((x) => x !== prev)]
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, m.capacity);
  if (m.arm === 'episodic') return;
  const old = m.links.find(same);
  const count = good && old && old.reward > 0 ? old.count + 1 : 1;
  m.links = [
    {
      ...event,
      count,
      kind: good && count >= 2 ? ('FACT' as const) : ('BELIEF' as const),
      confidence: good ? Math.min(0.95, 0.35 * count) : 0.15,
      place: good ? ([1, 0, 0] as V) : null,
    },
    ...m.links.filter((x) => !same(x)),
  ].slice(0, m.capacity);
  if (good) {
    const prior = m.adoptions.find(same);
    const adoption = prior
      ? { ...prior, last: e.tick, count: prior.count + 1 }
      : {
          cue: e.cue,
          skill: e.skill,
          method: hint?.method ?? ('direct' as const),
          source: hint?.source ?? id,
          tick: e.tick,
          last: e.tick,
          count: 1,
        };
    m.adoptions = [adoption, ...m.adoptions.filter((x) => !same(x))].slice(
      0,
      m.capacity,
    );
  }
}
const up: V = [1, 0, 0];
export function integrate(
  m: Mind,
  radius: number,
  turn: number,
  distance: number,
) {
  if (!turn && !distance) return;
  const p = new SphericalWorld(radius).travel(
    { up, forward: [0, Math.cos(turn), Math.sin(turn)] },
    distance,
  );
  for (const x of m.links)
    if (x.place)
      x.place = [
        dot(x.place, p.up),
        dot(x.place, p.forward),
        dot(x.place, cross(p.up, p.forward)),
      ];
}
