"""M2R.1 browser planner: module Web Worker vs main-thread time slices.

The offline natural7 demo (?PHASE_12A1R_REALISTIC_PLANET_DEMO, the page's
own authoritative engine) loads the M2R sailboat checkpoint "loaded at A"
(m2r-evidence/checkpoints/r06-npc-seated.json, from npm run m2r:scenarios),
asks for the A → B voyage and advances one tick every 250 ms until the
route is accepted, while rendering. Measured on the main thread for
?planner=worker and ?planner=inline, REPEATS times each: long tasks
(PerformanceObserver), rAF gaps, planner statistics, the acceptance tick
and route digest (must be equal for both executors: work-1 schedule).
Needs a secure context (localhost) for this page's Web Crypto.
    BASE=http://localhost:4173/ OUT=file.json python scripts/check-m2r1-browser.py
SwiftShader on one machine: frame times are not GPU numbers.
"""
import json
import os
import pathlib
import time

from playwright.sync_api import sync_playwright

base = os.environ.get("BASE", "http://localhost:4173/").rstrip("/") + "/"
out = os.environ.get("OUT")
repeats = int(os.environ.get("REPEATS", "2"))
cps = pathlib.Path("m2r-evidence/checkpoints")
sealed = json.loads((cps / "r06-npc-seated.json").read_text())
hb = json.loads((cps / "index.json").read_text())["harbours"]["B"]

MEASURE = """async ([hb, tickMs, maxTicks]) => {
  const o = window.__origins;
  const lt = [];
  const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) lt.push(e.duration); });
  po.observe({ type: 'longtask', buffered: false });
  const gaps = [];
  let last = performance.now(), running = true;
  const raf = (t) => { gaps.push(t - last); last = t; if (running) requestAnimationFrame(raf); };
  requestAnimationFrame(raf);
  const seen = o.outcomes().length;
  const t0 = performance.now();
  const r = await o.transport({ kind: 'voyage', vessel: 'Vessel-1', to: hb.up, dest: 'CONTINENT_B', berth: hb.forward });
  const commandMs = performance.now() - t0;
  let accepted = null, ticks = 0;
  const advMs = [];
  while (!accepted && ticks < maxTicks) {
    await new Promise((res) => setTimeout(res, tickMs));
    const a = performance.now();
    await o.advance(1);
    advMs.push(performance.now() - a);
    ticks++;
    accepted = o.outcomes().slice(seen).find((x) => x.outcome === 'accepted' || x.outcome === 'failed') || null;
  }
  const wall = performance.now() - t0;
  running = false;
  po.disconnect();
  const s = (a) => [...a].sort((x, y) => x - y);
  const g = s(gaps), lts = s(lt), adv = s(advMs);
  return { command: r.ok, commandMs, accepted, ticks, wallMs: wall,
    longTasks: { n: lts.length, totalMs: lts.reduce((x, y) => x + y, 0), max: lts.at(-1) ?? 0 },
    rafGapMs: { p50: g[g.length >> 1], p95: g[Math.floor(g.length * 0.95)], max: g.at(-1), frames: g.length },
    advanceMs: { p50: adv[adv.length >> 1], max: adv.at(-1) },
    planner: o.planner() };
}"""

runs = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    for rep in range(repeats):
        for mode in ("worker", "inline"):
            page = browser.new_page(viewport={"width": 1100, "height": 700})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(base + f"?PHASE_12A1R_REALISTIC_PLANET_DEMO&world=natural7&radius=128&planner={mode}&quality=DESKTOP_INTEGRATED")
            for _ in range(600):
                if page.evaluate("!!(window.__origins && window.__origins.load)"):
                    break
                time.sleep(0.25)
            page.evaluate("s => window.__origins.load(s)", sealed)
            time.sleep(4)
            workers_before = len(page.workers)
            r = page.evaluate(MEASURE, [hb, 250, 600])
            r["mode"] = mode
            r["repeat"] = rep
            r["pageWorkers"] = [w.url.rsplit("/", 1)[-1] for w in page.workers]
            r["errors"] = errors
            assert r["command"] and r["accepted"], r
            assert not errors, errors
            p = r["planner"]
            print(
                f"{mode:6} #{rep}: accepted tick {r['accepted']['tick']} digest {r['accepted'].get('digest')} late {r['accepted'].get('late')} "
                f"after {r['ticks']} ticks / {r['wallMs']/1000:.1f} s; long tasks {r['longTasks']['n']} (total {r['longTasks']['totalMs']:.0f} ms, max {r['longTasks']['max']:.0f} ms); "
                f"rAF gap p50/p95/max {r['rafGapMs']['p50']:.0f}/{r['rafGapMs']['p95']:.0f}/{r['rafGapMs']['max']:.0f} ms; "
                f"planner {p['kind']} search {p['searchMs']} maxSlice {p.get('maxSliceMs', 0):.0f} maxHandler {p.get('maxHandlerMs', 0):.1f} transferred {p.get('transferredBytes', 0)} B; workers {r['pageWorkers']}"
            )
            runs.append(r)
            page.close()
    browser.close()

w = [r for r in runs if r["mode"] == "worker"]
i = [r for r in runs if r["mode"] == "inline"]
assert all(r["accepted"]["digest"] == runs[0]["accepted"]["digest"] for r in runs), "same route digest everywhere"
assert all(r["accepted"]["tick"] == runs[0]["accepted"]["tick"] for r in runs if not r["accepted"].get("late")), "same acceptance tick when not late"
assert all(r["planner"]["kind"] == "browser-worker" for r in w)
assert any("plan-worker" in u for r in w for u in r["pageWorkers"]), "a planner module worker ran"
summary = {
    m: {
        "longTaskTotalMs": [round(r["longTasks"]["totalMs"]) for r in rs],
        "longTaskMaxMs": [round(r["longTasks"]["max"]) for r in rs],
        "rafGapMaxMs": [round(r["rafGapMs"]["max"]) for r in rs],
        "rafGapP95Ms": [round(r["rafGapMs"]["p95"]) for r in rs],
        "acceptedTick": [r["accepted"]["tick"] for r in rs],
        "late": [r["accepted"].get("late") for r in rs],
    }
    for m, rs in (("worker", w), ("inline", i))
}
print(json.dumps(summary))
if out:
    pathlib.Path(out).write_text(json.dumps({"runs": runs, "summary": summary}, indent=1))
print("check-m2r1-browser: done (SwiftShader, one machine)")
