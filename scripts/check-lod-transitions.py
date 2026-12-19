"""Phase 12A.1R.2-OPT.3 browser LOD transition scenarios (visual evidence).

Serve a build (npm run build && npx vite preview --port 4173), then:
  PREVIEW_URL=http://localhost:4173/ RADIUS=32 OUT=lod-out \
    python scripts/check-lod-transitions.py

Runs the ten OPT.3 viewing scenarios on one page and one globe, in order:
  s01 planet from space        s06 ground exploration (walk)
  s02 orbital descent          s07 NPC-follow view (simulation running)
  s03 continental approach     s08 rapid zoom in/out (three times)
  s04 mountain approach        s09 cube-face boundary crossing (low flight)
  s05 forest approach          s10 repeated LOD refinement (zoom jitter)
Writes screenshots (filmstrip frames during motion, a settled frame after
each scenario) and timeline.json: ~5 samples a second of the terrain
stats (shown, pending, morphing, stitched, refine/merge morph counters
where the build reports them), FPS, triangles and the JS heap. Page errors
fail the run. WORLD (natural), QUALITY (DESKTOP_HIGH), EXTRA_QUERY and
CONVERGE_S as in check-terrain-visual.py. Uses SwiftShader: frame rates
are not hardware GPU figures. Presentation hooks only: the camera moves,
the simulation runs only in s07 (as in check-terrain-visual.py).
"""
import json
import math
import os
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.getenv("OUT", "lod-out"))
quality = os.getenv("QUALITY", "DESKTOP_HIGH")
world = os.getenv("WORLD", "natural")
radius = os.getenv("RADIUS", "32")
extra = os.getenv("EXTRA_QUERY", "")
converge_s = float(os.getenv("CONVERGE_S", "90"))
out.mkdir(parents=True, exist_ok=True)


def norm(v):
    n = math.sqrt(sum(c * c for c in v))
    return [c / n for c in v]


def slerp(a, b, t):
    a, b = norm(a), norm(b)
    d = max(-1.0, min(1.0, sum(x * y for x, y in zip(a, b))))
    w = math.acos(d)
    if w < 1e-9:
        return a
    s = math.sin(w)
    return norm([(math.sin((1 - t) * w) * x + math.sin(t * w) * y) / s for x, y in zip(a, b)])


timeline = []
data = {"radius": radius, "quality": quality, "world": world, "extra": extra,
        "scenarios": {}, "timeline": timeline}

with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    page = browser.new_page(viewport={"width": 1200, "height": 800})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base + "/?PHASE_12A1R_REALISTIC_PLANET_DEMO&quality=" + quality
              + "&world=" + world + "&radius=" + radius + extra)
    page.locator("#notice").filter(has_text="Tick 0").wait_for(timeout=180000)
    marks = {l["name"]: l for l in page.evaluate("window.__origins.landmarks()")}
    t0 = time.time()
    scenario = {"name": "start"}

    def sample():
        s = page.evaluate(
            "(() => { const t = window.__origins.terrain(); const m = window.__origins.metrics();"
            " return { shown: t.shown, pending: t.pending, propsPending: t.propsPending,"
            " morphing: t.morphing, stitched: t.stitched, refineMorphs: t.refineMorphs,"
            " mergeMorphs: t.mergeMorphs, built: t.built, cached: t.cached,"
            " fps: m.fps, triangles: m.triangles,"
            " heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null }; })()")
        s["t"] = round(time.time() - t0, 3)
        s["scenario"] = scenario["name"]
        timeline.append(s)
        return s

    def hold(ms):
        end = time.time() + ms / 1000
        while time.time() < end:
            sample()
            page.wait_for_timeout(150)

    def converge():
        start, quiet = time.time(), None
        while time.time() - start < converge_s:
            s = sample()
            idle = s["pending"] == 0 and (s.get("propsPending") or 0) == 0 and not s.get("morphing")
            if idle:
                quiet = quiet or time.time()
                if time.time() - quiet > 1.0:
                    return round(quiet - start, 2)
            else:
                quiet = None
            page.wait_for_timeout(200)
        return None

    def shot(name):
        page.screenshot(path=str(out / (name + ".png")))

    def begin(name):
        scenario["name"] = name
        data["scenarios"][name] = {"start": round(time.time() - t0, 3)}

    def end(name, settled=True):
        info = data["scenarios"][name]
        info["convergedS"] = converge() if settled else None
        shot(name + "-settled")
        last = timeline[-1]
        info.update({k: last.get(k) for k in ("shown", "triangles", "fps", "heapMB")})
        seg = [s for s in timeline if s["scenario"] == name]
        info["maxShown"] = max((s["shown"] for s in seg), default=None)
        info["maxPending"] = max((s["pending"] for s in seg), default=None)
        info["maxMorphing"] = max(((s.get("morphing") or 0) for s in seg), default=None)
        info["minFps"] = min((s["fps"] for s in seg), default=None)
        info["end"] = round(time.time() - t0, 3)
        print(name, json.dumps(info))

    # s01: the planet from space.
    begin("s01-planet")
    page.evaluate("window.__origins.orbit(0.42,0.26,1.0)")
    end("s01-planet")
    # s02 + s03: continuous orbital descent to the continental view.
    begin("s02-descent")
    zooms = [1.0 * (0.36 / 1.0) ** (i / 40) for i in range(41)]
    for i, z in enumerate(zooms):
        page.evaluate(f"window.__origins.orbit(0.42,0.26,{z})")
        if i % 8 == 0:
            shot(f"s02-descent-{i // 8}")
        hold(120)
    end("s02-descent", settled=False)
    begin("s03-continent")
    page.evaluate("window.__origins.orbit(0.25,0.2,0.6)")
    end("s03-continent")
    # s04 / s05: fly from orbit down to the pass, then to the forest.
    for key, name in (("pass", "s04-mountain"), ("forest", "s05-forest")):
        begin(name)
        l = marks[key]
        page.evaluate("window.__origins.orbit(0.0,0.35,0.5)")
        hold(1500)
        page.evaluate(f"window.__origins.stand({l['stand']},{l['look']},0.1)")
        for k in range(4):
            hold(300)
            shot(f"{name}-flight-{k}")
        end(name)
    # s06: walk from the forest stand most of the way to its look point.
    begin("s06-ground-walk")
    l = marks["forest"]
    start, look = l["stand"], l["look"]
    steps = 20
    span = 0.6  # 60 % of the way to the stand's look point
    for k in range(steps + 1):
        up = slerp(start, look, span * k / steps)
        page.evaluate(f"window.__origins.stand({up},{look},0.08)")
        if k % 5 == 0:
            shot(f"s06-walk-{k // 5}")
        hold(200)
    end("s06-ground-walk")
    # s07: NPC-follow view while the simulation runs.
    begin("s07-npc")
    nova = page.evaluate("window.__origins.actorUp('Nova')")
    spot = page.evaluate(f"window.__origins.clearNear({nova}, 3)")
    page.evaluate(f"window.__origins.stand({spot},{nova},0.12)")
    converge()
    page.click("#run")
    for k in range(4):
        hold(1000)
        nova = page.evaluate("window.__origins.actorUp('Nova')")
        page.evaluate(f"window.__origins.stand({spot},{nova},0.12)")
        shot(f"s07-npc-{k}")
    page.click("#run")
    data["scenarios"]["s07-npc"]["state"] = page.locator("#state").inner_text()
    end("s07-npc")
    # s08: rapid zoom in and out, three times (about 1 s each way).
    begin("s08-rapid-zoom")
    for rep in range(3):
        for z in [1.0 * (0.325 / 1.0) ** (i / 8) for i in range(9)] + [0.325 * (1.0 / 0.325) ** (i / 8) for i in range(9)]:
            page.evaluate(f"window.__origins.orbit(0.42,0.26,{z})")
            hold(60)
        shot(f"s08-rapid-{rep}")
    end("s08-rapid-zoom")
    # s09: low flight across the E/N cube-face edge (stand ~at eye height
    # looking ahead; the path crosses a = 1 on face E).
    begin("s09-face-crossing")
    a, b = norm([1.0, 0.8, 0.25]), norm([0.8, 1.0, 0.25])
    for k in range(25):
        up = slerp(a, b, k / 24)
        nxt = slerp(a, b, (k + 3) / 24)  # extrapolates past the end
        page.evaluate(f"window.__origins.stand({up},{nxt},0.35)")
        if k % 6 == 0:
            shot(f"s09-cross-{k // 6}")
        hold(250)
    end("s09-face-crossing")
    # s10: repeated refinement: zoom jitter around a split threshold.
    begin("s10-refine-jitter")
    page.evaluate("window.__origins.orbit(0.42,0.26,0.38)")
    converge()
    before = timeline[-1].get("shown")
    for k in range(20):
        page.evaluate(f"window.__origins.orbit(0.42,0.26,{0.38 * (1.04 if k % 2 else 0.96)})")
        hold(300)
    shown = [s["shown"] for s in timeline if s["scenario"] == "s10-refine-jitter"]
    data["scenarios"]["s10-refine-jitter"]["shownChanges"] = sum(1 for x, y in zip(shown, shown[1:]) if x != y)
    data["scenarios"]["s10-refine-jitter"]["shownBefore"] = before
    end("s10-refine-jitter")
    data["errors"] = errors
    data["final"] = page.evaluate("window.__origins.terrain()")
    browser.close()

(out / "timeline.json").write_text(json.dumps(data, indent=1))
assert not errors, errors
