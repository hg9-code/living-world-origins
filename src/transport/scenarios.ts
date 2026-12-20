// M2 transport scenarios: host-side scripted expeditions (tests, the
// benchmark and the visual evidence share them). They only issue commands
// a host operator could issue: every outcome is decided by the
// authoritative transport rules, never by the script. Harbour searches and
// walk checks use world truth and are tooling, never an NPC observation.
import { authority, models, worldOf, type ModelWorld } from "../biosphere/authority";
import { walker } from "../biosphere/terrain";
import { cross, mix, normal, tangent, type V } from "../planet/geometry";

/** A heading rotated by `angle` about `up`. */
const rotateFrom = (up: V, f: V, angle: number): V => {
  const t = tangent(up, f);
  return normal(mix(t, Math.cos(angle), cross(up, t), Math.sin(angle)));
};
import type { Planet, Snapshot } from "../planet/state";
import { harbours, type Harbour } from "./harbours";
import { walkRoute } from "./route";
import { landingFrom, walkerOf, type Command, type CommandResult, type PlanOutcome, type Vessel } from "./vessels";
import type { PlanExecutor } from "./planner";

/** Transport worlds the scenarios run in: natural6 (vessels-1, M2) or natural7 (vessels-2, M2R). */
export type ShipWorld = "natural6" | "natural7";
type Sim = {
  create(owner: string, seed: number, ecology: boolean, options: { model: (typeof models)["natural6"]; radius: number }): Promise<Snapshot>;
  planner?: PlanExecutor;
  outcomes?: PlanOutcome[];
  advance(s: Snapshot): Promise<Snapshot>;
  restore(s: Snapshot): Promise<Planet>;
  command(s: Snapshot, peer: string, cmd: Command, epochs?: Partial<Record<string, number>>): Promise<{ snapshot: Snapshot; result: CommandResult }>;
};

export const scenarioOwner = "11111111-2222-4333-8444-555555555555";
export const scenarioSeed = 73;

/** One step of a scenario, for the evidence and the report. */
export type Frame = { label: string; tick: number; snapshot: Snapshot };

/** A scenario run: a session plus helpers that keep the snapshot and planet in step. */
export class Run {
  s!: Snapshot;
  p!: Planet;
  w: ModelWorld;
  frames: Frame[] = [];
  /** Per-tick vessel steps (m) and the largest. */
  maxStep = 0;
  ticks = 0;
  advanceMs: number[] = [];
  /** Wall-clock cost of each command (ms), by kind. */
  commandMs: { kind: string; ms: number; ok: boolean }[] = [];
  /** vessels-2: wall time the driver waited for the planner before a due tick (ms), per wait. */
  planWaitMs: number[] = [];
  /** Called after every tick (evidence tooling: pick frames as the run goes). */
  watch?: (run: Run) => void;
  constructor(
    readonly sim: Sim,
    readonly radius: number,
    readonly ecology = false,
    readonly world: ShipWorld = "natural6",
  ) {
    this.w = worldOf(radius, scenarioSeed, models[world]);
  }
  async start() {
    this.s = await this.sim.create(scenarioOwner, scenarioSeed, this.ecology, { model: models[this.world], radius: this.radius });
    this.p = await this.sim.restore(this.s);
    return this;
  }
  actor(id: string) {
    return this.p.regions.flatMap((r) => r.actors).find((a) => a.id === id);
  }
  wild(id: string) {
    return this.p.regions.flatMap((r) => r.wildlife ?? []).find((a) => a.id === id);
  }
  vessel(id = "Vessel-1"): Vessel | undefined {
    return this.p.regions.flatMap((r) => (r.vessels ?? []) as Vessel[]).find((v) => v.id === id);
  }
  async cmd(c: Command, peer = scenarioOwner, epochs?: Partial<Record<string, number>>) {
    const t = performance.now();
    const r = await this.sim.command(this.s, peer, c, epochs);
    this.commandMs.push({ kind: c.kind, ms: performance.now() - t, ok: r.result.ok });
    this.s = r.snapshot;
    this.p = await this.sim.restore(this.s);
    return r.result;
  }
  async advance(n = 1, until?: () => boolean) {
    for (let i = 0; i < n; i++) {
      // vessels-2: a request due at the coming tick gets its planner time
      // first (a real host gives it wall time between ticks instead; here
      // ticks run back to back). The tick itself never waits.
      const due = (this.p.transport?.plans ?? []).filter((q) => q.due <= this.tick() + 1).map((q) => q.id);
      if (due.length && this.sim.planner) {
        const t0 = performance.now();
        await this.sim.planner.settle(due);
        this.planWaitMs.push(performance.now() - t0);
      }
      const before = this.vessel()?.up;
      const t = performance.now();
      this.s = await this.sim.advance(this.s);
      this.advanceMs.push(performance.now() - t);
      this.p = await this.sim.restore(this.s);
      this.ticks++;
      const after = this.vessel()?.up;
      if (before && after) this.maxStep = Math.max(this.maxStep, this.w.distance(before, after));
      this.watch?.(this);
      if (until?.()) return i + 1;
    }
    return n;
  }
  /** Advance until no walk is pending (bounded). */
  walks(max = 300) {
    return this.advance(max, () => !this.p.transport!.walks.length);
  }
  /** Advance until the vessel has no order (arrived or aborted), bounded. */
  sail(max = 1500, id = "Vessel-1") {
    return this.advance(max, () => !this.vessel(id)?.order && !(this.p.transport?.plans ?? []).some((q) => q.vessel === id));
  }
  /**
   * A voyage command. With vessels-2 the command only files a planning
   * request: advance until the host accepted or rejected the route and
   * return that outcome as the result.
   */
  async voyage(c: Extract<Command, { kind: "voyage" }>): Promise<CommandResult> {
    const seen = this.sim.outcomes?.length ?? 0;
    const r = await this.cmd(c);
    if (!r.ok || this.p.transport?.version !== "vessels-2") return r;
    let id = (r.detail as { request: string }).request;
    for (let i = 0; i < 400; i++) {
      await this.advance(1);
      // Outcomes of this session after the command (ids repeat across replays).
      const o = (this.sim.outcomes ?? []).slice(seen).find((x) => x.id === id);
      if (!o) continue;
      if (o.outcome === "accepted") return { ok: true, detail: { request: id, accepted: o.tick, outcome: o.detail, order: this.vessel(c.vessel)?.order?.planned } };
      if (o.outcome === "stale" && o.detail.endsWith("replanning")) {
        id = this.p.transport!.plans!.find((q) => q.vessel === c.vessel)?.id ?? id;
        continue;
      }
      return { ok: false, reason: `${o.outcome}: ${o.detail}` };
    }
    return { ok: false, reason: "no planning outcome" };
  }
  /** Disembark onto `to`; if that spot is taken or unsafe, let the authority pick a free landing. */
  async disembark(vessel: string, entity: string, to?: V) {
    const r = await this.cmd({ kind: "disembark", vessel, entity, ...(to ? { to } : {}) });
    if (r.ok || !to) return r;
    const again = await this.cmd({ kind: "disembark", vessel, entity });
    return again.ok ? again : { ok: false as const, reason: `${r.reason}; ${again.reason}` };
  }
  frame(label: string) {
    this.frames.push({ label, tick: this.p.regions[0].tick, snapshot: this.s });
  }
  tick() {
    return this.p.regions[0].tick;
  }
  log(kind?: string) {
    return this.p.transport!.log.filter((e) => !kind || e.kind === kind);
  }
}

/** The first harbour whose landing a body can walk to from `from` within `maxWalk`. */
export function walkableHarbour(w: ModelWorld, list: Harbour[], from: V, radius = 0.275, maxWalk = 150) {
  const A = authority(w);
  return list.find((h) => walkRoute(w, A.blocked, radius, walker, from, h.landing, maxWalk).ok);
}

/**
 * Intercontinental sailboat (R128): community A launches a sailboat at a
 * harbour near its founders, provisions goods, two founders walk aboard,
 * goods are loaded, and the boat sails A → B (one founder lands with logs),
 * B → C and C → A, each time to a berth found near the continent's founders.
 */
/** Scenario options: the world rules and a per-tick watcher. */
export type ScenarioOpts = { world?: ShipWorld; watch?: (run: Run) => void };
const scenarioOpts = (o: ShipWorld | ScenarioOpts): ScenarioOpts => (typeof o === "string" ? { world: o } : o);

export async function sailboatScenario(sim: Sim, opts: { onArrive?: (run: Run, dest: string) => Promise<void>; midVoyage?: (run: Run) => Promise<void> } & ScenarioOpts = {}) {
  const run = await new Run(sim, 128, false, opts.world).start();
  run.watch = opts.watch;
  const w = run.w;
  const hA = walkableHarbour(w, harbours(w, "SAILBOAT", run.actor("Kin-A1")!.up, 120, 600, 8), run.actor("Kin-A1")!.up);
  const hB = harbours(w, "SAILBOAT", run.actor("Kin-B1")!.up, 70)[0];
  const hC = harbours(w, "SAILBOAT", run.actor("Kin-C1")!.up, 40)[0];
  if (!hA || !hB || !hC) throw new Error("sailboat harbours not found");
  const results: Record<string, CommandResult> = {};
  results.launch = await run.cmd({ kind: "launch", type: "SAILBOAT", at: hA.up, forward: hA.forward, owner: "community:CONTINENT_A" });
  results.provision = await run.cmd({
    kind: "provision",
    at: hA.landing,
    owner: "community:CONTINENT_A",
    items: [
      { type: "stone-axe", qty: 4 },
      { type: "log", qty: 3 },
      { type: "berries", qty: 10 },
      { type: "grain", qty: 6 },
    ],
  });
  for (const id of ["Kin-A1", "Kin-A2"]) results["walk " + id] = await run.cmd({ kind: "walk", entity: id, to: hA.landing });
  await run.walks();
  for (const id of ["Kin-A1", "Kin-A2"]) results["board " + id] = await run.cmd({ kind: "board", vessel: "Vessel-1", entity: id });
  const store = run.p.regions.flatMap((r) => r.stores ?? [])[0];
  for (const it of store.items) results["load " + it.type] = await run.cmd({ kind: "load", vessel: "Vessel-1", store: store.id, item: it.id, qty: it.qty, by: "Kin-A1" });
  run.frame("sailboat loaded at A");
  const legs: { dest: string; h: Harbour; planned?: CommandResult; ticks: number; arrived: boolean; distance: number }[] = [];
  for (const [dest, h] of [
    ["CONTINENT_B", hB],
    ["CONTINENT_C", hC],
    ["CONTINENT_A", hA],
  ] as const) {
    const planned = await run.voyage({ kind: "voyage", vessel: "Vessel-1", to: h.up, dest, berth: h.forward });
    let ticks = 0;
    if (planned.ok) {
      if (dest === "CONTINENT_B" && opts.midVoyage) {
        ticks += await run.advance(60);
        await opts.midVoyage(run);
      }
      ticks += await run.sail();
    }
    const arrived = run.log("arrived").some((e) => e.detail === dest);
    legs.push({ dest, h, planned, ticks, arrived, distance: w.distance(run.vessel()!.up, h.up) });
    run.frame("sailboat at " + dest);
    if (opts.onArrive) await opts.onArrive(run, dest);
    if (dest === "CONTINENT_B" && arrived) {
      results["disembark Kin-A2"] = await run.disembark("Vessel-1", "Kin-A2", h.landing);
      const log = run.vessel()!.cargo.find((c) => c.type === "log");
      if (log) {
        // Onto the surveyed landing, or (vessels-2: Kin-A2 holds it) wherever the authority finds a free spot.
        results["unload log"] = await run.cmd({ kind: "unload", vessel: "Vessel-1", item: log.id, qty: 2, by: "Kin-A1", to: h.landing });
        if (!results["unload log"].ok) results["unload log"] = await run.cmd({ kind: "unload", vessel: "Vessel-1", item: log.id, qty: 2, by: "Kin-A1" });
      }
      run.frame("unloaded at B");
    }
  }
  return { run, results, legs, harbours: { A: hA, B: hB, C: hC } };
}

/**
 * Coastal boat with an animal (R128): a founder of B and a hare walk to a
 * boat harbour, board (a hare in a pen), and the boat runs along the coast
 * to another berth where both land.
 */
export async function boatScenario(sim: Sim, o: ShipWorld | ScenarioOpts = "natural6") {
  const opts = scenarioOpts(o);
  const run = await new Run(sim, 128, false, opts.world).start();
  run.watch = opts.watch;
  const w = run.w;
  const A = authority(w);
  const hare = run.wild("Hare-10")!.up,
    kin = run.actor("Kin-B1")!.up;
  // The first berth both can walk to (the hare with its own locomotion limits).
  const hw = walkerOf("Hare-10", "hare");
  const hb = harbours(w, "BOAT", hare, 60, 400, 8).find(
    (h) => walkRoute(w, A.blocked, 0.275, walker, kin, h.landing, 150).ok && walkRoute(w, A.blocked, hw.radius, hw.cap, hare, h.landing, 150).ok,
  );
  if (!hb) throw new Error("boat harbour not found");
  const results: Record<string, CommandResult> = {};
  results.launch = await run.cmd({ kind: "launch", type: "BOAT", at: hb.up, forward: hb.forward, owner: "community:CONTINENT_B" });
  for (const id of ["Kin-B1", "Hare-10"]) {
    results["walk " + id] = await run.cmd({ kind: "walk", entity: id, to: hb.landing });
    await run.walks();
    results["board " + id] = await run.cmd({ kind: "board", vessel: "Vessel-1", entity: id });
  }
  run.frame("boat with a hare aboard");
  const far = harbours(w, "BOAT", hb.up, 200, 400, 12);
  const hA = harbours(w, "SAILBOAT", run.actor("Kin-A1")!.up, 120, 400, 1)[0];
  results["ocean voyage"] = await run.voyage({ kind: "voyage", vessel: "Vessel-1", to: hA.up, dest: "CONTINENT_A", berth: hA.forward });
  // A berth 15–60 m along the coast where the hare, too, can step ashore.
  const dest = far.find((h) => h.metres >= 15 && h.metres <= 60 && typeof landingFrom(w, "BOAT", h.up, h.forward, hw.radius, hw.cap) !== "string") ?? far[1];
  results.voyage = await run.voyage({ kind: "voyage", vessel: "Vessel-1", to: dest.up, dest: "coast", berth: dest.forward });
  const ticks = results.voyage.ok ? await run.sail(800) : 0;
  run.frame("boat arrived along the coast");
  // Both step onto the berth's surveyed landing (validated again now).
  results["disembark Hare-10"] = await run.cmd({ kind: "disembark", vessel: "Vessel-1", entity: "Hare-10", to: dest.landing });
  // Refused there for the hare's own limits: let the authority find one.
  if (!results["disembark Hare-10"].ok) results["disembark Hare-10"] = await run.cmd({ kind: "disembark", vessel: "Vessel-1", entity: "Hare-10" });
  // vessels-2: the hare's landing is reserved for it until it moves on;
  // lead it a few metres inland first (if Kin-B1 finds no free spot).
  results["disembark Kin-B1"] = await run.disembark("Vessel-1", "Kin-B1", dest.landing);
  const hareNow = run.wild("Hare-10");
  if (!results["disembark Kin-B1"].ok && hareNow) {
    const inland = [0, 1, -1, 2, -2, 3].map((k) => w.travel({ up: hareNow.up, forward: rotateFrom(hareNow.up, dest.forward, Math.PI + k * 0.5) }, 3).up).find((q) => A.standable(q, hw.radius, hw.cap) && A.depth(q) === 0);
    if (inland) {
      results["walk Hare-10 inland"] = await run.cmd({ kind: "walk", entity: "Hare-10", to: inland, purpose: "inland" });
      await run.walks();
      await run.advance(1);
      results["disembark Kin-B1"] = await run.disembark("Vessel-1", "Kin-B1", dest.landing);
    }
  }
  run.frame("hare and founder landed");
  return { run, results, ticks, dest, start: hb };
}

/**
 * River raft (R512, where rivers are wide enough to turn a raft): two
 * founders of B walk to a raft berth on a river, board, and pole 21 m along
 * the river to another berth where both land.
 */
export async function raftScenario(sim: Sim, o: ShipWorld | ScenarioOpts = "natural6") {
  const opts = scenarioOpts(o);
  const run = await new Run(sim, 512, false, opts.world).start();
  run.watch = opts.watch;
  const w = run.w;
  const h1 = harbours(w, "RAFT", run.actor("Kin-B1")!.up, 150, 140, 1)[0];
  if (!h1) throw new Error("raft harbour not found");
  const others = harbours(w, "RAFT", h1.up, 80, 140, 30);
  const sea = harbours(w, "SAILBOAT", run.actor("Kin-B1")!.up, 300, 600, 1)[0];
  const results: Record<string, CommandResult> = {};
  results.launch = await run.cmd({ kind: "launch", type: "RAFT", at: h1.up, forward: h1.forward, owner: "community:CONTINENT_B" });
  for (const id of ["Kin-B1", "Kin-B2"]) results["walk " + id] = await run.cmd({ kind: "walk", entity: id, to: h1.landing });
  await run.walks();
  for (const id of ["Kin-B1", "Kin-B2"]) results["board " + id] = await run.cmd({ kind: "board", vessel: "Vessel-1", entity: id });
  run.frame("raft with two founders");
  if (sea) results["ocean voyage"] = await run.voyage({ kind: "voyage", vessel: "Vessel-1", to: sea.up, dest: "sea" });
  // The farthest berth along the river that the loaded raft can reach.
  let h2 = others[others.length - 1];
  for (const h of [...others].reverse()) {
    if (w.distance(h.up, h1.up) < 6) break;
    results.voyage = await run.voyage({ kind: "voyage", vessel: "Vessel-1", to: h.up, dest: "river berth", berth: h.forward });
    h2 = h;
    if (results.voyage.ok) break;
  }
  const ticks = results.voyage.ok ? await run.sail(300) : 0;
  run.frame("raft at the river berth");
  for (const id of ["Kin-B1", "Kin-B2"]) results["disembark " + id] = await run.disembark("Vessel-1", id, h2.landing);
  run.frame("founders landed from the raft");
  return { run, results, ticks, from: h1, to: h2 };
}
