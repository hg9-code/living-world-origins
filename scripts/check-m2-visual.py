"""Phase 12A.1R.2-OPT.4R.4-M2 visual evidence (natural6 transport).

First write the scenario checkpoints (real engine output):
  node scripts/m2-scenarios.mjs m2-evidence/checkpoints
then run a production preview (npm run build && npm run preview) and:
  PREVIEW_URL=http://localhost:4173/ SCREENSHOT_DIR=m2-evidence QUALITY=DESKTOP_HIGH \
    python scripts/check-m2-visual.py
Each view loads one sealed checkpoint into the browser engine
(window.__origins.load: restored and validated there), so the vessel,
passengers, animals and cargo on screen are the authoritative state the
host produced; the camera is presentation only. View v13 restores the
mid-voyage checkpoint and keeps simulating it in the page.

Views (M2 brief):
  v01 raft with NPCs (R512 river)      v02 boat with an animal (R128 coast)
  v03 sailboat with NPCs and goods     v04 loading
  v05 unloading                        v06 maximum capacity
  v07 rejected overload                v08 river crossing (raft at its berth)
  v09 coastal voyage (boat arrived)    v10 ocean crossing
  v11 arrival at continent B           v12 cross-region transfer
  v13 checkpoint restore mid-voyage
Requires Python Playwright with Chromium.
"""
import json
import math
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.getenv("SCREENSHOT_DIR", "m2-evidence"))
cps = Path(os.getenv("CHECKPOINTS", str(out / "checkpoints")))
quality = os.getenv("QUALITY", "DESKTOP_HIGH")
settle = int(os.getenv("SETTLE_MS", "5000"))
converge_s = float(os.getenv("CONVERGE_S", "120"))
only = set(filter(None, os.getenv("ONLY", "").split(",")))
out.mkdir(parents=True, exist_ok=True)
index = json.loads((cps / "index.json").read_text())


def unit(v):
    n = math.sqrt(sum(c * c for c in v))
    return [c / n for c in v]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def tangent(up, to):
    d = [to[i] - up[i] for i in range(3)]
    k = sum(d[i] * up[i] for i in range(3))
    return unit([d[i] - k * up[i] for i in range(3)])


# Camera per view: (distance m, eye height m above the water or ground,
# bearing from the hull's bow in degrees, shore view flag (recorded only)).
SHOTS = {
    "v01-raft-npcs": (7, 2.6, 125, False),
    "v02-boat-animals": (6, 2.4, 140, False),
    "v03-sailboat-npcs-goods": (15, 5.0, 130, False),
    "v04-loading": (7, 2.8, 105, True),
    "v05-unloading": (15, 4.5, 60, True),
    "v06-maximum-capacity": (8, 3.0, 110, False),
    "v07-rejected-overload": (7.5, 3.0, 120, True),
    "v08-river-crossing": (8, 3.0, 140, False),
    "v09-coastal-voyage": (9, 3.2, 120, True),
    "v10-ocean-crossing": (20, 6.0, 135, False),
    "v11-arrival": (16, 5.0, 150, True),
    "v12-cross-region": (18, 6.0, 120, False),
    "v13-restore-mid-voyage": (16, 5.0, -130, False),
}

metrics = {"quality": quality, "views": {}}
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    errors = []
    page = None
    page_radius = None

    def open_world(radius):
        global page, page_radius
        if page is not None and page_radius == radius:
            return
        if page is not None:
            page.close()
        page = browser.new_page(viewport={"width": 1200, "height": 800})
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(base + "/?PHASE_12A1R_REALISTIC_PLANET_DEMO&quality=" + quality
                  + "&world=natural6&radius=" + str(radius))
        page.locator("#notice").filter(has_text="Tick 0").wait_for(timeout=300000)
        page_radius = radius

    def converged():
        start, quiet = page.evaluate("performance.now()"), None
        while True:
            now = page.evaluate("performance.now()")
            t = page.evaluate("window.__origins.terrain()")
            if t["pending"] == 0 and t.get("propsPending", 0) == 0:
                quiet = quiet or now
                if now - quiet > 1000:
                    return (quiet - start) / 1000
            else:
                quiet = None
            if now - start > converge_s * 1000:
                return None
            page.wait_for_timeout(200)

    for name, meta in index.items():
        if name == "harbours" or (only and name not in only):
            continue
        R = meta["radius"]
        open_world(R)
        sealed = json.loads((cps / (name + ".json")).read_text())
        tick = page.evaluate("s => window.__origins.load(s)", sealed)
        extra = {}
        if name == "v13-restore-mid-voyage":
            before = page.evaluate("window.__origins.vessels().views")
            tick = page.evaluate("window.__origins.advance(5)")
            after = page.evaluate("window.__origins.vessels().views")
            extra["restored"] = {"tickRestored": meta["tick"], "tickAfter": tick,
                                 "before": before[0]["up"], "after": after[0]["up"],
                                 "status": after[0]["status"], "odometerNote": "simulated in the page after restore"}
        page.wait_for_timeout(800)
        vs = page.evaluate("window.__origins.vessels()")
        assert vs["views"], name + ": no vessel in the checkpoint"
        v = vs["views"][0]
        dist, eye, bearing, shore = SHOTS[name]
        up, fwd = unit(v["up"]), v["forward"]
        side = cross(fwd, up)
        a = math.radians(bearing)
        d = [fwd[i] * math.cos(a) + side[i] * math.sin(a) for i in range(3)]
        target = up
        cam = unit([target[i] + d[i] * dist / R for i in range(3)])
        ground = page.evaluate(f"window.__origins.height({json.dumps(cam)})")
        cam_alt = max(v["alt"], ground) + eye
        target_alt = v["alt"] + (2.0 if v["type"] == "SAILBOAT" else 0.6)
        pitch = (cam_alt - target_alt) / dist
        # stand() measures the eye height from max(ground, sea level).
        page.evaluate(f"window.__origins.stand({json.dumps(cam)},{json.dumps(tangent(cam, target))},{pitch},{cam_alt - max(ground, 0)})")
        page.wait_for_timeout(1500)
        waited = converged()
        page.wait_for_timeout(settle)
        page.screenshot(path=str(out / (name + ".png")), timeout=120000)
        m = page.evaluate(
            "({...window.__origins.metrics(), terrain: window.__origins.terrain(),"
            " heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null})")
        vs = page.evaluate("window.__origins.vessels()")
        m.update({"convergedS": waited, "checkpoint": meta, "vessel": vs["views"][0], "rendered": vs["rendered"],
                  "camera": {"up": cam, "alt": cam_alt, "distance": dist, "bearing": bearing}, **extra})
        metrics["views"][name] = m
        print(name, "R", R, "tick", tick, v["type"], v["status"], "aboard", len(v["passengers"]), "animals",
              len(v["animals"]), "cargo", len(v["cargo"]), "converged", waited, flush=True)
    metrics["errors"] = errors
    browser.close()

(out / "metrics.json").write_text(json.dumps(metrics, indent=2))
assert not errors, errors
