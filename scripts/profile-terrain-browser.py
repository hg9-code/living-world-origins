"""Phase 12A.1R.2-OPT.1/OPT.2 browser terrain profiling (development only).

Serve a build (npm run build && npm run preview), then:
  PREVIEW_URL=http://localhost:4173/ OUT=perf-out RUNS=3 \
    python scripts/profile-terrain-browser.py

Each run is a fresh browser context (cold HTTP, module, relief and patch
caches) that loads the realistic-planet demo with ?profile=terrain, then
converges three views in order: orbital, regional and ground. It then
leaves and returns to the ground view (warm revisit). Every view records
the in-page terrain profiler, long tasks (PerformanceObserver), event-loop
lag, Event Timing input delays for synthetic pointer moves, renderer info
and the JS heap.

CPU_PROFILE=1 additionally records a V8 CPU profile (CDP) of the orbital,
regional and ground views and aggregates self time by function and source location; serve the
dev server for that (unminified names).

Scenarios: SCENARIOS="world:radius:quality,..." (default: the
representative set documented in docs/performance/TERRAIN_BENCHMARKS.md).
WORKERS="default,0,1,2" (OPT.2) repeats every scenario per terrain worker
setting: "default" leaves the URL alone (the build's own default), a number
adds ?terrainWorkers=N (0 = main-thread fallback). Builds without OPT.2
ignore the parameter, so the same command measures a pre-OPT.2 build.
Uses SwiftShader unless CHROMIUM_ARGS overrides it. Presentation hooks only;
the simulation stays paused and is never touched.
"""
import json
import os
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.getenv("OUT", "perf-out"))
runs = int(os.getenv("RUNS", "3"))
timeout_s = float(os.getenv("CONVERGE_S", "120"))
cpu_profile = os.getenv("CPU_PROFILE") == "1"
scenarios = [
    s.split(":")
    for s in os.getenv(
        "SCENARIOS",
        "legacy:32:LOW_MOBILE,natural:32:LOW_MOBILE,"
        "legacy:32:DESKTOP_HIGH,natural:32:DESKTOP_HIGH,"
        "natural:128:DESKTOP_HIGH,natural:512:DESKTOP_HIGH",
    ).split(",")
]
args = os.getenv(
    "CHROMIUM_ARGS", "--enable-unsafe-swiftshader --use-angle=swiftshader"
).split()
workers = os.getenv("WORKERS", "default").split(",")
out.mkdir(parents=True, exist_ok=True)

# Installed before any page script: long tasks, event-loop lag and Event
# Timing entries go to window.__perf, which the runner drains per view.
probe = """
window.__perf = { longtasks: [], lag: [], events: [] };
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries())
    window.__perf.longtasks.push([e.startTime, e.duration]); })
    .observe({ type: 'longtask', buffered: true });
} catch (e) { window.__perf.noLongtask = String(e); }
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries())
    window.__perf.events.push([e.name, e.duration, e.processingStart - e.startTime]); })
    .observe({ type: 'event', durationThreshold: 16, buffered: true });
} catch (e) { window.__perf.noEvent = String(e); }
(function tick() {
  const want = performance.now() + 50;
  setTimeout(() => { window.__perf.lag.push(performance.now() - want); tick(); }, 50);
})();
"""

drain = """() => { const p = window.__perf; const r = {
  longtasks: p.longtasks, lag: p.lag, events: p.events,
  noLongtask: p.noLongtask, noEvent: p.noEvent };
  p.longtasks = []; p.lag = []; p.events = []; return r; }"""


def stats(v):
    v = sorted(v)
    n = len(v)
    if not n:
        return {"n": 0, "median": None, "min": None, "max": None, "p95": None}
    return {
        "n": n,
        "median": v[n // 2],
        "min": v[0],
        "max": v[-1],
        "p95": v[min(n - 1, int(0.95 * n))] if n >= 20 else None,
    }


def converge(page, label):
    """Wait until no terrain patch is pending for 1.5 s, or time out."""
    start = time.time()
    quiet = None
    polls = []
    converged_at = None
    while time.time() - start < timeout_s:
        # Synthetic pointer moves exercise input handling during streaming.
        page.mouse.move(600 + len(polls) % 7, 400)
        t = page.evaluate("window.__origins.terrain()")
        polls.append([round(time.time() - start, 2), t["pending"], t["builds"]])
        if t["pending"] == 0:
            quiet = quiet or time.time()
            converged_at = quiet - start
            if time.time() - quiet > 1.5:
                break
        else:
            quiet = None
        page.wait_for_timeout(250)
    wall = time.time() - start
    return {
        "label": label,
        "wallS": wall,
        "converged": wall < timeout_s,
        # First poll (250 ms period) at which nothing was pending any more.
        "convergedAtS": converged_at if wall < timeout_s else None,
        "polls": polls,
    }


def view(page, name, action, cdp=None):
    page.evaluate("window.__origins.profileReset()")
    page.evaluate(drain)
    if cdp:
        cdp.send("Profiler.enable")
        cdp.send("Profiler.setSamplingInterval", {"interval": 500})
        cdp.send("Profiler.start")
    page.evaluate(action)
    c = converge(page, name)
    prof = cdp.send("Profiler.stop")["profile"] if cdp else None
    p = page.evaluate(drain)
    r = {
        **c,
        "profile": page.evaluate("window.__origins.profile()"),
        "terrain": page.evaluate("window.__origins.terrain()"),
        "metrics": page.evaluate("window.__origins.metrics()"),
        "heapMB": page.evaluate(
            "performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null"
        ),
        "longtasks": {
            **stats([d for _, d in p["longtasks"]]),
            "totalMs": sum(d for _, d in p["longtasks"]),
            "unsupported": p.get("noLongtask"),
        },
        "eventLoopLagMs": stats(p["lag"]),
        "inputDelayMs": {
            **stats([d for _, _, d in p["events"]]),
            "unsupported": p.get("noEvent"),
        },
    }
    if prof:
        r["cpuTop"] = aggregate(prof)
    return r


def aggregate(prof):
    """Self time per function and location from a V8 sampling profile."""
    nodes = {n["id"]: n for n in prof["nodes"]}
    counts = {}
    for s in prof["samples"]:
        counts[s] = counts.get(s, 0) + 1
    total = len(prof["samples"])
    span = (prof["endTime"] - prof["startTime"]) / 1000
    by = {}
    for nid, c in counts.items():
        f = nodes[nid]["callFrame"]
        url = f["url"].split("/src/")[-1] if "/src/" in f["url"] else f["url"].split("/")[-1]
        key = f"{f['functionName'] or '(anonymous)'} {url}:{f['lineNumber'] + 1}"
        by[key] = by.get(key, 0) + c
    top = sorted(by.items(), key=lambda kv: -kv[1])[:40]
    return {
        "spanMs": span,
        "samples": total,
        "top": [{"fn": k, "selfMs": span * c / total, "share": c / total} for k, c in top],
    }


results = []
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(executable_path=os.getenv("CHROMIUM"), args=args)
    env = {"browser": browser.version, "args": args}
    for (world, radius, quality), workers_param in [
        (s, w) for s in scenarios for w in workers
    ]:
        for run in range(runs):
            ctx = browser.new_context(viewport={"width": 1200, "height": 800})
            ctx.add_init_script(probe)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            t0 = time.time()
            page.goto(
                f"{base}/?PHASE_12A1R_REALISTIC_PLANET_DEMO&profile=terrain"
                f"&quality={quality}&world={world}&radius={radius}"
                + ("" if workers_param == "default" else f"&terrainWorkers={workers_param}")
            )
            page.locator("#notice").filter(has_text="Tick 0").wait_for(timeout=180000)
            ready_s = time.time() - t0
            startup = page.evaluate(
                "({ profile: window.__origins.profile(), library: window.__origins.library,"
                " nav: performance.getEntriesByType('navigation').map(e => e.toJSON()),"
                " paint: performance.getEntriesByType('paint').map(e => [e.name, e.startTime]) })"
            )
            print(world, radius, quality, "workers", workers_param, "run", run, "ready", round(ready_s, 1), "s", flush=True)
            nova = page.evaluate("window.__origins.actorUp('Nova')")
            spot = page.evaluate(f"window.__origins.clearNear({nova}, 3)")
            ground = f"window.__origins.stand({spot},{nova},0.12)"
            cdp = ctx.new_cdp_session(page) if cpu_profile else None
            views = {
                "orbital": view(page, "orbital", "window.__origins.orbit(0.0,0.35,1.0)", cdp),
                "regional": view(page, "regional", "window.__origins.orbit(0.0,0.35,0.4)", cdp),
                "ground": view(page, "ground", ground, cdp),
            }
            # Leave to orbit, then return: patches near the NPC are cached
            # unless evicted (cache 24 or 64 hidden patches).
            view(page, "leave", "window.__origins.orbit(2.4,0.2,1.0)")
            views["groundRevisit"] = view(page, "groundRevisit", ground)
            r = {
                "world": world,
                "radius": int(radius),
                "quality": quality,
                "workers": workers_param,
                "run": run,
                "readyS": ready_s,
                "startup": startup,
                "views": views,
                "errors": errors,
                "gl": views["ground"]["profile"]["renderer"]["gl"],
            }
            results.append(r)
            for k, v in views.items():
                st = v["profile"]["stages"]
                b = st.get("worker.build") or st.get("build.total") or {}
                print(
                    "  ",
                    k,
                    "converged at",
                    v["convergedAtS"] and round(v["convergedAtS"], 1),
                    "s builds",
                    b.get("count"),
                    "median",
                    round(b.get("median") or 0, 1),
                    "ms frame p50",
                    round(st.get("frame.interval", {}).get("median") or 0),
                    "ms longtasks",
                    v["longtasks"]["n"],
                    "max",
                    v["longtasks"]["max"],
                    flush=True,
                )
            ctx.close()
            (out / "browser-profile.json").write_text(
                json.dumps({"env": env, "results": results}, indent=1)
            )
    browser.close()
