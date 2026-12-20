// Phase 12A.1R.2-OPT.4R.4-M2R: asynchronous hull-aware voyage planning
// (natural7 / vessels-2). Planning requests, acceptance only at the due
// tick, stale / failed / timed-out results, deterministic hull-clear routes,
// replanning, landing / berth / cargo reservations, boarding and landing
// with reservations, cargo conservation, checkpoints with a pending plan,
// natural6 ⇄ natural7 migration and restored == uninterrupted runs.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { models, natural6Model, natural7Model, sameModel, validModel, worldOf } from "../src/biosphere/authority";
import { engine } from "../src/host/engine";
import { region } from "../src/planet/geometry";
import { RegionSnapshotManager, validateWorld, type Planet } from "../src/planet/state";
import { migrateWorld } from "../src/planet/world-migration";
import { requiredDepth, vesselCatalog, vesselProfile } from "../src/transport/catalog";
import { harbours } from "../src/transport/harbours";
import { checkRoute, hullFits, planMargin, planVoyage, type PlanRequest, type PlanResult } from "../src/transport/plan";
import { InlinePlanner, type PlanExecutor, type PlannerStats } from "../src/transport/planner";
import { boatScenario, raftScenario, Run, sailboatScenario } from "../src/transport/scenarios";
import { authority } from "../src/biosphere/authority";
import { walker } from "../src/biosphere/terrain";
import { walkRoute } from "../src/transport/route";
import { payloadOf, planningTicks, resolvePlans, type Vessel } from "../src/transport/vessels";

const q1 = () => readFileSync("public/models/q1.json", "utf8");
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const strip = (q: Planet) => ({ ...q, session: "", revision: 0 });

/** A scripted executor: records submissions; results come from `answer`. */
class Scripted implements PlanExecutor {
  submitted: PlanRequest[] = [];
  results = new Map<string, PlanResult>();
  forgotten: string[] = [];
  constructor(private answer: (req: PlanRequest) => PlanResult | null) {}
  submit(req: PlanRequest) {
    if (this.submitted.some((x) => x.id === req.id)) return;
    this.submitted.push(structuredClone(req));
    const r = this.answer(req);
    if (r) this.results.set(req.id, r);
  }
  result(id: string) {
    return this.results.get(id);
  }
  forget(id: string) {
    this.forgotten.push(id);
    this.results.delete(id);
  }
  settle() {
    return Promise.resolve();
  }
  stats(): PlannerStats {
    return { kind: "scripted", submitted: this.submitted.length, finished: this.results.size, failed: 0, timeouts: 0, cancelled: 0, queued: 0, running: 0, searchMs: [], queueMs: [], maxSliceMs: 0 };
  }
  async close() {}
}
const failed = (id: string, reason: string): PlanResult => ({ id, ok: false, reason, waypoints: [], metres: 0, expanded: 0, repairs: 0, poses: 0, ms: 0 });

/** A natural7 boat near B's founders with Kin-B1 aboard, and a coastal berth 15–60 m on. */
async function boatAtB(sim: Awaited<ReturnType<typeof engine>>) {
  const run = await new Run(sim, 128, false, "natural7").start();
  const A = authority(run.w);
  const kin = run.actor("Kin-B1")!.up;
  const list = harbours(run.w, "BOAT", run.wild("Hare-10")!.up, 60, 400, 8).filter((h) => walkRoute(run.w, A.blocked, 0.275, walker, kin, h.landing, 150).ok);
  const hc = list[0];
  expect((await run.cmd({ kind: "launch", type: "BOAT", at: hc.up, forward: hc.forward, owner: "community:CONTINENT_B" })).ok).toBe(true);
  await run.cmd({ kind: "walk", entity: "Kin-B1", to: hc.landing });
  await run.walks();
  expect((await run.cmd({ kind: "board", vessel: "Vessel-1", entity: "Kin-B1" })).ok).toBe(true);
  const dest = harbours(run.w, "BOAT", hc.up, 200, 400, 12).find((h) => h.metres >= 15 && h.metres <= 60)!;
  expect(dest).toBeTruthy();
  return { run, hc, dest, list };
}

test("natural7 = natural5 + vessels-2 + cargo-1; natural6 keeps vessels-1", () => {
  expect(natural7Model.transport).toBe("vessels-2");
  expect(natural7Model.cargo).toBe("cargo-1");
  expect(natural6Model.transport).toBe("vessels-1");
  expect(models.natural7).toBe(natural7Model);
  expect(validModel(natural7Model)).toBe(true);
  expect(sameModel(natural6Model, natural7Model)).toBe(false);
  expect(vesselCatalog.id).toBe("vessels-1"); // the catalog (limits) is shared, unchanged
});

test("voyage files a request; the tick never plans; the route is accepted only at the due tick", async () => {
  const exec = new Scripted(() => null);
  const sim = await engine(q1(), { planner: exec });
  const { run, dest } = await boatAtB(sim);
  const r = await run.cmd({ kind: "voyage", vessel: "Vessel-1", to: dest.up, dest: "coast", berth: dest.forward });
  expect(r.ok).toBe(true);
  const { request, due, deadline } = (r as { detail: { request: string; due: number; deadline: number } }).detail;
  expect(due).toBe(run.tick() + planningTicks.due);
  expect(deadline).toBe(run.tick() + planningTicks.deadline);
  // Handed to the executor after sealing, with every field the brief lists.
  const req = exec.submitted.find((x) => x.id === request)!;
  expect(req).toMatchObject({ vessel: "Vessel-1", type: "BOAT", purpose: "voyage", attempt: 0, world: { seed: 73, radius: 128 } });
  for (const k of ["from", "start", "goal", "payloadKg", "draft", "energy", "maxMetres", "region", "epoch", "tick"]) expect(req).toHaveProperty(k);
  expect(req.world.model.transport).toBe("vessels-2");
  expect(run.vessel()!.order).toBeNull();
  // A second request for the same vessel is refused while one is pending.
  expect(await run.cmd({ kind: "voyage", vessel: "Vessel-1", to: dest.up, dest: "coast", berth: dest.forward })).toMatchObject({ ok: false, reason: expect.stringMatching(/already being planned/) });
  // The berth is reserved (pending) from the request on.
  expect(run.p.transport!.reservations!.filter((x) => x.kind === "berth" && x.holder === "Vessel-1")).toMatchObject([{ state: "pending" }]);
  // The result is ready at once, but the order only appears at the due tick.
  const w = worldOf(128, 73, models.natural7);
  exec.results.set(request, planVoyage(w, req));
  await run.advance(due - run.tick() - 1);
  expect(run.vessel()!.order).toBeNull();
  await run.advance(1);
  expect(run.tick()).toBe(due);
  expect(run.vessel()!.order).toMatchObject({ dest: "coast", index: 0, waiting: "", replans: 0 });
  expect(sim.outcomes.at(-1)).toMatchObject({ id: request, outcome: "accepted", tick: due });
  expect(exec.forgotten).toContain(request);
  expect(run.p.transport!.plans).toEqual([]);
  // The voyage then completes; the berth becomes held on arrival.
  await run.sail(800);
  expect(run.log("arrived").length).toBe(1);
  expect(run.p.transport!.reservations!.filter((x) => x.kind === "berth" && x.holder === "Vessel-1")).toMatchObject([{ state: "held" }]);
  validateWorld(run.p);
}, 300_000);

test("stale results are rejected (epoch, payload, hull moved) and replanned; a failed or timed-out plan frees the berth", async () => {
  const sim = await engine(q1(), { planner: new Scripted(() => null) });
  const { run, dest } = await boatAtB(sim);
  await run.cmd({ kind: "voyage", vessel: "Vessel-1", to: dest.up, dest: "coast", berth: dest.forward });
  const w = worldOf(128, 73, models.natural7);
  const base = run.p;
  const req = base.transport!.plans![0];
  const good = planVoyage(w, req);
  expect(good.ok).toBe(true);
  const due = (p: Planet) => p.regions.forEach((r) => (r.tick = req.due));
  const fresh = () => {
    const p = structuredClone(base);
    due(p);
    return p;
  };
  // Authority epoch changed (a transfer or a fork happened meanwhile).
  let p = fresh();
  p.regions.find((r) => r.id === req.region)!.epoch++;
  let out = resolvePlans(p, w, () => good);
  expect(out).toMatchObject([{ outcome: "stale", detail: "authority epoch changed: replanning" }]);
  expect(p.transport!.plans).toHaveLength(1);
  expect(p.transport!.plans![0]).toMatchObject({ attempt: 1, purpose: "voyage" });
  expect(p.transport!.plans![0].id).not.toBe(req.id);
  expect(p.regions.flatMap((r) => (r.vessels ?? []) as Vessel[])[0].order).toBeNull();
  // Payload changed (cargo loaded after the request).
  p = fresh();
  const v = p.regions.flatMap((r) => (r.vessels ?? []) as Vessel[])[0];
  v.cargo.push({ id: "Item-77", type: "stone", qty: 5, kg: 45, owner: "community:CONTINENT_B", slot: 0 } as never);
  out = resolvePlans(p, w, () => good);
  expect(out[0]).toMatchObject({ outcome: "stale", detail: "payload changed: replanning" });
  expect(p.transport!.plans![0].payloadKg).toBe(payloadOf(v));
  // Hull moved (drifted more than 1 m since the request).
  p = fresh();
  const u = p.regions.flatMap((r) => (r.vessels ?? []) as Vessel[])[0];
  u.up = w.travel({ up: u.up, forward: u.forward }, 2).up;
  out = resolvePlans(p, w, () => good);
  expect(out[0].detail).toBe("hull moved: replanning");
  // Too many stale attempts: given up, berth released.
  p = fresh();
  p.transport!.plans![0].attempt = planningTicks.staleAttempts;
  p.regions.find((r) => r.id === req.region)!.epoch++;
  out = resolvePlans(p, w, () => good);
  expect(out[0]).toMatchObject({ outcome: "stale", detail: "authority epoch changed" });
  expect(p.transport!.plans).toEqual([]);
  expect(p.transport!.reservations!.some((x) => x.kind === "berth")).toBe(false);
  // Worker failure → failed: no order, berth freed.
  p = fresh();
  out = resolvePlans(p, w, (id) => failed(id, "planner error"));
  expect(out[0]).toMatchObject({ outcome: "failed", detail: "planner error" });
  expect(p.transport!.reservations!.some((x) => x.kind === "berth")).toBe(false);
  // Nothing by the deadline → timeout.
  p = fresh();
  p.regions.forEach((r) => (r.tick = req.deadline + 1));
  out = resolvePlans(p, w, () => undefined);
  expect(out[0]).toMatchObject({ outcome: "timeout" });
  expect(p.transport!.plans).toEqual([]);
  expect(p.transport!.reservations!.some((x) => x.kind === "berth")).toBe(false);
  // Before the due tick a finished result waits.
  p = structuredClone(base);
  expect(resolvePlans(p, w, () => good)).toEqual([]);
  expect(p.transport!.plans).toHaveLength(1);
  validateWorld(p);
}, 300_000);

test("hull-aware routes are deterministic and clear the physics hull outline; the planner sees shoals the centre line misses", async () => {
  const sim = await engine(q1(), { planner: new Scripted(() => null) });
  const { run, dest } = await boatAtB(sim);
  await run.cmd({ kind: "voyage", vessel: "Vessel-1", to: dest.up, dest: "coast", berth: dest.forward });
  const req = run.p.transport!.plans![0];
  const w = worldOf(128, 73, models.natural7);
  const a = planVoyage(w, req);
  const b = planVoyage(w, structuredClone(req));
  expect(a.ok).toBe(true);
  expect(digest(a.waypoints)).toBe(digest(b.waypoints));
  // Time-sliced in 1 ms pieces: the same route.
  const sliced = new InlinePlanner(1);
  sliced.submit(req);
  await sliced.settle([req.id]);
  expect(digest(sliced.result(req.id)!.waypoints)).toBe(digest(a.waypoints));
  // The whole route passes the planner's own sweep (every 0.5 m, ± cross-track, corners swung).
  expect(checkRoute(w, "BOAT", req.payloadKg, a.waypoints)).toBeNull();
  // The 11-point physics outline floats at every interior waypoint heading along the route.
  const p = vesselProfile("BOAT");
  const need = requiredDepth(p, req.payloadKg);
  for (let i = 1; i < a.waypoints.length - 2; i++) {
    const heading = (x: number[], y: number[]) => {
      const d = [y[0] - x[0], y[1] - x[1], y[2] - x[2]];
      const k = d[0] * x[0] + d[1] * x[1] + d[2] * x[2];
      return [d[0] - k * x[0], d[1] - k * x[1], d[2] - k * x[2]] as [number, number, number];
    };
    expect(hullFits(w, p, need, a.waypoints[i], heading(a.waypoints[i], a.waypoints[i + 1])), "waypoint " + i).toBe("");
  }
  expect(planMargin).toBeGreaterThan(0);
  await sliced.close();
}, 300_000);

test("natural7 sailboat A → B → C → A: three arrivals, no held moves, no teleport, cargo conserved; mid-voyage restore replays identically", async () => {
  const sim = await engine(q1());
  let mid: { s: Awaited<ReturnType<typeof sim.advance>> } | null = null;
  const S = await sailboatScenario(sim, {
    world: "natural7",
    midVoyage: async (run) => {
      mid = { s: run.s };
    },
  });
  const { run, results, legs } = S;
  for (const [k, r] of Object.entries(results)) expect(r.ok, k + ": " + (!r.ok ? r.reason : "")).toBe(true);
  for (const leg of legs) {
    expect(leg.planned?.ok, leg.dest).toBe(true);
    expect(leg.arrived, leg.dest).toBe(true);
    expect(leg.distance).toBeLessThan(1);
  }
  const p = vesselProfile("SAILBOAT");
  expect(run.maxStep).toBeLessThanOrEqual((p.maxSpeed + p.maxCurrent) * vesselCatalog.dt + 1e-3);
  const t = run.p.transport!;
  expect(t.stats.arrivals).toBe(3);
  // The hull-aware routes and helm keep the hull off the shoals (M2 on the same scenario: 26 held moves).
  expect(t.stats.collisions).toBe(0);
  expect(run.log("held").length).toBe(0);
  const v = run.vessel()!;
  expect(run.p.regions.find((r) => (r.vessels ?? []).some((x) => x.id === v.id))!.id).toBe(region(v.up));
  const count = (type: string) =>
    v.cargo.filter((c) => c.type === type).reduce((s, c) => s + c.qty, 0) +
    run.p.regions.flatMap((r) => r.stores ?? []).flatMap((s) => s.items).filter((c) => c.type === type).reduce((s, c) => s + c.qty, 0);
  expect([count("stone-axe"), count("log"), count("berries"), count("grain")]).toEqual([4, 3, 10, 6]);
  // Kin-A2 holds its landing reservation at B; the logs went to another free spot.
  const atB = await sim.restore(run.frames.find((f) => f.label === "unloaded at B")!.snapshot);
  const res = atB.transport!.reservations!;
  expect(res.filter((x) => x.kind === "landing")).toMatchObject([{ holder: "Kin-A2", state: "held" }]);
  const pile = atB.regions.flatMap((r) => r.stores ?? []).find((s) => s.items.some((i) => i.type === "log"))!;
  const a2 = atB.regions.flatMap((r) => r.actors).find((a) => a.id === "Kin-A2")!;
  expect(run.w.distance(pile.up, a2.up)).toBeGreaterThan(0.5);
  // Mid-voyage restore: a fresh engine (new planner) replays to the same world.
  const replaySim = await engine(q1());
  const replay = new Run(replaySim, 128, false, "natural7");
  replay.p = await replaySim.restore(mid!.s);
  replay.s = await new RegionSnapshotManager().seal(replay.p);
  await replay.sail();
  const arrived = await sim.restore(run.frames.find((f) => f.label === "sailboat at CONTINENT_B")!.snapshot);
  expect(replay.tick()).toBe(arrived.regions[0].tick);
  expect(digest(strip(replay.p))).toBe(digest(strip(arrived)));
}, 900_000);

test("a checkpoint with a pending plan: a restarted host resubmits it and accepts the same route", async () => {
  const sim = await engine(q1());
  const { run, dest } = await boatAtB(sim);
  await run.cmd({ kind: "voyage", vessel: "Vessel-1", to: dest.up, dest: "coast", berth: dest.forward });
  const pending = run.s;
  expect(run.p.transport!.plans).toHaveLength(1);
  // Uninterrupted.
  await run.advance(planningTicks.due + 1);
  const order = run.vessel()!.order!;
  // Restarted: a new engine restores the checkpoint; its first tick hands the request over.
  const exec = new InlinePlanner();
  const sim2 = await engine(q1(), { planner: exec });
  const again = new Run(sim2, 128, false, "natural7");
  again.s = pending;
  again.p = await sim2.restore(pending);
  await again.advance(planningTicks.due + 1);
  expect(exec.stats().submitted).toBe(1);
  expect(digest(again.vessel()!.order)).toBe(digest(order));
  expect(digest(strip(again.p))).toBe(digest(strip(run.p)));
  // Stop cancels a pending plan and frees the berth.
  const third = new Run(sim2, 128, false, "natural7");
  third.s = pending;
  third.p = await sim2.restore(pending);
  expect((await third.cmd({ kind: "stop", vessel: "Vessel-1" })).ok).toBe(true);
  expect(third.p.transport!.plans).toEqual([]);
  expect(third.p.transport!.reservations!.some((x) => x.kind === "berth")).toBe(false);
  await exec.close();
}, 300_000);

test("reservations: two bodies never land on one spot; a berth is not given twice; tampered records are refused", async () => {
  const sim = await engine(q1());
  const { run, results } = await boatScenario(sim, "natural7");
  for (const k of ["board Kin-B1", "board Hare-10", "voyage", "disembark Hare-10", "disembark Kin-B1"]) expect(results[k].ok, k).toBe(true);
  expect(results["ocean voyage"]).toMatchObject({ ok: false, reason: expect.stringMatching(/no river\/lake\/coast route/) });
  // Kin-B1 was first refused the hare's reserved landing.
  expect(run.log("rejected:disembark").map((e) => e.detail)).toContainEqual(expect.stringMatching(/landing reserved by Hare-10/));
  const hare = run.wild("Hare-10")!;
  const kin = run.actor("Kin-B1")!;
  expect(run.w.distance(hare.up, kin.up)).toBeGreaterThan(0.5);
  expect(run.vessel()!.passengers).toEqual([]);
  expect(run.vessel()!.animals).toEqual([]);
  validateWorld(run.p);
  // Tampering: a duplicate, an overlap, a wrong region, an unknown holder.
  const base = run.p;
  const one = base.transport!.reservations!.find((x) => x.kind === "landing")!;
  const tamper = (f: (p: Planet) => void) => {
    const p = structuredClone(base);
    f(p);
    return () => validateWorld(p);
  };
  expect(tamper((p) => p.transport!.reservations!.push({ ...one, id: "Res-999" }))).toThrow();
  expect(tamper((p) => p.transport!.reservations!.push({ ...one, id: "Res-999", holder: "Kin-B2" }))).toThrow(/overlap/);
  expect(tamper((p) => (p.transport!.reservations!.find((x) => x.id === one.id)!.region = one.region === "E" ? "W" : "E"))).toThrow();
  expect(tamper((p) => (p.transport!.reservations!.find((x) => x.id === one.id)!.holder = "Nobody-1"))).toThrow();
  // A berth reserved by one vessel is refused to another.
  const two = await boatAtB(sim);
  const h2 = two.list.find((h) => two.run.w.distance(h.up, two.hc.up) > 8)!;
  expect((await two.run.cmd({ kind: "launch", type: "BOAT", at: h2.up, forward: h2.forward, owner: "community:CONTINENT_B" })).ok).toBe(true);
  await two.run.cmd({ kind: "walk", entity: "Kin-B2", to: h2.landing });
  await two.run.walks();
  expect((await two.run.cmd({ kind: "board", vessel: "Vessel-2", entity: "Kin-B2" })).ok).toBe(true);
  expect((await two.run.cmd({ kind: "voyage", vessel: "Vessel-1", to: two.dest.up, dest: "coast", berth: two.dest.forward })).ok).toBe(true);
  expect(await two.run.cmd({ kind: "voyage", vessel: "Vessel-2", to: two.dest.up, dest: "coast", berth: two.dest.forward })).toMatchObject({ ok: false, reason: expect.stringMatching(/berth reserved by Vessel-1/) });
}, 600_000);

test("river raft on natural7: narrow-river route found on the hull-scaled grid; both founders land on separate spots", async () => {
  const sim = await engine(q1());
  const { run, results } = await raftScenario(sim, "natural7");
  for (const k of ["launch", "board Kin-B1", "board Kin-B2", "voyage", "disembark Kin-B1", "disembark Kin-B2"]) expect(results[k].ok, k).toBe(true);
  expect(run.log("arrived").length).toBe(1);
  expect(run.p.transport!.stats.collisions).toBe(0);
  const a = run.actor("Kin-B1")!,
    b = run.actor("Kin-B2")!;
  expect(run.w.distance(a.up, b.up)).toBeGreaterThan(0.5);
  expect(run.maxStep).toBeLessThanOrEqual((vesselProfile("RAFT").maxSpeed + vesselProfile("RAFT").maxCurrent) * vesselCatalog.dt + 1e-3);
}, 600_000);

test("natural6 ⇄ natural7 migration: orders gain the v2 fields; back is refused with a pending plan", async () => {
  const sim = await engine(q1());
  const S = await boatScenario(sim, "natural6");
  const six = await sim.restore(S.run.frames[0].snapshot);
  const frozen = JSON.stringify(six);
  const { planet: seven, report } = migrateWorld(six, natural7Model);
  expect(JSON.stringify(six)).toBe(frozen);
  expect(seven.transport!.version).toBe("vessels-2");
  expect(seven.transport!.plans).toEqual([]);
  expect(seven.transport!.reservations).toEqual([]);
  expect(report).toBeTruthy();
  validateWorld(seven);
  for (const a of six.regions.flatMap((r) => r.actors)) {
    const b = seven.regions.flatMap((r) => r.actors).find((x) => x.id === a.id)!;
    expect(b.memory).toEqual(a.memory);
  }
  // Back to natural6 without pending plans: lossless for the fleet.
  const back = migrateWorld(seven, natural6Model).planet;
  expect(back.transport!.version).toBe("vessels-1");
  expect(digest(back.regions.map((r) => r.vessels))).toBe(digest(six.regions.map((r) => r.vessels)));
  validateWorld(back);
  // With a pending plan it is refused.
  const exec = new Scripted(() => null);
  const sim7 = await engine(q1(), { planner: exec });
  const { run, dest } = await boatAtB(sim7);
  await run.cmd({ kind: "voyage", vessel: "Vessel-1", to: dest.up, dest: "coast", berth: dest.forward });
  expect(() => migrateWorld(run.p, natural6Model)).toThrow(/plan/);
}, 600_000);
