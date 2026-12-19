"""Summarise the OPT.3 browser profiles (run inside this folder).

Inputs: browser-{opt2r,opt3,opt3-off}.json.gz written by
scripts/profile-terrain-browser.py (RUNS=3 COMPLETE=1, see the report).
Medians over runs with [min-max]; SwiftShader figures, not hardware GPU.
"""
import gzip
import json
import statistics as st


def load(n):
    return json.load(gzip.open(f"browser-{n}.json.gz"))["results"]


sets = {"OPT.2R": load("opt2r"), "OPT.3": load("opt3"), "OPT.3 geomorph=0": load("opt3-off")}
med = lambda v: round(st.median(v), 2) if v else None


def rng(v):
    v = [x for x in v if x is not None]
    return f"{med(v)} [{round(min(v), 2)}-{round(max(v), 2)}]" if v else "-"


print("runs", sum(len(s) for s in sets.values()), "errors", sum(len(r["errors"]) for s in sets.values() for r in s))
scen = sorted({(r["world"], r["radius"], r["quality"]) for s in sets.values() for r in s})
for sc in scen:
    print("==", sc)
    for name, rs in sets.items():
        rs = [r for r in rs if (r["world"], r["radius"], r["quality"]) == sc]
        if not rs:
            continue
        ff = [r["startup"].get("firstFrameMs") for r in rs]
        print(" ", name, "n", len(rs), "ready", rng([r["readyS"] for r in rs]), "firstFrame", rng(ff))
        for v in ["orbital", "regional", "ground", "groundRevisit"]:
            vs = [r["views"][v] for r in rs if v in r["views"]]
            if not vs:
                continue
            S = lambda k, f="max": [x["profile"]["stages"].get(k, {}).get(f) for x in vs]
            g = lambda k: [x.get(k) for x in vs]
            rend = [x["profile"].get("renderer") or {} for x in vs]
            print("   ", v,
                  "terrain", rng(g("convergedAtS")), "complete", rng(g("completeAtS")),
                  "| selMax", rng(S("frame.select")), "lodMorph p50/max", med([y for y in S("lod.morph", "median") if y is not None]), med([y for y in S("lod.morph") if y is not None]),
                  "| frame p50", med([y for y in S("frame.interval", "median") if y]), "p95", med([y for y in S("frame.interval", "p95") if y]),
                  "| LT total", rng([x["longtasks"]["totalMs"] for x in vs]),
                  "| calls", med([y.get("calls") for y in rend if y.get("calls") is not None]),
                  "tris", med([y.get("triangles") for y in rend if y.get("triangles") is not None]),
                  "geoms", med([y.get("geometries") for y in rend if y.get("geometries") is not None]),
                  "programs", med([y.get("programs") for y in rend if y.get("programs") is not None]),
                  "| shown", med([x["terrain"]["shown"] for x in vs]),
                  "liveMB", med([x["profile"]["liveBytes"] / 1e6 for x in vs]),
                  "peakMB", med([x["profile"]["peakBytes"] / 1e6 for x in vs]),
                  "heap", med(g("heapMB")),
                  "wHeap", med([sum(h for h in x.get("workerHeapMB", []) if isinstance(h, (int, float))) for x in vs]),
                  "| worker.build p50", med([y for y in S("worker.build", "median") if y]),
                  "queue.wait p50/p95", med([y for y in S("queue.wait", "median") if y is not None]), med([y for y in S("queue.wait", "p95") if y is not None]),
                  "req->insert p50", med([y for y in S("latency.requestToFirstFrame", "median") if y is not None]),
                  "inst", med([x["terrain"]["instances"] for x in vs]))
