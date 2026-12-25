import { authority } from './authority';
import { characterShape, hitsSolid } from './body';
import {
  adjacent,
  decode,
  evaluate,
  kinds,
  locate,
  point,
  segment,
  surface,
  terrain,
  walker,
  type Journey,
  type Kind,
} from './terrain';
import {
  cross,
  dot,
  mix,
  neighbours,
  normal,
  tangent,
  type SphericalWorld,
} from '../planet/geometry';
import type { Actor } from '../planet/simulation';
import type { Life } from './population';
import { validateAction } from '../safety';

// The sensor stores compact private landmarks. A ridge stops this local scan.
export function observeTrip(
  j: Journey,
  start: number,
  tick: number,
  classify: (n: number, tick: number) => Kind = terrain,
) {
  const memory = new Map(j.seen.map((x) => [Math.floor(x / 16), x % 16]));
  const scanned = new Set([start]);
  let layer = [start];
  for (let depth = 0; depth <= 4; depth++) {
    const next: number[] = [];
    for (const n of layer) {
      const k = classify(n, tick);
      memory.delete(n);
      memory.set(n, kinds.indexOf(k));
      if (k === 'cliff' || k === 'ridge' || k === 'rock') continue;
      for (const m of adjacent(n))
        if (!scanned.has(m)) {
          scanned.add(m);
          next.push(m);
        }
    }
    layer = next;
  }
  j.seen = Array.from(memory, ([n, k]) => 16 * n + k).slice(-100);
}
function priority(n: number, goal: number) {
  const a = decode(n).f,
    b = decode(goal).f;
  return (
    (a === b ? 0 : neighbours(a).includes(b) ? 1 : 2) +
    Math.acos(Math.min(1, dot(point(n), point(goal)))) * 17
  );
}
// Dijkstra over known corridors. Unknown cells are not permission to move.
export function plan(
  j: Journey,
  start: number,
  cap = walker,
  riskWeight = 1 + 8 * j.exposure,
) {
  const known = new Map(j.seen.map((x) => [Math.floor(x / 16), kinds[x % 16]]));
  j.route = [];
  j.rejected = [];
  if (!known.has(start)) return (j.status = 'INSUFFICIENT_INFORMATION');
  const costs = new Map([[start, 0]]),
    parent = new Map<number, number>(),
    open = new Set([start]);
  let best = start,
    score = Infinity;
  while (open.size) {
    let n = -1,
      d = Infinity;
    for (const i of open)
      if (costs.get(i)! < d) {
        n = i;
        d = costs.get(i)!;
      }
    open.delete(n);
    if (n === j.goal) {
      best = n;
      break;
    }
    for (const m of adjacent(n)) {
      const k = known.get(m);
      if (!k) {
        const rank = priority(n, j.goal) + 0.06 * d;
        if (n !== start && rank < score) {
          score = rank;
          best = n;
        }
        continue;
      }
      const e = evaluate(surface(k), cap, 1, riskWeight);
      if (!e.traversable) {
        if (!j.rejected.includes(m) && j.rejected.length < 16)
          j.rejected.push(m);
        continue;
      }
      if (d + e.cost < (costs.get(m) ?? Infinity)) {
        costs.set(m, d + e.cost);
        parent.set(m, n);
        open.add(m);
      }
    }
  }
  const target = known.get(j.goal);
  if (target && !evaluate(surface(target), cap).traversable)
    return (j.status = 'DESTINATION_UNREACHABLE');
  if (best === start && start !== j.goal) return (j.status = 'NO_SAFE_ROUTE');
  for (let n = best; n !== start; n = parent.get(n)!) j.route.unshift(n);
  return (j.status = best === j.goal ? 'PATH_FOUND' : 'PARTIAL_PATH');
}
export function capabilities(l: Life, a: Actor) {
  return {
    ...walker,
    efficiency: 0.8 + 0.4 * l.genes[a.id].stride,
    wade: a.policy === 'grazer' ? 0.36 : 0.5,
  };
}
export function guide(a: Actor, w: SphericalWorld, l: Life, tick: number) {
  const j = l.trips[a.id],
    start = locate(a.up),
    A = authority(w);
  if (!j || a.vitals.energy < 0.02) return 0;
  if (!j.route.length && start === j.goal && j.status === 'PATH_FOUND')
    return 0;

  if (j.route.length && w.distance(a.up, point(j.route[0])) < 1e-6)
    j.route.shift();
  if (j.attempts >= 48 && !j.route.length) {
    j.status = start === j.goal ? 'PATH_FOUND' : 'PATH_BLOCKED';
    return 0;
  }
  const cap = capabilities(l, a);
  if (
    j.route.length &&
    adjacent(start).includes(j.route[0]) &&
    !evaluate(surface(A.kind(j.route[0], tick)), cap).traversable
  ) {
    j.rejected = [j.route[0]];
    j.route = [];
    j.status = 'REPLAN_REQUIRED';
    return 0;
  }
  if (!j.route.length) {
    if (['NO_SAFE_ROUTE', 'DESTINATION_UNREACHABLE'].includes(j.status))
      return 0;
    observeTrip(j, start, tick, A.kind);
    j.attempts++;
    plan(j, start, cap);
    if (!j.route.length) return 0;
  }
  const dest = point(j.route[0]);
  a.forward = tangent(a.up, dest);
  const edge = evaluate(surface(A.kind(start, tick)), cap);
  const step = Math.min(w.distance(a.up, dest), 0.5 / edge.time);
  if (A.flora && step > 0) {
    // Obstacle avoidance: deterministic fan of headings around the route
    // direction; the first clear one is taken. Validation stays in authorize.
    const radius = characterShape(a.id).radius;
    const side = cross(a.up, a.forward);
    for (const turn of [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35]) {
      const heading = normal(
        mix(a.forward, Math.cos(turn), side, Math.sin(turn)),
      );
      const end = w.travel({ up: a.up, forward: heading }, step).up;
      if (!A.blocked(a.up, end, radius, cap, tick)) {
        a.forward = tangent(a.up, heading);
        return step;
      }
    }
  }
  return step;
}
export function expose(a: Actor, risk: number, energy: number) {
  const v = { ...a.vitals };
  a.vitals = v;
  v.energy = Math.max(0, v.energy - energy);
  v.health = Math.max(0, v.health - 0.008 * risk);
  v.fatigue = Math.min(1, v.fatigue + energy * 0.5);
}
export function authorize(
  a: Actor,
  w: SphericalWorld,
  l: Life,
  tick: number,
  d: number,
  reject?: (reason: string) => void,
) {
  const cap = capabilities(l, a),
    j = l.trips[a.id];
  const deny = (reason: string) => {
    reject?.(reason);
    return 0;
  };
  if (!Number.isFinite(d) || Math.abs(d) > cap.speed) return deny('speed-limit');
  if (!validateAction({ kind: 'move' }).allowed) return deny('safety');
  const A = authority(w);
  const end = w.travel(a, d).up;
  const cells = segment(a.up, end);
  let risk = 0,
    energy = 0;
  for (const n of cells) {
    const k: Kind = A.kind(n, tick);
    const e = evaluate(surface(k), cap, Math.abs(d));
    if (!e.traversable) {
      if (k === 'deep' && n === cells[0]) expose(a, 1, 0);
      if (j) {
        j.status = 'REPLAN_REQUIRED';
        j.route = [];
        j.rejected = [n];
      }
      a.action = 'stop';
      a.contacts = ['blocked'];
      a.memory.push('blocked ' + k);
      return deny('terrain-' + k);
    }
    risk = Math.max(risk, e.risk);
    energy = Math.max(energy, e.energy);
  }
  if (d && hitsSolid(w, a, d, characterShape(a.id).radius, tick)) {
    if (j) {
      j.status = 'REPLAN_REQUIRED';
      j.route = [];
    }
    a.action = 'stop';
    a.contacts = ['blocked'];
    return deny('solid-collision');
  }
  // Continuous relief and obstacle rules of versioned worlds.
  const hit = d ? A.blocked(a.up, end, characterShape(a.id).radius, cap, tick) : undefined;
  if (hit) {
    if (hit.reason === 'depth') expose(a, 1, 0);
    if (j) {
      j.status = 'REPLAN_REQUIRED';
      j.route = [];
    }
    a.action = 'stop';
    a.contacts = ['blocked'];
    a.memory.push('blocked ' + hit.reason);
    return deny(hit.reason);
  }
  if (a.vitals.energy < energy) {
    a.action = 'rest';
    expose(a, risk, 0);
    return deny('insufficient-energy');
  }
  expose(a, risk, energy);
  if (j) j.exposure = Math.max(j.exposure, risk);
  return d;
}
