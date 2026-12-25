"""Phase 12A.3-H1-P2P: browser P2P world, end to end, on one PC.

Independent Chromium processes (own profiles, IndexedDB, identities) play:
  A  always-on primary host (render off, headless simulation)
  B, C  standby replicas (render off)
  O  observer (renders the real 3D planet with SwiftShader)
  T  training worker
  S  a peer without durable storage
Scenarios: creation, joining, replication, NPC frame consistency, manual
transfer, replica loss, primary network loss, primary crash (SIGKILL) and
automatic failover, primary reconnect, browser reload, corrupted checkpoint,
competing candidates, storage unavailable, two-voter safe pause, all peers
down and back, training isolation; plus benchmarks. Every peer's committed
history and leadership terms are audited at the end (no fork, one primary
per term).

Needs a production preview (npm run build && npm run preview) and the
signaling relay (UI_ORIGIN=http://localhost:4173 npm run signal).
  OUT=docs/performance/p2p python scripts/check-p2p.py
"""
import json
import os
import sys
import time
import traceback

sys.path.insert(0, os.path.dirname(__file__))
from p2p_harness import Harness  # noqa: E402

OUT = os.getenv("OUT", "p2p-evidence")
BASE = os.getenv("PREVIEW_URL", "http://localhost:4173/")
MODEL = os.getenv("P2P_WORLD", "natural9")
os.makedirs(OUT, exist_ok=True)
results = []
bench = {}
history = {}
led = {}


def record(name, ok, detail):
    results.append({"scenario": name, "result": "PASS" if ok else "FAIL", "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + " · " + json.dumps(detail, default=str)[:400], flush=True)


def scenario(name):
    def deco(f):
        def run(*a):
            t0 = time.time()
            try:
                d = f(*a) or {}
                d["seconds"] = round(time.time() - t0, 1)
                record(name, True, d)
            except Exception as e:  # keep going: report every scenario
                logs = {}
                for p in live():
                    try:
                        logs[p.name] = [x["s"] for x in p.js("() => globalThis.__p2p.log")[:12]]
                    except Exception:
                        pass
                record(name, False, {"error": repr(e)[:400], "trace": traceback.format_exc()[-800:], "logs": logs})
        return run
    return deco


h = Harness(BASE)
P = {}


def live():
    return [p for p in P.values() if p.page is not None]


def audit():
    """Collect committed histories and led terms from live peers."""
    for p in live():
        try:
            hist = p.js("() => [...globalThis.__p2p.history.entries()]")
            for seq, hsh in hist:
                history.setdefault(seq, set()).add(hsh)
            for t in p.js("() => globalThis.__p2p.ledTerms"):
                led.setdefault(t, set()).add(p.js("() => globalThis.__p2p.me.id"))
        except Exception:
            pass


def d(p):
    return p.diag()


def primary():
    for p in live():
        try:
            if d(p)["role"] == "PRIMARY_HOST":
                return p
        except Exception:
            pass
    return None


def seq(p):
    c = d(p)["committed"]
    return c["seq"] if c else -1


def wait_primary(timeout=60, exclude=()):
    def cond():
        ps = [p for p in live() if p.name not in exclude and d(p)["role"] == "PRIMARY_HOST" and d(p)["tps"] >= 0]
        return ps[0] if len(ps) == 1 else None
    return h.wait(cond, timeout, what="one primary")


def cdp_metrics(p):
    # One session per page: Performance metrics are counted from enable.
    s = getattr(p, "_perf", None)
    if s is None or getattr(p, "_perf_page", None) is not p.page:
        s = p.page.context.new_cdp_session(p.page)
        s.send("Performance.enable")
        p._perf, p._perf_page = s, p.page
    m = {x["name"]: x["value"] for x in s.send("Performance.getMetrics")["metrics"]}
    return m


try:
    for name, kw in [("A", {}), ("B", {}), ("C", {}), ("O", {"render": True})]:
        P[name] = h.peer(name, **kw).start()
    A, B, C, O = P["A"], P["B"], P["C"], P["O"]
    invite = None

    @scenario(f"01 world creation (A, {MODEL} R128 seed 73)")
    def s01():
        global invite
        t0 = time.time()
        invite = A.create(MODEL, 128, 73)
        A.js("() => globalThis.__p2p.autoAdmit = true")
        h.wait(lambda: d(A)["committed"]["tick"] >= 3, 60, what="first ticks")
        return {"createSeconds": round(time.time() - t0, 1), "world": invite.split(":")[2], "role": d(A)["role"]}
    s01()

    @scenario("L. duplicate tab of the primary's browser cannot use its identity or checkpoints")
    def sL():
        tab = A.page.context.new_page()
        tab.goto(BASE + "?p2p&render=0", wait_until="domcontentloaded")
        tab.wait_for_function("() => !!globalThis.__p2p", timeout=120000)
        info = tab.evaluate("() => ({ kind: globalThis.__p2p.storage.kind, id: globalThis.__p2p.me.id, persistent: globalThis.__p2p.me.persistent })")
        main_id = A.js("() => globalThis.__p2p.me.id")
        tab.close()
        assert info["kind"] == "memory" and info["id"] != main_id and not info["persistent"], info
        return {"secondTab": info, "primaryId": main_id[:8]}
    sL()

    @scenario("02 peers join (B, C standby replicas; O observer)")
    def s02():
        out = {}
        for p in (B, C):
            t0 = time.time()
            p.join(invite, "voter")
            h.wait(lambda: d(p)["role"] == "STANDBY_REPLICA", 90, what=p.name + " standby")
            out[p.name + "JoinSeconds"] = round(time.time() - t0, 1)
        O.join(invite, "observer")
        h.wait(lambda: d(O)["frameTick"] is not None, 90, what="observer frames")
        assert all(p.js("() => globalThis.__p2p.rec.model") == MODEL for p in (B, C, O))
        roster = d(A)["roster"]
        assert len(roster) == 3, roster
        out["roster"] = [r[:8] for r in roster]
        out["installs"] = d(A)["installs"]
        return out
    s02()

    @scenario("03 state replication (same committed hash on every voter)")
    def s03():
        def same():
            ds = [d(p) for p in (A, B, C)]
            seqs = {x["committed"]["seq"] for x in ds}
            hashes = {x["committed"]["hash"] for x in ds}
            return (len(seqs) == 1 and len(hashes) == 1) and ds
        ds, _ = h.wait(same, 30, step=0.05, what="equal heads")
        return {"seq": ds[0]["committed"]["seq"], "tick": ds[0]["committed"]["tick"], "hash": ds[0]["committed"]["hash"][:16], "replayMismatches": [x["consensus"]["replayMismatches"] for x in ds]}
    s03()

    @scenario("04 NPC and wildlife consistency (observer frame = primary's view of the same head)")
    def s04():
        def check():
            f = O.js("() => { const f = globalThis.__p2p.frame; return f && { hash: f.p2p.hash, tick: f.regions[0].tick, regions: f.regions } }")
            if not f:
                return None
            v = A.js("async (h) => { const n = globalThis.__p2p; try { return (await n.sim.call({ op: 'view', hash: h })).regions } catch { return null } }", f["hash"])
            if v is None:
                return None
            return f, v
        (f, v), _ = h.wait(check, 30, what="matching frame")
        assert json.dumps(f["regions"], sort_keys=True) == json.dumps(v, sort_keys=True), "observer frame differs from primary view"
        actors = sum(len(r["actors"]) for r in v)
        wild = sum(len(r.get("wildlife", [])) for r in v)
        return {"tick": f["tick"], "actors": actors, "wildlife": wild, "identical": True}
    s04()

    O.page.wait_for_timeout(6000)
    O.page.screenshot(path=os.path.join(OUT, "p01-observer-planet.png"))
    # NPC-scale view of the same replicated world (presentation only).
    O.page.select_option("#camera", "follow")
    O.page.wait_for_timeout(8000)
    O.page.screenshot(path=os.path.join(OUT, "p03-observer-npc-follow.png"))
    O.page.select_option("#camera", "planet")

    @scenario("05 benchmark (30 s steady state)")
    def s05():
        start = {p.name: (d(p), cdp_metrics(p), time.time()) for p in (A, B, C, O)}
        time.sleep(30)
        out = {}
        for p in (A, B, C, O):
            d0, m0, t0 = start[p.name]
            d1, m1, t1 = d(p), cdp_metrics(p), time.time()
            wall = t1 - t0
            out[p.name] = {
                "role": d1["role"],
                "ticksPerSecond": round((d1["committed"]["seq"] - d0["committed"]["seq"]) / wall, 2) if d1["committed"] and d0["committed"] else None,
                "stepMs": d1["stepMs"],
                "commitLatencyMs": d1["commitLatencyMs"],
                "inKBps": round((d1["bytesIn"] - d0["bytesIn"]) / wall / 1024, 1),
                "outKBps": round((d1["bytesOut"] - d0["bytesOut"]) / wall / 1024, 1),
                "cpuShare": round((m1.get("TaskDuration", 0) - m0.get("TaskDuration", 0)) / wall, 3),
                "jsHeapMB": round(m1.get("JSHeapUsedSize", 0) / 1048576, 1),
                "workerPulse": d1["workerPulse"],
                "mainLag": d1["mainLag"],
            }
        r = O.js("() => { const s = globalThis.__p2pScreen && globalThis.__p2pScreen(); return s ? { fps: s.fps(), triangles: s.triangles(), memory: s.memory(), metrics: s.metrics ? s.metrics() : null } : null }")
        out["O"]["render"] = r
        out["O"]["fps"] = d(O)["links"] and O.js("() => globalThis.__p2p.fps")
        bench["steady"] = out
        print("Benchmark details", json.dumps({
            name: {key: sample.get(key) for key in ("stepMs", "commitLatencyMs", "workerPulse", "mainLag", "inKBps", "jsHeapMB", "fps")}
            for name, sample in out.items()
        }), flush=True)
        return {k: {kk: vv for kk, vv in v.items() if kk in ("role", "ticksPerSecond", "outKBps", "cpuShare")} for k, v in out.items()}
    s05()
    audit()

    @scenario("06 manual host transfer A → B → A")
    def s06():
        t0 = time.time()
        b_id = B.js("() => globalThis.__p2p.me.id")
        a_id = A.js("() => globalThis.__p2p.me.id")
        term0 = d(A)["term"]
        A.js("(id) => globalThis.__p2p.transfer(id)", b_id)
        h.wait(lambda: d(B)["role"] == "PRIMARY_HOST" and d(B)["tps"] > 0, 30, what="B primary")
        s0 = seq(B)
        h.wait(lambda: seq(B) > s0 + 2, 20, what="B commits")
        t_ab = time.time() - t0
        assert d(A)["role"] == "STANDBY_REPLICA"
        t1 = time.time()
        B.js("(id) => globalThis.__p2p.transfer(id)", a_id)
        h.wait(lambda: d(A)["role"] == "PRIMARY_HOST", 30, what="A primary again")
        s1 = seq(A)
        h.wait(lambda: seq(A) > s1 + 2, 20, what="A commits")
        audit()
        return {"A_to_B_seconds": round(t_ab, 2), "B_to_A_seconds": round(time.time() - t1, 2), "terms": [term0, d(B)["term"], d(A)["term"]]}
    s06()

    @scenario("C. replica disconnects and reconnects (world continues)")
    def sC():
        C.offline(True)
        s0 = seq(A)
        time.sleep(8)
        moved = seq(A) - s0
        assert moved > 5, moved
        C.offline(False)
        h.wait(lambda: abs(seq(C) - seq(A)) <= 2 and d(C)["role"] == "STANDBY_REPLICA", 60, what="C catches up")
        return {"ticksWhileCDown": moved, "CInstalls": d(C)["consensus"]["installs"]}
    sC()
    audit()

    @scenario("B. primary loses network (fenced; majority elects; rejoins as standby)")
    def sB():
        t0 = time.time()
        A.offline(True)
        newp, dt = wait_primary(30, exclude=("A",))
        h.wait(lambda: d(A)["role"] != "PRIMARY_HOST", 10, what="A steps down (lease)")
        a_down = time.time() - t0
        s0 = seq(newp)
        h.wait(lambda: seq(newp) > s0 + 3, 20, what="new primary commits")
        aseq = seq(A)
        time.sleep(2)
        assert seq(A) == aseq, "isolated A must not commit"
        A.offline(False)
        h.wait(lambda: d(A)["role"] == "STANDBY_REPLICA" and abs(seq(A) - seq(newp)) <= 2, 60, what="A rejoins as standby")
        audit()
        return {"newPrimary": newp.name, "electedAfterSeconds": round(dt, 2), "isolatedPrimaryFencedAfterSeconds": round(a_down, 2), "term": d(newp)["term"]}
    sB()

    @scenario("A/9. primary crashes (SIGKILL): automatic failover, observer follows")
    def sA():
        pr = primary()
        assert pr
        before = d(pr)
        fticks = d(O)["frameTick"]
        npc_before = O.js("() => globalThis.__p2p.frame.regions.flatMap(r => r.actors.map(a => a.id)).sort()")
        wild_before = O.js("() => globalThis.__p2p.frame.regions.reduce((n, r) => n + (r.wildlife ? r.wildlife.length : 0), 0)")
        t0 = time.time()
        pr.kill()
        newp, _ = wait_primary(60, exclude=(pr.name,))
        s0 = before["committed"]["seq"]
        h.wait(lambda: seq(newp) > s0 + 1, 30, step=0.05, what="first commit after failover")
        failover = time.time() - t0
        h.wait(lambda: (d(O)["frameTick"] or 0) > fticks + 3, 60, what="observer frames from new primary")
        npc_after = O.js("() => globalThis.__p2p.frame.regions.flatMap(r => r.actors.map(a => a.id)).sort()")
        wild_after = O.js("() => globalThis.__p2p.frame.regions.reduce((n, r) => n + (r.wildlife ? r.wildlife.length : 0), 0)")
        assert npc_before == npc_after, "NPC identities changed"
        O.page.screenshot(path=os.path.join(OUT, "p02-observer-after-failover.png"))
        audit()
        bench["failoverSeconds"] = round(failover, 2)
        return {"crashed": pr.name, "newPrimary": newp.name, "failoverSeconds": round(failover, 2), "term": d(newp)["term"], "npcs": len(npc_after), "wildlifeBefore": wild_before, "wildlifeAfter": wild_after, "observerFrameTick": d(O)["frameTick"], "crashedName": pr.name}
    sA()
    crashed = [p for p in P.values() if p.page is None][0]
    world = invite.split(":")[2]

    @scenario("D/14. crashed primary restarts (same profile): rejoins as standby, no duplicate authority")
    def sD():
        crashed.start()
        crashed.resume(world)
        h.wait(lambda: d(crashed)["role"] == "STANDBY_REPLICA" and abs(seq(crashed) - seq(primary())) <= 2, 90, what="restarted peer catches up")
        prims = [p.name for p in live() if d(p)["role"] == "PRIMARY_HOST"]
        assert len(prims) == 1, prims
        audit()
        return {"restarted": crashed.name, "role": d(crashed)["role"], "term": d(crashed)["term"], "primaries": prims}
    sD()

    @scenario("E. browser reload (standby and observer)")
    def sE():
        pr = primary()
        st = [p for p in (A, B, C) if p is not pr][0]
        st.page.reload()
        st.page.wait_for_function("() => !!globalThis.__p2p", timeout=120000)
        st.resume(world)
        h.wait(lambda: d(st)["role"] == "STANDBY_REPLICA" and abs(seq(st) - seq(pr)) <= 2, 90, what="reloaded standby")
        O.page.reload()
        O.page.wait_for_function("() => !!globalThis.__p2p", timeout=120000)
        O.resume(world)
        h.wait(lambda: d(O)["frameTick"] is not None, 90, what="observer frames after reload")
        audit()
        return {"standby": st.name, "observerFrameTick": d(O)["frameTick"]}
    sE()

    @scenario("F. corrupted checkpoint detected, quarantined, repaired from the primary")
    def sF():
        pr = primary()
        st = [p for p in (A, B, C) if p is not pr][-1]
        hsh = d(st)["committed"]["hash"]
        st.js("() => globalThis.__p2p.shutdown('test: corrupt checkpoint')")
        assert st.js("(h) => globalThis.__p2p.storage.tamper(h)", hsh)
        st.page.reload()
        st.page.wait_for_function("() => !!globalThis.__p2p", timeout=120000)
        st.resume(world)
        q = st.js("() => globalThis.__p2p.quarantined")
        log = st.js("() => globalThis.__p2p.log.map(l => l.s).slice(0, 12)")
        h.wait(lambda: not st.js("() => globalThis.__p2p.quarantined") and d(st)["role"] == "STANDBY_REPLICA", 90, what="repaired")
        audit()
        return {"peer": st.name, "detected": q, "rejectedLog": [x for x in log if "rejected" in x][:1], "afterRepair": d(st)["health"]}
    sF()

    @scenario("G. two peers attempt leadership at once (after a primary loss)")
    def sG():
        pr = primary()
        others = [p for p in (A, B, C) if p is not pr]
        pr.kill()
        for p in others:
            p.js("() => { const c = globalThis.__p2p.consensus; c.electionAt = 0; c.heardLeader = -Infinity }")
        newp, dt = wait_primary(60, exclude=(pr.name,))
        audit()
        terms = {t: sorted(x[:8] for x in v) for t, v in led.items()}
        dup = {t: v for t, v in terms.items() if len(v) > 1}
        assert not dup, dup
        pr.start()
        pr.resume(world)
        h.wait(lambda: d(pr)["role"] == "STANDBY_REPLICA", 90, what="restart")
        return {"newPrimary": newp.name, "electedSeconds": round(dt, 2), "termsLed": terms}
    sG()

    @scenario("I. storage unavailable: the peer can observe but never vote or found a world")
    def sI():
        S = P["S"] = h.peer("S", storage="memory").start()
        S.join(invite, "voter")
        time.sleep(12)
        dd = d(S)
        assert dd["role"] != "STANDBY_REPLICA", dd["role"]
        log = S.js("() => globalThis.__p2p.log.map(l => l.s)")
        sid = S.js("() => globalThis.__p2p.me.id")
        pr = primary()
        pr.js("() => globalThis.__p2p.autoAdmit = true")
        time.sleep(8)
        for p in (A, B, C):
            if p.page is not None:
                assert sid not in d(p)["roster"], p.name + " has the non-durable peer in its roster"
        assert len(d(pr)["roster"]) == 3, d(pr)["roster"]
        assert d(S)["frameTick"] is not None, "the non-durable peer still observes" 
        S.close()
        P.pop("S")
        return {"role": dd["role"], "storage": dd["storage"], "note": [x for x in log if "durable" in x or "IndexedDB" in x][:2]}
    sI()

    @scenario("K. two-voter world: losing the primary pauses safely (no election, no commits)")
    def sK():
        pr = primary()
        vs = [p for p in (A, B, C) if p is not pr]
        drop = vs[-1]
        pr.js("(id) => globalThis.__p2p.removeVoter(id)", drop.js("() => globalThis.__p2p.me.id"))
        h.wait(lambda: len(d(pr)["roster"]) == 2, 30, what="roster of two")
        keep = vs[0]
        h.wait(lambda: len(d(keep)["roster"]) == 2, 30, what="standby sees roster of two")
        pr.kill()
        s0 = seq(keep)
        time.sleep(12)
        dd = d(keep)
        assert dd["role"] != "PRIMARY_HOST" and seq(keep) <= s0 + 1, dd["role"]
        assert dd["health"].startswith("paused: no majority"), dd["health"]
        paused = dd["health"]
        pr.start()
        pr.resume(world)
        newp, _ = wait_primary(90)
        s1 = seq(newp)
        h.wait(lambda: seq(newp) > s1 + 3, 30, what="resumed")
        # Re-admit the dropped voter.
        newp.js("() => globalThis.__p2p.autoAdmit = true")
        drop.page.reload()
        drop.page.wait_for_function("() => !!globalThis.__p2p", timeout=120000)
        drop.resume(world)
        h.wait(lambda: len(d(newp)["roster"]) == 3, 120, what="re-admitted")
        audit()
        return {"survivorHealth": paused, "survivorSeqFrozen": True, "resumedPrimary": newp.name}
    sK()

    @scenario("J/16. all peers disconnect, then restart: resume from the last committed state")
    def sJ():
        pr = primary()
        last = d(pr)["committed"]
        audit()
        for p in (A, B, C, O):
            p.kill()
        time.sleep(3)
        t0 = time.time()
        for p in (A, B, C):
            p.start()
            p.resume(world)
        newp, _ = wait_primary(120)
        h.wait(lambda: seq(newp) > last["seq"] + 2, 60, what="ticks after full restart")
        audit()
        resumed = (time.time() - t0)
        O.start()
        O.resume(world)
        h.wait(lambda: d(O)["frameTick"] is not None, 90, what="observer back")
        assert last["hash"] in history.get(last["seq"], set())
        return {"lastTickBefore": last["tick"], "tickAfter": d(newp)["committed"]["tick"], "resumeSeconds": round(resumed, 1), "primary": newp.name}
    sJ()

    @scenario("11. training worker runs an isolated job; the live world is untouched")
    def sT():
        T = P["T"] = h.peer("T").start()
        T.join(invite, "trainer")
        pr = primary()
        tid = T.js("() => globalThis.__p2p.me.id")
        h.wait(lambda: pr.js("(id) => globalThis.__p2p.links.has(id)", tid), 60, what="trainer linked")
        h.wait(lambda: T.js("() => !!globalThis.__p2p.frame"), 60, what="trainer sees primary")
        roster0 = d(pr)["roster"]
        pr.page.wait_for_selector(f'[data-train="{tid}"]', timeout=30000)
        pr.page.click(f'[data-train="{tid}"]')
        h.wait(lambda: "candidate" in " ".join(x["s"] for x in pr.js("() => globalThis.__p2p.log")[:20]) or "rejected" in " ".join(x["s"] for x in pr.js("() => globalThis.__p2p.log")[:20]), 300, step=1, what="training result")
        log = [x["s"] for x in pr.js("() => globalThis.__p2p.log")[:20] if "candidate" in x["s"] or "training" in x["s"]]
        assert d(pr)["roster"] == roster0 and tid not in roster0
        assert d(T)["role"] == "TRAINING_WORKER" and T.js("() => globalThis.__p2p.consensus") is None
        T.close()
        P.pop("T")
        return {"result": log[:2]}
    sT()

    audit()
    forks = {s: list(v) for s, v in history.items() if len(v) > 1}
    dup = {t: list(v) for t, v in led.items() if len(v) > 1}
    record("Audit: no committed fork, one primary per term", not forks and not dup, {"committedSeqsAudited": len(history), "forks": forks, "termsWithTwoPrimaries": dup, "terms": sorted(led)})
finally:
    with open(os.path.join(OUT, "p2p-results.json"), "w") as f:
        json.dump({"results": results, "bench": bench, "base": BASE}, f, indent=1, default=str)
    for p in P.values():
        if p.console:
            print(p.name, "console tail:", p.console[-3:])
    h.stop()
print(sum(r["result"] == "PASS" for r in results), "/", len(results), "PASS")
sys.exit(0 if results and all(r["result"] == "PASS" for r in results) else 1)
