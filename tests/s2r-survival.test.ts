// Phase 12A-S2R: forage-2 survival navigation (natural9) — private spatial
// memory, obstacle-loop detection and recovery, experience-based water
// navigation — and the natural8 behaviour it must leave untouched.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { models, natural8Model, natural9Model, sameModel, validModel, worldOf } from "../src/biosphere/authority";
import { engine } from "../src/host/engine";
import { validateWorld, type Planet } from "../src/planet/state";
import { migrateWorld } from "../src/planet/world-migration";
import { forageRules } from "../src/survival/rules";
import { cues, emptyMemory, forage2, type SurvivalObservation } from "../src/survival/forage";
import { barred, emptyMap, escapeOf, followOf, navigate, navLimits, placeKind, tileOf, type NavView } from "../src/survival/navigate";
import { navView, notePlace } from "../src/survival/step";
import { validRecord, validSurvivor } from "../src/survival/record";
import { drinkNear, setFreshFilter } from "../src/survival/water";
import { survivalEpisode } from "../src/survival/reward";

const q1 = () => readFileSync("public/models/q1.json", "utf8");
const O = "00000000-0000-4000-8000-0000000000a1";
const planet = (s: { data: string }) => JSON.parse(s.data) as Planet;
/** Digest of a snapshot without its random session id. */
const blind = (s: { data: string }) => {
  const p = JSON.parse(s.data);
  p.session = "";
  return createHash("sha256").update(JSON.stringify(p)).digest("hex").slice(0, 16);
};
/**
 * One engine and two shared runs (natural8 to tick 200, natural9 to tick
 * 150), so the file adds little load to the parallel suite. Tests only
 * read them (snapshots are immutable; planets are parsed copies).
 */
const shared = (() => {
  let p: Promise<{ sim: Awaited<ReturnType<typeof engine>>; n8: { data: string; hash: string }; n9: { data: string; hash: string }; n9at30: { data: string; hash: string } }> | null = null;
  return () =>
    (p ??= (async () => {
      const sim = await engine(q1());
      let n8 = await sim.create(O, 73, false, { model: models.natural8, radius: 128 });
      for (let t = 1; t <= 200; t++) n8 = await sim.advance(n8);
      let n9 = await sim.create(O, 73, false, { model: models.natural9, radius: 128 });
      let n9at30 = n9;
      for (let t = 1; t <= 150; t++) {
        n9 = await sim.advance(n9);
        if (t === 30) n9at30 = n9;
      }
      return { sim, n8, n9, n9at30 };
    })());
})();
const view = (v: Partial<NavView> = {}): NavView => ({ water: [], food: [], barriers: [], goal: null, stuck: false, novel: 0, ...v });
const obs = (thirst: number, hunger = 0.1, extra: Partial<SurvivalObservation> = {}): SurvivalObservation => ({
  version: 2,
  tick: 10,
  sampledAt: 10,
  vision: [],
  hearing: [],
  touch: ["ground"],
  proprioception: { orientation: 0, speed: 0, direction: 0, balanced: true },
  physiology: { hunger, thirst, fatigue: 0, energy: 1, temperature: 37, health: 1 },
  carry: { food: 0, kg: 0 },
  recall: { water: null, food: null },
  ...extra,
});

test("natural9 is natural8 with forage-2 only; rule ids are versioned, natural8 unchanged", () => {
  expect(forageRules).toEqual(["forage-1", "forage-2"]);
  expect(natural8Model.forage).toBe("forage-1");
  expect({ ...natural9Model, forage: "forage-1" }).toEqual(natural8Model);
  expect(natural9Model.forage).toBe("forage-2");
  expect(models.natural9).toBe(natural9Model);
  expect(validModel(natural9Model)).toBe(true);
  expect(validModel({ ...natural9Model, forage: "forage-3" } as never)).toBe(false);
  expect(sameModel(natural8Model, natural9Model)).toBe(false);
  expect(survivalEpisode("Kin-A1", 100).world).toBe("natural8");
  expect(survivalEpisode("Kin-A1", 100, 73, 128, "natural9").world).toBe("natural9");
});

test("natural8 trajectory is pinned: forage-1 and the faster water queries change nothing", async () => {
  // Session-blind digests recorded on main (3408c47) before any S2R change.
  const { n8: s } = await shared();
  expect(blind(s)).toBe("ace0a910dc2fe828");
  expect(planet(s).regions.every((r) => r.actors.every((a) => (a as unknown as { forage: { map?: unknown } }).forage.map === undefined))).toBe(true);
}, 240000);

test("the fresh-cell prefilter and the cell skip leave drinking places identical", () => {
  const w = worldOf(128, 73, natural9Model);
  let seed = 99;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const points: number[][] = [];
  while (points.length < 60) {
    const z = rnd() * 2 - 1,
      t = rnd() * 2 * Math.PI,
      r = Math.sqrt(1 - z * z);
    points.push([r * Math.cos(t), r * Math.sin(t), z]);
  }
  const run = () => points.map((p) => JSON.stringify([drinkNear(w, p as never, 9), drinkNear(w, p as never, 40), drinkNear(w, p as never, 1.5, true)]));
  const fast = run();
  setFreshFilter(false);
  try {
    expect(run()).toEqual(fast);
  } finally {
    setFreshFilter(true);
  }
}, 240000);

test("navigate: loop detection flips the side, starts an escape and is bounded", () => {
  const m = emptyMap();
  const r = navigate(m, view({ stuck: true, novel: 1.2 }), 0.1, false);
  expect(r.loop).toBe(true);
  expect(r.escape).toBe(1.2);
  expect(m.side).toBe(-1);
  expect(m.loops).toBe(1);
  expect(m.escape).toBe(escapeOf(1));
  // Along visible water instead of the least-walked direction.
  const w = navigate(emptyMap(), view({ stuck: true }), 0, false, 0.5);
  expect(Math.abs(w.escape! - (0.5 - Math.PI / 2))).toBeLessThan(1e-9);
  for (let i = 0; i < 20; i++) navigate(m, view({ stuck: true }), null, false);
  expect(m.loops).toBe(navLimits.maxLoops);
  expect(m.escape).toBeLessThanOrEqual(navLimits.maxEscape);
  expect([1, 2, 3, 4].map(followOf)).toEqual([60, 120, 120, 120]);
  expect([1, 2, 3, 4, 8].map(escapeOf)).toEqual([40, 80, 160, 320, 320]);
});

test("navigate: wall following keeps one side for a fixed budget and leaves towards the target", () => {
  const m = emptyMap();
  // Touching: turns left (wall on the right), budget set once.
  expect(navigate(m, view(), 0, true).proposal).toBe("left");
  expect(m.follow).toBe(followOf(0));
  expect(navigate(m, view(), 0, true).proposal).toBe("left");
  expect(m.follow).toBe(followOf(0) - 1);
  // Free again: hugs the wall (moves, leaning back every 4th tick)...
  const props = [] as string[];
  for (let i = 0; i < 4; i++) props.push(navigate(m, view(), -1.5, false).proposal);
  expect(props).toContain("move");
  // ...and leaves as soon as the target is no longer on the wall's side.
  for (let i = 0; i < 6; i++) navigate(m, view(), -1.5, false);
  const leave = navigate(m, view(), 0.2, false);
  expect(leave.proposal).toBe("move");
  expect(m.follow).toBe(0);
});

test("navigate: a target behind a remembered nearby barrier is explored around, not retried", () => {
  const v = view({ barriers: [{ bearing: 0.1, distanceBand: 1 }], novel: -1.6 });
  expect(barred(v, 0)).toBe(true);
  expect(barred(v, 2)).toBe(false);
  expect(navigate(emptyMap(), v, 0, false).proposal).toBe("right");
  expect(navigate(emptyMap(), view({ barriers: [{ bearing: 0.1, distanceBand: 2 }] }), 0, false).proposal).toBe("move");
});

test("forage-2 decisions use only bearings and bands; heard water is dropped after repeated dead ends", () => {
  const mem = emptyMemory(true);
  // Knowing no drinking place, it starts looking for water earlier (scout).
  const heard = obs(navLimits.scout, 0.1, { hearing: [{ bearing: 1.0, distanceBand: 3, kind: "water" }] as never });
  expect(forage2(heard, mem, "stop", false, view()).goal).toBe("water");
  expect(forage2(obs(navLimits.scout - 0.01), emptyMemory(true), "stop", false, view()).goal).toBe("none");
  // With a remembered drinking place the usual need threshold applies again.
  const known = view({ water: [{ bearing: 0, distanceBand: 2, uses: 1 }] });
  expect(forage2(obs(navLimits.scout), emptyMemory(true), "stop", false, known).goal).toBe("none");
  // Following the sound...
  const m2 = emptyMemory(true);
  expect(forage2(heard, m2, "stop", false, view({ novel: -2 })).proposal).toBe("left");
  // ...until it has looped `deaf` times without relief: then it explores.
  m2.map!.loops = navLimits.deaf;
  expect(forage2(heard, m2, "stop", false, view({ novel: -2 })).proposal).toBe("right");
  // Visible water in reach is drunk.
  const see = obs(0.6, 0.1, { vision: [{ bearing: 0, distanceBand: 0, angularSize: 1.2, hue: cues.water }] as never });
  expect(forage2(see, emptyMemory(true), "stop", false, view()).proposal).toBe("drink");
});

test("spatial memory is private host-side state: bounded, merged, and never handed to the decision as coordinates", async () => {
  const p = planet((await shared()).n9);
  const w = worldOf(128, 73, natural9Model);
  const a = p.regions.flatMap((r) => r.actors)[0] as unknown as Parameters<typeof navView>[1] & { forage: ReturnType<typeof emptyMemory> };
  const m = a.forage.map!;
  expect(m.tiles.length).toBeGreaterThan(0);
  // Merge within 3 m, LRU forgetting beyond the cap, uses capped.
  const before = m.places.length;
  notePlace(w, m, a.up, placeKind.water, 200);
  notePlace(w, m, a.up, placeKind.water, 201);
  expect(m.places.length).toBe(before + 1);
  expect(m.places.at(-1)![4]).toBe(2);
  for (let i = 0; i < 40; i++) notePlace(w, m, w.travel({ up: a.up, forward: a.forward }, 5 * (i + 1)).up, placeKind.food, 300 + i);
  expect(m.places.length).toBe(navLimits.places);
  const v = navView(w, a, m);
  expect(Object.keys(v).sort()).toEqual(["barriers", "food", "goal", "novel", "stuck", "water"]);
  expect(v.food.length).toBeLessThanOrEqual(3);
  const json = JSON.stringify(v);
  expect(json).not.toMatch(/"(x|y|z|up|id|units|stock|tick|d)"/);
  for (const x of [...v.water, ...v.food, ...v.barriers]) {
    expect(Math.abs(x.bearing)).toBeLessThanOrEqual(Math.PI);
    expect([0, 1, 2, 3]).toContain(x.distanceBand);
  }
  // Tile keys are 4 m cells of its own position.
  expect(tileOf(a.up, 128)).toBe(tileOf(a.up.map((c: number) => c + 1e-9) as never, 128));
}, 240000);

test("natural9 checkpoints validate the memory schema, replay deterministically and refuse tampering", async () => {
  const { sim, n9: s } = await shared();
  const p = planet(s);
  expect(p.survival!.forage).toBe("forage-2");
  expect(validRecord(p.survival!, "forage-2")).toBe(true);
  expect(validRecord(p.survival!, "forage-1")).toBe(false);
  for (const a of p.regions.flatMap((r) => r.actors)) expect(validSurvivor(a as never, "forage-2")).toBe(true);
  expect(() => validateWorld(p)).not.toThrow();
  // Replay from a restored checkpoint.
  await sim.restore(JSON.parse(JSON.stringify(s)));
  let a = s,
    b = JSON.parse(JSON.stringify(s));
  for (let i = 0; i < 40; i++) {
    a = await sim.advance(a);
    b = await sim.advance(b);
  }
  expect(blind(a)).toBe(blind(b));
  // Tampered memory: out-of-range keys, too many places, non-unit vectors.
  const bad = (f: (m: ReturnType<typeof emptyMap>) => void) => {
    const q = structuredClone(p);
    f((q.regions.flatMap((r) => r.actors)[0] as unknown as { forage: { map: ReturnType<typeof emptyMap> } }).forage.map);
    try {
      validateWorld(q);
      return true;
    } catch {
      return false;
    }
  };
  expect(bad((m) => (m.places = Array.from({ length: navLimits.places + 1 }, () => [0, 1, 0, 0, 1, 0])))).toBe(false);
  expect(bad((m) => m.places.push([0, 2, 0, 0, 1, 0]))).toBe(false);
  expect(bad((m) => (m.loops = navLimits.maxLoops + 1))).toBe(false);
  expect(bad((m) => ((m as { extra?: number }).extra = 1))).toBe(false);
  expect(bad((m) => (m.side = 0 as never))).toBe(false);
}, 240000);

test("natural8 ⇄ natural9 migration adds an empty memory and refuses to drop a used one", async () => {
  const { sim, n8: s, n9at30: u } = await shared();
  const p8 = planet(s);
  const up = migrateWorld(structuredClone(p8), natural9Model, {}, s.hash);
  const n9 = up.planet;
  expect(n9.survival!.forage).toBe("forage-2");
  for (const [x, y] of n9.regions.flatMap((r) => r.actors).map((a, i) => [a, p8.regions.flatMap((r) => r.actors)[i]] as const)) {
    expect(x.id).toBe(y.id);
    expect(x.vitals).toEqual(y.vitals);
    expect(x.memory).toEqual(y.memory);
    expect((x as unknown as { forage: { map: unknown } }).forage.map).toEqual(emptyMap());
  }
  expect(up.report.survival).toBeDefined();
  expect(() => validateWorld(n9)).not.toThrow();
  // Fresh natural9 world back down: allowed.
  const fresh = planet(await sim.create(O, 73, false, { model: models.natural9, radius: 128 }));
  const down = migrateWorld(structuredClone(fresh), natural8Model).planet;
  expect(down.survival!.forage).toBe("forage-1");
  expect(down.regions.every((r) => r.actors.every((a) => (a as unknown as { forage: { map?: unknown } }).forage.map === undefined))).toBe(true);
  // A natural9 world with remembered ground: refused.
  expect(() => migrateWorld(planet(u), natural8Model)).toThrow(/Cannot drop forage-2/);
}, 240000);
