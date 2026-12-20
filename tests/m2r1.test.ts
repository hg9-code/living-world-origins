// Phase 12A.1R.2-OPT.4R.4-M2R.1: deterministic planning acceptance
// ("work-1" schedule, route digests) and the browser Web Worker executor
// (transferred results, stale answers ignored, crash / timeout / fallback,
// bounded queue). The Node worker bundle is checked by
// scripts/check-m2r1-host.mjs (it needs real worker threads).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { models, worldOf } from "../src/biosphere/authority";
import { engine } from "../src/host/engine";
import { validateWorld, RegionSnapshotManager, type Planet, type Snapshot } from "../src/planet/state";
import { BrowserWorkerPlanner, type PlanWorker } from "../src/transport/browser-planner";
import { harbours } from "../src/transport/harbours";
import { planVoyage, readyTick, routeDigest, searchWork, workPerTick, type PlanRequest, type PlanResult } from "../src/transport/plan";
import { InlinePlanner, type PlanExecutor, type PlannerStats } from "../src/transport/planner";
import { Run, sailboatScenario } from "../src/transport/scenarios";

const q1 = () => readFileSync("public/models/q1.json", "utf8");
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const strip = (q: Planet) => ({ ...q, session: "", revision: 0 });
const w128 = () => worldOf(128, 73, models.natural7);

/**
 * An executor that computes every route at once but reveals it only after
 * `lag(req)` polls of `result` (one poll per tick from the due tick on):
 * the result first exists at tick `due + lag`. A slow or fast machine,
 * deterministically.
 */
class Lagging implements PlanExecutor {
  submitted: PlanRequest[] = [];
  polls = new Map<string, number>();
  results = new Map<string, PlanResult>();
  constructor(private lag: (req: PlanRequest, r: PlanResult) => number) {}
  submit(req: PlanRequest) {
    if (this.submitted.some((x) => x.id === req.id)) return;
    this.submitted.push(structuredClone(req));
    this.results.set(req.id, planVoyage(w128(), req));
  }
  result(id: string) {
    const r = this.results.get(id);
    if (!r) return undefined;
    const n = (this.polls.get(id) ?? 0) + 1;
    this.polls.set(id, n);
    return n > this.lag(this.submitted.find((x) => x.id === id)!, r) ? r : undefined;
  }
  forget(id: string) {
    this.results.delete(id);
  }
  settle() {
    return Promise.resolve();
  }
  stats(): PlannerStats {
    return { kind: "lagging", submitted: this.submitted.length, finished: 0, failed: 0, timeouts: 0, cancelled: 0, queued: 0, running: 0, searchMs: [], queueMs: [], maxSliceMs: 0 };
  }
  async close() {}
}

/**
 * The M2R sailboat, crewed and loaded at its harbour near A (sealed before
 * its first voyage command), and B's harbour: the A → B search is a real
 * one (thousands of work units), computed once and shared.
 */
let loaded: Promise<{ s: Snapshot; to: { up: [number, number, number]; forward: [number, number, number] } }> | undefined;
function loadedAtA() {
  loaded ??= (async () => {
    const sim = await engine(q1(), { planner: new Lagging(() => 0) });
    let s: Snapshot | undefined;
    try {
      await sailboatScenario(sim, {
        world: "natural7",
        watch: (run) => {
          s = run.frames.find((f) => f.label === "sailboat loaded at A")?.snapshot;
          if (s) throw new Error("captured");
        },
      });
    } catch (e) {
      if ((e as Error).message !== "captured") throw e;
    }
    const p = await sim.restore(s!);
    const kinB = p.regions.flatMap((r) => r.actors).find((a) => a.id === "Kin-B1")!;
    const hB = harbours(w128(), "SAILBOAT", kinB.up, 70)[0];
    return { s: s!, to: { up: hB.up, forward: hB.forward } };
  })();
  return loaded;
}
/** A Run on `sim` continuing from the loaded sailboat, with its voyage to B requested. */
async function sailToB(sim: Awaited<ReturnType<typeof engine>>) {
  const { s, to } = await loadedAtA();
  const run = new Run(sim, 128, false, "natural7");
  run.s = s;
  run.p = await sim.restore(s);
  const r = await run.cmd({ kind: "voyage", vessel: "Vessel-1", to: to.up, dest: "CONTINENT_B", berth: to.forward });
  expect(r.ok).toBe(true);
  return run;
}

test("route digest is stable, executor-independent and sensitive to the route; work-1 ready tick follows the work count", () => {
  const r: PlanResult = { id: "Plan-1", ok: true, reason: "", waypoints: [[1, 0, 0], [0, 1, 0]], metres: 12.5, expanded: 900, repairs: 0, poses: 700, ms: 3 };
  expect(routeDigest(r)).toMatch(/^[0-9a-f]{8}$/);
  expect(routeDigest({ ...r, waypoints: [...r.waypoints] })).toBe(routeDigest(r));
  expect(routeDigest({ ...r, waypoints: [[1, 0, 0], [0, 0, 1]] })).not.toBe(routeDigest(r));
  expect(routeDigest({ ...r, ok: false, reason: "x" })).not.toBe(routeDigest(r));
  expect(searchWork(r)).toBe(2 * 900 + 700);
  expect(readyTick({ tick: 10, due: 12 }, r)).toBe(10 + Math.ceil(2500 / workPerTick));
  expect(readyTick({ tick: 10, due: 12 }, { expanded: 1, poses: 0 })).toBe(12);
});

test("work-1: the acceptance tick, route and world do not depend on when the executor finishes (until the ready tick)", async () => {
  const runs: { tick: number; ready: number; late: number; digest: string; world: string; order: string }[] = [];
  let request: PlanRequest | undefined;
  // Instant, three ticks late, and finishing exactly at the ready tick.
  for (const lag of [() => 0, () => 3, (q: PlanRequest, r: PlanResult) => readyTick(q, r) - q.due]) {
    const exec = new Lagging(lag);
    const sim = await engine(q1(), { planner: exec });
    const run = await sailToB(sim);
    request = exec.submitted[0];
    expect(request.schedule).toBe("work-1");
    await run.advance(400, () => sim.outcomes.some((o) => o.outcome === "accepted"));
    const o = sim.outcomes.find((x) => x.outcome === "accepted")!;
    expect(o).toBeTruthy();
    await run.advance(20);
    runs.push({ tick: o.tick, ready: o.ready!, late: o.late!, digest: o.digest!, world: digest(strip(run.p)), order: JSON.stringify(run.vessel()!.order) });
    validateWorld(run.p);
  }
  const res = planVoyage(w128(), request!);
  // A real search: its ready tick lies well beyond the due tick.
  expect(readyTick(request!, res)).toBeGreaterThan(request!.due + 10);
  for (const x of runs) expect(x).toEqual({ ...runs[0] });
  expect(runs[0].late).toBe(0);
  expect(runs[0].tick).toBe(runs[0].ready);
  expect(runs[0].digest).toBe(routeDigest(res));
}, 300_000);

test("work-1: a result that misses its ready tick is accepted when it arrives and logged late", async () => {
  const exec = new Lagging((q, r) => readyTick(q, r) - q.due + 5);
  const sim = await engine(q1(), { planner: exec });
  const run = await sailToB(sim);
  await run.advance(400, () => sim.outcomes.some((o) => o.outcome === "accepted"));
  const o = sim.outcomes.find((x) => x.outcome === "accepted")!;
  expect(o.late).toBe(5);
  expect(o.tick).toBe(o.ready! + 5);
  expect(run.log("plan-accepted").at(-1)!.detail).toMatch(/#[0-9a-f]{8} late 5$/);
}, 300_000);

test("requests filed before M2R.1 (no schedule) keep the M2R rule: accepted from the due tick; unknown schedules are refused", async () => {
  const exec = new Lagging(() => 0);
  const sim = await engine(q1(), { planner: exec });
  const run = await sailToB(sim);
  // A pre-M2R.1 checkpoint: the same pending request without the field.
  const p = structuredClone(run.p);
  delete p.transport!.plans![0].schedule;
  validateWorld(p);
  let s = await new RegionSnapshotManager().seal(p);
  const due = p.transport!.plans![0].due;
  while ((await sim.restore(s)).regions[0].tick < due) s = await sim.advance(s);
  const o = sim.outcomes.find((x) => x.outcome === "accepted")!;
  expect(o.tick).toBe(due);
  expect(o.ready).toBeUndefined();
  const bad = structuredClone(run.p);
  (bad.transport!.plans![0] as { schedule: string }).schedule = "wall-clock";
  expect(() => validateWorld(bad)).toThrow();
}, 300_000);

/** A fake module worker running the real planner on timers (Node has no Web Worker). */
class FakeWorker implements PlanWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent | Event) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  dead = false;
  static made = 0;
  constructor(private mode: "" | "crash" | "hang" | "slow" = "") {
    FakeWorker.made++;
    setTimeout(() => this.emit({ ready: true }), 0);
  }
  postMessage(m: { id: string; req: PlanRequest }) {
    setTimeout(
      () => {
        if (this.dead) return;
        if (this.mode === "crash") return this.onerror?.(new Event("error"));
        if (this.mode === "hang") return;
        const r = planVoyage(w128(), m.req);
        const points = new Float64Array(r.waypoints.flat());
        this.emit({ id: m.id, result: { ...r, waypoints: [] }, points: points.buffer });
      },
      this.mode === "slow" ? 200 : 1,
    );
  }
  terminate() {
    this.dead = true;
  }
  emit(data: unknown) {
    if (!this.dead) this.onmessage?.({ data } as MessageEvent);
  }
}

test("browser worker planner: transferred routes equal inline routes; stale answers ignored; crash, timeout, fallback and bounds", async () => {
  const sim = await engine(q1(), { planner: new Lagging(() => 0) });
  await sailToB(sim);
  const req = (sim.planner as Lagging).submitted[0];
  const inline = planVoyage(w128(), req);
  // 1. A route through the worker equals the inline route (digest and waypoints).
  {
    const pool = new BrowserWorkerPlanner({ factory: () => new FakeWorker() });
    pool.submit(req);
    await pool.settle([req.id]);
    const r = pool.result(req.id)!;
    expect(r.ok).toBe(true);
    expect(routeDigest(r)).toBe(routeDigest(inline));
    expect(r.waypoints).toEqual(inline.waypoints);
    expect(pool.stats()).toMatchObject({ kind: "browser-worker", finished: 1, fallback: "", transferredBytes: inline.waypoints.length * 24 });
    await pool.close();
  }
  // 2. Cancelling running work: its late answer is ignored, never stored.
  {
    const pool = new BrowserWorkerPlanner({ factory: () => new FakeWorker("slow") });
    pool.submit(req);
    await new Promise((r) => setTimeout(r, 20));
    pool.forget(req.id);
    await new Promise((r) => setTimeout(r, 400));
    expect(pool.result(req.id)).toBeUndefined();
    expect(pool.stats()).toMatchObject({ cancelled: 1, ignored: 1 });
    await pool.close();
  }
  // 3. A crashing worker is replaced and the job retried once, then failed.
  {
    const pool = new BrowserWorkerPlanner({ factory: () => new FakeWorker("crash"), maxCrashes: 5 });
    pool.submit(req);
    await pool.settle([req.id]);
    expect(pool.result(req.id)).toMatchObject({ ok: false, reason: "planner worker failed" });
    expect(pool.stats().crashes).toBe(2);
    await pool.close();
  }
  // 4. Repeated failures: the main-thread fallback takes over and still plans.
  {
    const pool = new BrowserWorkerPlanner({ factory: () => new FakeWorker("crash"), maxCrashes: 2 });
    pool.submit(req);
    await pool.settle([req.id]);
    const r = pool.result(req.id)!;
    expect(routeDigest(r)).toBe(routeDigest(inline));
    expect(pool.stats()).toMatchObject({ kind: "browser-worker→inline", fallback: "2 worker failures" });
    await pool.close();
  }
  // 5. A hung search times out: the worker is terminated, the request fails.
  {
    const pool = new BrowserWorkerPlanner({ factory: () => new FakeWorker("hang"), timeoutMs: 100 });
    pool.submit(req);
    await pool.settle([req.id]);
    expect(pool.result(req.id)).toMatchObject({ ok: false, reason: "planning timeout" });
    expect(pool.stats().timeouts).toBe(1);
    await pool.close();
  }
  // 6. No module workers at all (old browser): main thread, reason reported.
  {
    const pool = new BrowserWorkerPlanner({ factory: null });
    expect(pool.stats().fallback).toBe("module workers unavailable");
    pool.submit(req);
    await pool.settle([req.id]);
    expect(routeDigest(pool.result(req.id)!)).toBe(routeDigest(inline));
    await pool.close();
  }
  // 7. Bounded queue: requests beyond maxQueue fail at once.
  {
    const pool = new BrowserWorkerPlanner({ factory: () => new FakeWorker("hang"), maxQueue: 2, timeoutMs: 50 });
    for (let i = 1; i <= 4; i++) pool.submit({ ...req, id: "Plan-" + (100 + i) });
    expect(pool.result("Plan-104")).toMatchObject({ ok: false, reason: "planner queue full" });
    await pool.settle();
    await pool.close();
  }
  // The inline planner gives the same digest (all executors agree).
  const sliced = new InlinePlanner();
  sliced.submit(req);
  await sliced.settle([req.id]);
  expect(routeDigest(sliced.result(req.id)!)).toBe(routeDigest(inline));
}, 300_000);
