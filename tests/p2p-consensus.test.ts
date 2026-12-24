// Phase 12A.3-H1-P2P: consensus safety under a simulated network
// (virtual time, latency, crashes, restarts, partitions, transfers).
import { expect, test } from "vitest";
import { Consensus, majority, sameHead, type Durable, type Head, type Msg } from "../src/p2p/consensus";

const step = (h: string) => "h" + ((parseInt(h.slice(1) || "0", 36) * 31 + 7) % 1e9).toString(36);
type Node = { id: string; c: Consensus; durable: Durable; states: Set<string>; up: boolean; mismatch?: boolean };
type Wire = { at: number; from: string; to: string; m: Msg | { t: "INSTALL"; head: Head; term: number } };

class Sim {
  now = 0;
  nodes = new Map<string, Node>();
  queue: Wire[] = [];
  cut = new Set<string>(); // "a|b" links cut
  leaders = new Map<number, string>(); // term → leader
  chain = new Map<number, string>(); // seq → hash committed anywhere
  violations: string[] = [];
  latency = 12;
  beforePersist?: (id: string, d: Durable) => Promise<void>;
  constructor(readonly roster: string[]) {
    const genesis: Head = { seq: 0, tick: 0, hash: "h1", roster };
    for (const id of roster) this.add(id, { term: 0, votedFor: null, committed: genesis, accepted: { head: genesis, term: 0 }, paused: false });
  }
  add(id: string, durable: Durable, states = new Set(["h1"])) {
    const n: Node = { id, durable: structuredClone(durable), states, up: true } as Node;
    const sim = this;
    n.c = new Consensus(
      id,
      durable,
      {
        has: (h) => n.states.has(h.hash),
        advance: async (b) => {
          if (!n.states.has(b.hash)) throw Error("advance without base");
          const h = n.mismatch ? "x" + step(b.hash) : step(b.hash);
          n.states.add(h);
          return h;
        },
        authority: async (b, leader) => {
          if (!n.states.has(b.hash)) throw Error("authority without base");
          const h = "a" + step(b.hash + leader.length) + leader;
          n.states.add(h);
          return h;
        },
        persist: async (d) => {
          await sim.beforePersist?.(id, d);
          n.durable = structuredClone(d);
        },
      },
      { send: (to, m) => sim.queue.push({ at: sim.now + sim.latency, from: id, to, m: structuredClone(m) }) },
      {
        role: (r, term) => {
          if (r !== "LEADER") return;
          const prev = sim.leaders.get(term);
          if (prev && prev !== id) sim.violations.push(`two leaders in term ${term}: ${prev}, ${id}`);
          sim.leaders.set(term, id);
        },
        committed: (h) => {
          const prev = sim.chain.get(h.seq);
          if (prev && prev !== h.hash) sim.violations.push(`fork at seq ${h.seq}`);
          sim.chain.set(h.seq, h.hash);
        },
        install: (to, head, term) => sim.queue.push({ at: sim.now + sim.latency, from: id, to, m: { t: "INSTALL", head, term } }),
      },
    );
    n.c.start(this.now);
    this.nodes.set(id, n);
    return n;
  }
  linked(a: string, b: string) {
    return !this.cut.has(a + "|" + b) && !this.cut.has(b + "|" + a);
  }
  async run(ms: number) {
    const end = this.now + ms;
    while (this.now < end) {
      this.now += 10;
      const due = this.queue.filter((w) => w.at <= this.now);
      this.queue = this.queue.filter((w) => w.at > this.now);
      for (const w of due) {
        const to = this.nodes.get(w.to),
          from = this.nodes.get(w.from);
        if (!to?.up || !from?.up || !this.linked(w.from, w.to)) continue;
        if (w.m.t === "INSTALL") {
          to.states.add(w.m.head.hash);
          await to.c.installed(w.m.head, w.m.term, this.now);
        } else await to.c.receive(w.from, w.m, this.now);
      }
      for (const n of this.nodes.values()) if (n.up) await n.c.tick(this.now);
    }
  }
  leader() {
    const l = [...this.nodes.values()].filter((n) => n.up && n.c.role === "LEADER");
    return l.length === 1 ? l[0] : null;
  }
  crash(id: string) {
    this.nodes.get(id)!.up = false;
  }
  /** Restart from durable state only (in-memory state lost, checkpoints kept). */
  restart(id: string) {
    const old = this.nodes.get(id)!;
    return this.add(id, old.durable, old.states);
  }
  isolate(id: string) {
    for (const o of this.nodes.keys()) if (o !== id) this.cut.add(id + "|" + o);
  }
  heal() {
    this.cut.clear();
  }
}

test("majority sizes", () => {
  expect([1, 2, 3, 4, 5].map(majority)).toEqual([1, 2, 2, 3, 3]);
});

test("three voters elect the rank-0 voter and commit ticks on every replica", async () => {
  const s = new Sim(["A", "B", "C"]);
  await s.run(4000);
  expect(s.leader()?.id).toBe("A");
  const a = s.nodes.get("A")!.c;
  expect(a.d.committed.tick).toBeGreaterThan(3);
  await s.run(300);
  for (const id of ["B", "C"]) expect(s.nodes.get(id)!.c.d.committed.seq).toBeGreaterThanOrEqual(a.d.committed.seq - 1);
  expect(s.violations).toEqual([]);
});

test("automatic failover: the primary crashes, a standby takes over from the committed head, no fork", async () => {
  const s = new Sim(["A", "B", "C"]);
  await s.run(4000);
  const before = s.nodes.get("A")!.c.d.committed;
  s.crash("A");
  await s.run(6000);
  const l = s.leader()!;
  expect(l.id).toBe("B");
  expect(l.c.term).toBeGreaterThan(1);
  expect(l.c.d.committed.seq).toBeGreaterThan(before.seq);
  // The new chain extends the old one.
  expect(s.chain.get(before.seq)).toBe(before.hash);
  expect(s.violations).toEqual([]);
});

test("two voters: losing the primary pauses the world (no majority, no election, no commits)", async () => {
  const s = new Sim(["A", "B"]);
  await s.run(4000);
  expect(s.leader()?.id).toBe("A");
  s.crash("A");
  const seq = s.nodes.get("B")!.c.d.committed.seq;
  await s.run(10000);
  expect(s.leader()).toBeNull();
  expect(s.nodes.get("B")!.c.d.committed.seq).toBeLessThanOrEqual(seq + 1);
  expect(s.nodes.get("B")!.c.stats.won).toBe(0);
});

test("partition: an isolated primary steps down; the majority side elects; healing converges on one chain", async () => {
  const s = new Sim(["A", "B", "C", "D", "E"]);
  await s.run(4000);
  expect(s.leader()?.id).toBe("A");
  s.isolate("A");
  await s.run(8000);
  const a = s.nodes.get("A")!.c;
  expect(a.role).not.toBe("LEADER");
  const l = s.leader()!;
  expect(l.id).not.toBe("A");
  const isolatedSeq = a.d.committed.seq;
  s.heal();
  await s.run(5000);
  expect(s.nodes.get("A")!.c.d.committed.seq).toBeGreaterThan(isolatedSeq);
  expect(s.nodes.get("A")!.c.leader).toBe(l.id);
  expect(s.violations).toEqual([]);
});

test("a stale primary is fenced: its old-term proposals are refused", async () => {
  const s = new Sim(["A", "B", "C"]);
  await s.run(4000);
  s.isolate("A");
  await s.run(7000);
  const b = s.nodes.get("B")!.c;
  const stale: Msg = { t: "APPEND", term: 1, commit: b.d.committed, base: b.d.committed, next: { ...b.d.committed, seq: b.d.committed.seq + 1, tick: b.d.committed.tick + 1, hash: "hforged" }, kind: "tick", paused: false };
  const refused = b.stats.refusedAppends;
  await b.receive("A", stale, s.now);
  expect(b.stats.refusedAppends).toBe(refused + 1);
  expect(b.d.accepted.head.hash).not.toBe("hforged");
});

test("manual transfer hands authority to the target with a higher term and no lost tick", async () => {
  const s = new Sim(["A", "B", "C"]);
  await s.run(4000);
  const a = s.nodes.get("A")!.c;
  const term = a.term;
  await a.transfer("C", s.now);
  await s.run(3000);
  const l = s.leader()!;
  expect(l.id).toBe("C");
  expect(l.c.term).toBeGreaterThan(term);
  expect(s.violations).toEqual([]);
});

test("simultaneous candidates never produce two leaders in one term", async () => {
  const s = new Sim(["A", "B", "C", "D", "E"]);
  // Everyone starts campaigning at once (worst case).
  for (const n of s.nodes.values()) (n.c as unknown as { electionAt: number }).electionAt = 0;
  await s.run(12000);
  expect(s.violations).toEqual([]);
  expect(s.leader()).not.toBeNull();
});

test("restart from durable state: a voter keeps its vote and term and rejoins", async () => {
  const s = new Sim(["A", "B", "C"]);
  await s.run(4000);
  const b = s.nodes.get("B")!;
  const term = b.durable.term;
  s.crash("B");
  await s.run(1000);
  const r = s.restart("B");
  expect(r.c.term).toBe(term);
  await s.run(3000);
  expect(r.c.leader).toBe("A");
  expect(r.c.d.committed.seq).toBeGreaterThan(0);
  expect(s.violations).toEqual([]);
});

test("all voters down, then back: the world resumes from the newest accepted head", async () => {
  const s = new Sim(["A", "B", "C"]);
  await s.run(4000);
  const seq = Math.max(...[...s.nodes.values()].map((n) => n.durable.committed.seq));
  for (const id of ["A", "B", "C"]) s.crash(id);
  await s.run(1000);
  for (const id of ["A", "B", "C"]) s.restart(id);
  await s.run(6000);
  expect(s.leader()).not.toBeNull();
  expect(s.leader()!.c.d.committed.seq).toBeGreaterThan(seq);
  expect(s.violations).toEqual([]);
});

test("a replay mismatch is refused and repaired by a full-state install (counted)", async () => {
  const s = new Sim(["A", "B", "C"]);
  s.nodes.get("C")!.mismatch = true;
  await s.run(4000);
  const c = s.nodes.get("C")!.c;
  expect(c.stats.replayMismatches).toBeGreaterThan(0);
  expect(s.nodes.get("A")!.c.stats.installs).toBeGreaterThan(0);
  expect(s.violations).toEqual([]);
});

test("roster changes: add a voter, then remove one (one at a time, both majorities)", async () => {
  const s = new Sim(["A", "B"]);
  await s.run(4000);
  const a = s.nodes.get("A")!;
  // D joins as a non-voter holding the current state (installed out of band).
  const d = s.add("D", structuredClone(a.durable), new Set(a.states));
  expect(d.c.role).toBe("NON_VOTER");
  await expect(a.c.proposeRoster(["A", "B", "D", "E"], s.now)).rejects.toThrow();
  let added = false;
  for (let i = 0; i < 20 && !added; i++) {
    try {
      await a.c.proposeRoster(["A", "B", "D"], s.now);
      added = true;
    } catch {
      await s.run(30);
    }
  }
  expect(added).toBe(true);
  await s.run(2000);
  expect(a.c.roster).toEqual(["A", "B", "D"]);
  expect(d.c.isVoter).toBe(true);
  expect(d.c.role).toBe("FOLLOWER");
  // Now a three-voter world survives the loss of A.
  s.crash("A");
  await s.run(7000);
  expect(s.leader()?.id).toBeDefined();
  expect(["B", "D"]).toContain(s.leader()!.id);
  expect(s.violations).toEqual([]);
});

test("a removed voter learns its removal, stops voting and cannot disrupt the new roster", async () => {
  const s = new Sim(["A", "B", "C"]);
  await s.run(4000);
  const a = s.nodes.get("A")!;
  expect(s.leader()?.id).toBe("A");
  let removed = false;
  for (let i = 0; i < 20 && !removed; i++) {
    try {
      await a.c.proposeRoster(["A", "B"], s.now);
      removed = true;
    } catch {
      await s.run(30);
    }
  }
  expect(removed).toBe(true);
  await s.run(3000);
  const c = s.nodes.get("C")!;
  expect(a.c.roster).toEqual(["A", "B"]);
  expect(c.c.roster).toEqual(["A", "B"]);
  expect(c.c.role).toBe("NON_VOTER");
  const term = a.c.term;
  await s.run(8000);
  expect(s.leader()?.id).toBe("A");
  expect(a.c.term).toBe(term);
  expect(s.violations).toEqual([]);
});

test("non-members cannot vote or append", async () => {
  const s = new Sim(["A", "B", "C"]);
  await s.run(4000);
  const b = s.nodes.get("B")!.c;
  const head = b.d.accepted.head;
  await b.receive("Z", { t: "VOTE_REQ", term: 99, last: { head, term: 99 }, transfer: true }, s.now);
  await b.receive("Z", { t: "APPEND", term: 99, commit: head, base: head, next: null, kind: null, paused: true }, s.now);
  expect(b.term).toBeLessThan(99);
  expect(b.d.paused).toBe(false);
  expect(sameHead(b.d.accepted.head, head) || b.d.accepted.head.seq >= head.seq).toBe(true);
});

test("transfer and new-term messages wait for the previous commit to persist", async () => {
  const s = new Sim(["A", "B", "C"]);
  await s.run(4000);
  const a = s.leader()!.c;
  const follower = "B";
  const term = a.term;
  const before = a.d.committed;
  await a.tick(s.now + 300);
  const pending = a.d.accepted.head;
  expect(pending.seq).toBeGreaterThan(before.seq);

  let release!: () => void;
  let entered!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { entered = resolve; });
  s.beforePersist = async (id, state) => {
    if (id === a.self && state.term === term && state.committed.seq === pending.seq) {
      entered();
      await hold;
    }
  };
  const commit = a.receive(follower, {
    t: "ACK", term, head: pending, ok: true, need: "none",
  }, s.now + 310);
  await started;
  const vote = a.receive(follower, {
    t: "VOTE_REQ", term: term + 1, last: { head: pending, term }, transfer: true,
  }, s.now + 320);
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(a.term).toBe(term);
  } finally {
    release();
    await Promise.all([commit, vote]);
  }
  expect(a.term).toBe(term + 1);
  expect(a.role).toBe("FOLLOWER");
  expect(s.queue.some((entry) => entry.from === a.self &&
    entry.m.t === "APPEND" && entry.m.term === term + 1)).toBe(false);
});
