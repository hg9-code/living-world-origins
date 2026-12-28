export type LocalGoal =
  | Readonly<{ status: 'UNKNOWN_GOAL' }>
  | Readonly<{ status: 'VISIBLE_GOAL' | 'REMEMBERED_GOAL'; bearing: number; metres: number; confidence: number; age: number }>;

const lifetime = 16;
const unknown = { status: 'UNKNOWN_GOAL' } as const;
type Sample = { bearing: number; metres: number };
type Trace = { x: number; y: number; age: number };
export type GoalSnapshot = Readonly<{ version: 1; owner: string; trace: Readonly<Trace> | null; tick: number; visits: readonly string[]; failed: readonly string[]; yaw: number; x: number; y: number }>;

export function goalMemory(owner: string, saved?: GoalSnapshot) {
  if (saved && (saved.version !== 1 || saved.owner !== owner || saved.visits.length > 64 || saved.failed.length > 24))
    throw Error('Incompatible private goal memory');
  let trace = saved?.trace ? { ...saved.trace } : null;
  let tick = saved?.tick ?? 0, yaw = saved?.yaw ?? 0, x = saved?.x ?? 0, y = saved?.y ?? 0;
  const visits = new Set(saved?.visits ?? ['0,0']);
  const failed = new Set(saved?.failed ?? []);
  const cell = (px: number, py: number) => Math.round(px * 5) + ',' + Math.round(py * 5);
  const bearingKey = () => cell(x, y) + ':' + Math.round(yaw / (Math.PI / 4));
  return {
    observe(sample: Sample | null, recall: boolean): LocalGoal {
      if (sample) {
        if (recall) trace = { x: sample.metres * Math.cos(sample.bearing), y: sample.metres * Math.sin(sample.bearing), age: 0 };
        return { status: 'VISIBLE_GOAL', ...sample, confidence: 1, age: 0 };
      }
      if (!recall || !trace || trace.age >= lifetime) return unknown;
      return { status: 'REMEMBERED_GOAL', bearing: Math.atan2(trace.y, trace.x),
        metres: Math.hypot(trace.x, trace.y), confidence: 1 - trace.age / lifetime, age: trace.age };
    },
    record(turn: number, metres: number, blocked: boolean) {
      const oldBearing = bearingKey();
      if (blocked && failed.size < 24) failed.add(oldBearing);
      yaw = Math.atan2(Math.sin(yaw + turn), Math.cos(yaw + turn));
      x += metres * Math.cos(yaw);
      y += metres * Math.sin(yaw);
      if (visits.size < 64) visits.add(cell(x,y));
      tick++;
      if (trace) {
        const c = Math.cos(turn), s = Math.sin(turn);
        trace = { x: trace.x * c + trace.y * s - metres, y: trace.y * c - trace.x * s, age: trace.age + 1 };
        if (trace.age >= lifetime) trace = null;
      }
    },
    context() {
      return { failed: failed.has(bearingKey()), revisited: visits.has(cell(x + 0.2 * Math.cos(yaw), y + 0.2 * Math.sin(yaw))) };
    },
    snapshot(): GoalSnapshot {
      return { version: 1, owner, trace: trace ? { ...trace } : null, tick, yaw, x, y, visits: [...visits], failed: [...failed] };
    },
  };
}

export function goalKey(goal: LocalGoal) {
  if (goal.status === 'UNKNOWN_GOAL') return 'unknown';
  return [goal.status, Math.max(-4, Math.min(4, Math.round(goal.bearing / (Math.PI / 4)))),
    goal.metres < 0.25 ? 0 : goal.metres < 1 ? 1 : 2, Number(goal.confidence >= 0.5)].join(':');
}

/** Project accepted displacement onto the locally perceived direction. */
export function goalReward(goal: LocalGoal, metres: number, yaw: number) {
  if (goal.status === 'UNKNOWN_GOAL' || goal.metres <= 0.14) return 0;
  return 8 * goal.confidence * metres * Math.cos(goal.bearing - yaw);
}
