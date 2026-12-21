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
export type ShipWorld = "natural6" | "natural7" | "natural8" | "natural9";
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

/**
 * LAN demo fleet (M2R.1, R512 natural7): three vessels in one world,
 * prepared only with authoritative commands, for the multi-client demo:
 *   - a raft on B's river with Kin-B1, Kin-B2 and a hare;
 *   - a sailboat at C's coast with Kin-C1, Kin-C2 and goods, sailing to
 *     another sea harbour;
 *   - a boat at A's coast with Kin-A1, Kin-A2 and a hare when one can walk
 *     there (else crew only), running along the coast.
 * Walks longer than one walk command allows go in legs along a checked
 * walking route. Stops `underway` ticks after the last route is accepted.
 */
export async function demoFleetScenario(sim: Sim, opts: ScenarioOpts & { underway?: number } = {}) {
  const run = await new Run(sim, 512, false, "natural7").start();
  run.watch = opts.watch;
  const w = run.w;
  const A = authority(w);
  const results: Record<string, CommandResult> = {};
  const body = (id: string) => run.actor(id) ?? run.wild(id);
  const capOf = (id: string) => {
    const x = run.wild(id);
    return x ? walkerOf(x.id, x.species as "hare") : { radius: 0.275, cap: walker };
  };
  /** Walk `id` to `to`, in legs of at most ~90 m (to standable points) along a checked route. */
  const walkTo = async (id: string, to: V) => {
    const { radius, cap } = capOf(id);
    const route = walkRoute(w, A.blocked, radius, cap, body(id)!.up, to, 400);
    if (!route.ok) return { ok: false as const, reason: "no walk: " + route.reason };
    const pts = [...route.waypoints!.slice(1, -1).filter((q) => A.standable(q, radius, cap)), to];
    let last: CommandResult = { ok: false, reason: "no leg" };
    let from = body(id)!.up;
    for (let i = 0; i < pts.length; i++) {
      const next = pts[i + 1];
      // Go on to the next point while the leg stays short.
      if (next && w.distance(from, next) < 90) continue;
      last = await run.cmd({ kind: "walk", entity: id, to: pts[i] });
      if (!last.ok) return last;
      await run.walks();
      from = body(id)!.up;
    }
    return last;
  };
  /** A dry standable spot within 6 m of `at` (for a store). */
  const dryNear = (at: V) => {
    for (let d = 0; d <= 6; d += 0.5)
      for (let k = 0; k < 16; k++) {
        const q = w.travel({ up: at, forward: rotateFrom(at, tangent(at, [0, 1, 0]), (k * Math.PI) / 8) }, d).up;
        if (A.standable(q, 0.3) && A.depth(q) === 0) return q;
      }
    return at;
  };
  const launch = async (type: "RAFT" | "BOAT" | "SAILBOAT", h: Harbour, owner: string) => {
    const r = await run.cmd({ kind: "launch", type, at: h.up, forward: h.forward, owner });
    results["launch " + type] = r;
    return r.ok ? (r.detail as { id: string }).id : "";
  };
  const crew = async (vessel: string, h: Harbour, ids: string[]) => {
    for (const id of ids) {
      if (!body(id)) continue;
      results["walk " + id] = await walkTo(id, h.landing);
      if (results["walk " + id].ok) results["board " + id] = await run.cmd({ kind: "board", vessel, entity: id });
    }
  };
  /** The first destination (in order) the authority plans a route to. */
  const sailTo = async (vessel: string, list: Harbour[], dest: string) => {
    for (const h of list) {
      const r = await run.voyage({ kind: "voyage", vessel, to: h.up, dest, berth: h.forward });
      results["voyage " + vessel] = r;
      if (r.ok) return h;
    }
    return null;
  };
  const hare = (h: Harbour) =>
    run.p.regions
      .flatMap((r) => r.wildlife ?? [])
      .filter((x) => x.species === "hare" && w.distance(x.up, h.landing) < 300)
      .sort((a, b) => a.age - b.age || w.distance(a.up, h.landing) - w.distance(b.up, h.landing))
      .find((x) => {
        const c = walkerOf(x.id, "hare");
        return walkRoute(w, A.blocked, c.radius, c.cap, x.up, h.landing, 300).ok;
      })?.id;

  // 1. Raft on B's river.
  const hr = harbours(w, "RAFT", run.actor("Kin-B1")!.up, 150, 140, 1)[0];
  if (!hr) throw new Error("raft harbour not found");
  const raft = await launch("RAFT", hr, "community:CONTINENT_B");
  await crew(raft, hr, ["Kin-B1", "Kin-B2"]);
  // 2. Sailboat on C's coast, with goods.
  const kc = run.actor("Kin-C1")!.up;
  const hs = walkableHarbour(w, harbours(w, "SAILBOAT", kc, 300, 600, 12), kc, 0.275, 300);
  if (!hs) throw new Error("sailboat harbour not found");
  const sail = await launch("SAILBOAT", hs, "community:CONTINENT_C");
  results.provision = await run.cmd({
    kind: "provision",
    at: dryNear(hs.landing),
    owner: "community:CONTINENT_C",
    items: [
      { type: "log", qty: 3 },
      { type: "berries", qty: 8 },
      { type: "grain", qty: 6 },
      { type: "stone-axe", qty: 2 },
    ],
  });
  await crew(sail, hs, ["Kin-C1", "Kin-C2"]);
  const store = run.p.regions.flatMap((r) => r.stores ?? []).find((s) => w.distance(s.up, hs.landing) < 7);
  if (store) for (const it of [...store.items]) results["load " + it.type] = await run.cmd({ kind: "load", vessel: sail, store: store.id, item: it.id, qty: it.qty, by: "Kin-C1" });
  // 3. Boat on A's coast.
  const ka = run.actor("Kin-A1")!.up;
  const hb = walkableHarbour(w, harbours(w, "BOAT", ka, 300, 600, 12), ka, 0.275, 300);
  let boat = "";
  if (hb) {
    boat = await launch("BOAT", hb, "community:CONTINENT_A");
    await crew(boat, hb, ["Kin-A1", "Kin-A2"]);
  }
  // Last, so it is young when the demo starts (hares live 1200 ticks and
  // may die aboard of age, logged "died-aboard"): the youngest hare that
  // can walk to the raft.
  const raftHare = hare(hr);
  if (raftHare) await crew(raft, hr, [raftHare]);
  run.frame("fleet crewed and loaded");
  // Voyages: the raft down its river, the sailboat out to sea, the boat along the coast.
  /**
   * Up to eight berths `min`–`within` m away, farthest first: the nearest
   * berth to points on rings around `h` (berths are dense along a shore,
   * so a nearest-first search alone never reaches far ones).
   */
  const along = (h: Harbour, type: "RAFT" | "BOAT" | "SAILBOAT", within: number, min: number) => {
    const found: Harbour[] = [];
    for (let d = within; d >= min; d -= Math.max(10, (within - min) / 4))
      for (let k = 0; k < 8; k++) {
        const at = w.travel({ up: h.up, forward: rotateFrom(h.up, h.forward, (k * Math.PI) / 4) }, d).up;
        const x = harbours(w, type, at, Math.min(60, d / 2), undefined, 1)[0];
        const m = x && w.distance(x.up, h.up);
        if (x && m >= min && m <= within && !found.some((y) => w.distance(y.up, x.up) < 10)) found.push({ ...x, metres: m });
      }
    return found.sort((a, b) => b.metres - a.metres).slice(0, 8);
  };
  // (Longest first, so the short raft trip is still under way at the end.)
  const legs: Record<"raft" | "sail" | "boat", Harbour | null> = { raft: null, sail: null, boat: null };
  legs.sail = await sailTo(sail, along(hs, "SAILBOAT", 400, 120), "sea harbour");
  if (boat && hb) legs.boat = await sailTo(boat, along(hb, "BOAT", 300, 15), "coast");
  legs.raft = await sailTo(raft, along(hr, "RAFT", 80, 6), "river berth");
  await run.advance(opts.underway ?? 10);
  run.frame("fleet underway");
  return { run, results, legs, vessels: { raft, sail, boat }, harbours: { raft: hr, sail: hs, boat: hb } };
}

/**
 * Edible transported food (Phase 12A-S2, natural8 R128): Kin-B1 provisions
 * berries and grain at a boat berth, loads them, sails along the coast,
 * lands, unloads into a store, takes a ration into its carry, and eats it
 * when hungry (forage-1, during ordinary ticks). Units are conserved by the
 * cargo-1 totals at every step; only eating removes them.
 */
export async function foodVoyageScenario(sim: Sim, opts: ScenarioOpts = {}) {
  const run = await new Run(sim, 128, false, "natural8").start();
  run.watch = opts.watch;
  const w = run.w;
  const A = authority(w);
  const kin = run.actor("Kin-B1")!.up;
  // The nearest boat berths around the hare's coast (as boatScenario) that Kin-B1 can walk to.
  const hb = harbours(w, "BOAT", run.wild("Hare-10")!.up, 60, 400, 8).find((h) => walkRoute(w, A.blocked, 0.275, walker, kin, h.landing, 150).ok);
  if (!hb) throw new Error("boat harbour not found");
  const results: Record<string, CommandResult> = {};
  results.launch = await run.cmd({ kind: "launch", type: "BOAT", at: hb.up, forward: hb.forward, owner: "Kin-B1" });
  results["walk Kin-B1"] = await run.cmd({ kind: "walk", entity: "Kin-B1", to: hb.landing });
  await run.walks();
  results.provision = await run.cmd({ kind: "provision", at: hb.landing, owner: "Kin-B1", items: [{ type: "berries", qty: 3 }, { type: "grain", qty: 2 }] });
  const prov = results.provision;
  if (!prov.ok) throw new Error("provision refused: " + prov.reason);
  const { id: store, items } = prov.detail as { id: string; items: string[] };
  const [berries, grain] = items;
  results["load berries"] = await run.cmd({ kind: "load", vessel: "Vessel-1", store, item: berries, qty: 3, by: "Kin-B1" });
  results["load grain"] = await run.cmd({ kind: "load", vessel: "Vessel-1", store, item: grain, qty: 2, by: "Kin-B1" });
  run.frame("food loaded onto the boat");
  results.board = await run.cmd({ kind: "board", vessel: "Vessel-1", entity: "Kin-B1" });
  const far = harbours(w, "BOAT", hb.up, 200, 400, 12);
  const dest = far.find((h) => h.metres >= 15 && h.metres <= 60) ?? far[1];
  results.voyage = await run.voyage({ kind: "voyage", vessel: "Vessel-1", to: dest.up, dest: "coast", berth: dest.forward });
  const ticks = results.voyage.ok ? await run.sail(800) : 0;
  run.frame("boat arrived with food");
  results.disembark = await run.disembark("Vessel-1", "Kin-B1", dest.landing);
  // Kin-B1's landing reservation (vessels-2, 20 ticks) covers the default
  // unload spot: unloading there before it expires is refused at sealing
  // (pre-existing vessels-2 limitation, see docs/PHASE_12A_S2_REPORT.md).
  await run.advance(21, () => !(run.p.transport?.reservations ?? []).some((r) => r.kind === "landing"));
  const cargo = run.vessel()!.cargo.find((x) => x.type === "berries");
  results.unload = cargo ? await run.cmd({ kind: "unload", vessel: "Vessel-1", item: cargo.id, qty: cargo.qty, by: "Kin-B1" }) : { ok: false, reason: "no berries aboard" };
  run.frame("food unloaded into a store");
  const st = run.p.regions.flatMap((r) => r.stores ?? []).find((s) => s.items.some((x) => x.type === "berries") && s.owner === "Kin-B1" && w.distance(s.up, run.actor("Kin-B1")!.up) <= 2);
  const item = st?.items.find((x) => x.type === "berries");
  results.ration = st && item ? await run.cmd({ kind: "ration", entity: "Kin-B1", store: st.id, item: item.id, qty: 2 }) : { ok: false, reason: "no store at hand" };
  run.frame("ration carried");
  // Eaten during ordinary ticks once hungry enough (bounded): an eat event
  // after the ration and fewer carried berries than were rationed.
  const rationTick = run.tick();
  const carried = () => run.actor("Kin-B1")?.carry?.find((x) => x.type === "berries")?.qty ?? 0;
  const meal = () => (run.p.survival?.log ?? []).some((e) => e.kind === "eat" && e.entity === "Kin-B1" && e.tick > rationTick && e.detail.endsWith("berries")) && carried() < 2;
  const waited = results.ration.ok ? await run.advance(900, meal) : 0;
  if (meal()) run.frame("transported food eaten");
  return { run, results, ticks, waited, ate: meal(), from: hb, to: dest };
}
