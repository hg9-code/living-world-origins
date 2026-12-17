import { integrate, forget, arms, createMind, type Arm } from './memory';
import { exploration } from './learning';
import {
  initial,
  simulate,
  type Actor,
  type Region,
} from '../planet/simulation';
import { SphericalWorld } from '../planet/geometry';
import { random, type Table } from '../rl/policy';
import { prevalence } from './social';
import { validateMind } from './checkpoint';

function hungry(a: Actor) {
  a.vitals = { ...a.vitals, hunger: 0.85, thirst: 0.1 };
}
function lesson(table: Table, seed: number) {
  const w = new SphericalWorld(32, seed);
  let r = initial(w, 'E', 'lab');
  const teacher = r.actors[1];
  teacher.brain = createMind(teacher.id);
  Object.assign(teacher, w.travel(teacher, 1.25));
  r.actors = [teacher];
  r.tick = seed * 30;
  for (let i = 0; i < 20; i++) {
    hungry(r.actors[0]);
    r = simulate(r, table);
    if (r.actors[0].meals === 2) return r;
  }
  throw Error('Lesson incomplete');
}
export function trial(table: Table, seed: number, arm: Arm | 'baseline') {
  let r = lesson(table, seed);
  const w = new SphericalWorld(r.radius, seed),
    rng = random(seed);
  const teacher = r.actors[0],
    student = initial(w, 'E', 'lab').actors[1];
  student.id = 'Fern-F';
  if (arm !== 'baseline') student.brain = createMind(student.id, arm);
  hungry(student);
  Object.assign(student, w.travel(student, 1.01 + 0.16 * rng()));
  r.actors = [student, teacher];
  r.patches[0].stock = 3;
  // The learned gesture and utterance are available for one tick.
  r = simulate(r, table);
  const first = Number(r.actors[0].meals > 0),
    signals = r.actors[0].brain?.observations ?? 0;
  const cohort = prevalence(
    r.actors.map((x) => x.brain!).filter(Boolean),
    32,
    'consume',
  );
  r.actors.length = 1;
  let steps = 1;
  while (!r.actors[0].meals && steps < 8) {
    r = simulate(r, table);
    steps++;
  }
  const routeTrial = () => {
    const fork = structuredClone(r),
      actor = fork.actors[0];
    if (!actor.meals) return 0;
    hungry(actor);
    Object.assign(actor, w.travel(actor, -0.7));
    actor.forward = actor.forward.map((x) => -x) as typeof actor.forward;
    if (actor.brain) {
      integrate(actor.brain, w.radius, 0, -0.7);
      integrate(actor.brain, w.radius, Math.PI, 0);
    }
    let route = fork;
    for (let i = 0; i < 16; i++) {
      route = simulate(route, table);
      if (route.actors[0].meals > actor.meals) return 1;
    }
    return 0;
  };
  const routeSuccess = routeTrial();
  const acquired = Number(r.actors[0].meals > 0);
  const learned = r.actors[0].brain;
  if (learned) {
    validateMind(learned, student.id, r.tick);
    r.actors[0].brain = JSON.parse(JSON.stringify(learned));
  }
  // Held-out approach distance. Change pose in a fresh trial,
  // removing the old local bearing since the relocation was not sensed.
  const a = r.actors[0];
  if (a.brain) for (const link of a.brain.links) link.place = null;
  const unseen = new SphericalWorld(32, seed + 10000);
  const target = initial(unseen, 'E', 'lab');
  const d = 1.2 + random(seed + 10000)() * 1.5;
  Object.assign(a, unseen.travel(target.actors[1], 2 - d));
  hungry(a);
  target.actors = [a];
  target.tick = r.tick;
  const meals = a.meals;
  r = target;
  let duration = 0;
  while (duration < 24 && r.actors[0].meals === meals) {
    r = simulate(r, table);
    duration++;
  }
  const b = r.actors[0],
    m = b.brain,
    success = Number(b.meals > meals);
  const adoption = m?.adoptions[0];
  return {
    routeSuccess,
    first,
    signals,
    acquired,
    steps,
    transferred: Number(
      learned?.adoptions.some((x) => x.method !== 'direct') ?? false,
    ),
    prevalence: cohort.events.length / 2,
    retained: Number(
      !!adoption && adoption.count >= 2 && adoption.method !== 'direct',
    ),
    success,
    duration,
    efficiency: (success * (Math.ceil((d - 1) / 0.1) + 1)) / duration,
    alive: Number(b.vitals.health > 0),
    hits: m?.hits ?? 0,
    recalls: m?.recalls ?? 0,
    explore: m ? exploration(m) : 0,
    bytes: m ? JSON.stringify(m).length : 0,
  };
}
export function study(table: Table, n = 64) {
  return (['baseline', ...arms] as const).map((arm) => {
    const rows = Array.from({ length: n }, (_, i) => trial(table, i + 1, arm));
    const mean: Record<string, number> = {},
      sd: Record<string, number> = {};
    for (const k of Object.keys(rows[0]) as (keyof (typeof rows)[number])[]) {
      const avg = rows.reduce((s, x) => s + x[k], 0) / n;
      mean[k] = +avg.toFixed(4);
      sd[k] = +Math.sqrt(
        rows.reduce((s, x) => s + (x[k] - avg) ** 2, 0) / n,
      ).toFixed(4);
    }
    return { arm, n, mean, sd };
  });
}
export function lifetime(table: Table) {
  let r = initial(new SphericalWorld(), 'E', 'lab');
  const a = r.actors[1];
  a.brain = createMind(a.id);
  r.actors = [a];
  hungry(a);
  const step = () => {
    r = simulate(r, table);
    return r.actors[0];
  };
  for (let i = 0; i < 40 && !r.actors[0].meals; i++) step();
  const first = r.tick;
  const retreat = () => {
    // Controlled displacement using physical motor feedback.
    const b = r.actors[0],
      w = new SphericalWorld();
    Object.assign(b, w.travel(b, -0.6));
    integrate(b.brain!, w.radius, 0, -0.6);
    hungry(b);
  };
  retreat();
  const checkpoint = JSON.stringify(r);
  const restored: Region = JSON.parse(checkpoint);
  validateMind(restored.actors[0].brain!, a.id, restored.tick);
  r = restored;
  const identical = JSON.stringify(r) === checkpoint;
  for (let i = 0; i < 20 && r.actors[0].meals < 2; i++) step();
  const revisited = r.actors[0].meals;
  retreat();
  r.patches[0].stock = 0;
  const route: string[] = [];
  for (let i = 0; i < 8; i++) route.push(step().brain!.strategy);
  const mind = r.actors[0].brain!;
  const stale = structuredClone(mind);
  forget(stale, r.tick + 320);
  const retained = stale.links.length;
  forget(stale, r.tick + 700);
  return {
    first,
    identical,
    revisited,
    route,
    invalidated: mind.links.every((x) => !x.place),
    retained,
    expired: stale.links.length,
  };
}
