"""Phase 12A-S2 visual evidence (natural8 food, water and survival).

First write the scenario checkpoints (real engine output):
  node scripts/s2-scenarios.mjs s2-evidence/checkpoints
then run a production preview (npm run build && npm run preview) and:
  PREVIEW_URL=http://localhost:4173/ SCREENSHOT_DIR=s2-evidence QUALITY=DESKTOP_HIGH \
    python scripts/check-s2-visual.py
Each view loads one sealed checkpoint into the browser engine
(window.__origins.load: restored and validated there), so actors, animals,
vessels and depleted bushes on screen are the authoritative state the host
produced; the camera is presentation only. Bare berry bushes are drawn
without their Fruit part from the public food view (window.__origins.food).
Phase 12A-S2R views (natural9 loop recovery, water after a loop, a
remembered drinking place, the natural8 comparison and the unresolved
continent C case) use the same script with their own checkpoints:
  node scripts/s2r-scenarios.mjs s2r-evidence/checkpoints
  WORLD=natural9 SCREENSHOT_DIR=s2r-evidence python scripts/check-s2-visual.py
Phase 12A-S2R.1 views (natural11 safe habitats and reserves):
  node scripts/s2r1-scenarios.mjs s2r1-evidence/checkpoints
  WORLD=natural11 SCREENSHOT_DIR=s2r1-evidence python scripts/check-s2-visual.py
(each checkpoint carries its own rules; WORLD only picks the start page).
Requires Python Playwright with Chromium.
"""
import json
import math
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.getenv("SCREENSHOT_DIR", "s2-evidence"))
cps = Path(os.getenv("CHECKPOINTS", str(out / "checkpoints")))
quality = os.getenv("QUALITY", "DESKTOP_HIGH")
world = os.getenv("WORLD", "natural8")
settle = int(os.getenv("SETTLE_MS", "4000"))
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
    t = [d[i] - k * up[i] for i in range(3)]
    if math.sqrt(sum(c * c for c in t)) < 1e-12:
        t = cross(up, [0, 1, 0] if abs(up[1]) < 0.9 else [1, 0, 0])
    return unit(t)


# (distance m, eye height m, bearing from the subject's facing in degrees)
SHOTS = {
    "v01-npc-sees-bush": (4.5, 2.2, 150),
    "v02-npc-approaches": (3.5, 1.9, 140),
    "v03-npc-harvests": (2.8, 1.7, 120),
    "v04-bush-depleted": (2.6, 1.9, 0),
    "v05-npc-eats": (2.6, 1.6, 30),
    "v06-npc-drinks-river": (3.6, 2.0, 150),
    "v07-deer-grazes": (3.4, 1.6, 60),
    "v08-ibex-feeds": (3.2, 1.5, 60),
    "v09-hare-forages": (2.0, 0.9, 60),
    "v10-bird-feeds": (1.8, 0.9, 60),
    "v11-food-regrows": (2.6, 1.9, 0),
    "v12-food-loaded": (6.5, 2.6, 110),
    "v13-npc-eats-transported": (2.6, 1.6, 30),
    "v14-continent-A-food": (2.5, 1.4, 0),
    "v15-continent-B-food": (4.0, 2.4, 0),
    "v16-continent-C-food": (4.0, 2.4, 0),
    # Phase 12A-S2R (natural9 unless named natural8)
    "r01-loop-detected": (4.0, 2.4, 150),
    "r02-recovering": (4.0, 2.4, 150),
    "r03-water-after-loop": (3.6, 2.0, 150),
    "r04-remembered-water": (3.0, 2.2, 60),
    "r05-natural8-same-tick": (4.0, 2.4, 150),
    "r06-natural8-120-later": (4.0, 2.4, 150),
    "r07-continent-C-unresolved": (3.5, 2.6, 300),
    # Phase 12A-S2R.1 (natural11: safe habitats and finite reserves)
    "h01-founders-A": (5.0, 2.6, 150),
    "h02-founders-B": (5.0, 2.6, 150),
    "h03-founders-C": (5.0, 2.6, 150),
    "h04-shared-region": (5.0, 2.6, 150),
    "h05-first-natural-drink": (3.6, 2.0, 150),
    "h06-reserve-use": (3.6, 2.2, 150),
    "h07-animal-spawn": (3.0, 1.6, 60),
}

# Views whose camera is placed with clearNear (subjects among rocks or trees).
CLEAR = {"v01-npc-sees-bush", "v02-npc-approaches", "v03-npc-harvests", "v10-bird-feeds",
         "v14-continent-A-food", "v15-continent-B-food", "v16-continent-C-food",
         "r01-loop-detected", "r02-recovering", "r03-water-after-loop",
         "r05-natural8-same-tick", "r06-natural8-120-later",
         "h01-founders-A", "h02-founders-B", "h03-founders-C", "h04-shared-region", "h05-first-natural-drink", "h06-reserve-use"}
metrics = {"quality": quality, "views": {}}
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    errors = []
    page = browser.new_page(viewport={"width": 1200, "height": 800})
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base + "/?PHASE_12A1R_REALISTIC_PLANET_DEMO&quality=" + quality + "&world=" + world + "&radius=128")
    page.locator("#notice").filter(has_text="Tick 0").wait_for(timeout=300000)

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
        if only and name not in only:
            continue
        sealed = json.loads((cps / (name + ".json")).read_text())
        planet = json.loads(sealed["data"])
        tick = page.evaluate("s => window.__origins.load(s)", sealed)
        page.wait_for_timeout(600)
        R = meta["radius"]
        subject, facing, alt = None, None, None
        focus = meta.get("focus")
        if meta.get("vessel"):
            v = page.evaluate("window.__origins.vessels()")["views"][0]
            subject, facing, alt = v["up"], v["forward"], v["alt"]
        elif focus:
            ents = [a for r in planet["regions"] for a in r["actors"]] + [x for r in planet["regions"] for x in r.get("wildlife", [])]
            e = next(x for x in ents if x["id"] == focus)
            subject, facing, alt = e["up"], e["forward"], e.get("alt")
        look = meta.get("look")
        if subject is None:
            subject = look
            facing = tangent(look, [0, 1, 0])
        up = unit(subject)
        fwd = tangent(up, look) if look and focus else unit(facing)
        dist, eye, bearing = SHOTS[name]
        side = cross(fwd, up)
        a = math.radians(bearing)
        d = [fwd[i] * math.cos(a) + side[i] * math.sin(a) for i in range(3)]
        cam = unit([up[i] + d[i] * dist / R for i in range(3)])
        target = unit([(up[i] + unit(look)[i]) / 2 for i in range(3)]) if look and focus else up
        if name in CLEAR:
            # A standable spot about `dist` from the subject with no rock,
            # trunk or log within 1.5 m (the page's clearNear), so the
            # camera never starts inside an obstacle.
            spot = page.evaluate(f"window.__origins.clearNear({json.dumps(up)},{dist})")
            if spot != up:
                cam = unit(spot)
        ground = page.evaluate(f"window.__origins.height({json.dumps(cam)})")
        tground = page.evaluate(f"window.__origins.height({json.dumps(target)})")
        base_alt = max(ground, 0)
        cam_alt = base_alt + eye
        target_alt = (alt if alt is not None and focus and not meta.get("vessel") else max(tground, 0)) + 0.6
        horizontal = max(0.5, math.acos(max(-1, min(1, sum(cam[i] * target[i] for i in range(3))))) * R)
        pitch = (cam_alt - target_alt) / horizontal
        page.evaluate(f"window.__origins.stand({json.dumps(cam)},{json.dumps(tangent(cam, target))},{pitch},{eye})")
        page.wait_for_timeout(1500)
        waited = converged()
        page.wait_for_timeout(settle)
        page.screenshot(path=str(out / (name + ".png")), timeout=120000)
        m = page.evaluate(
            "({...window.__origins.metrics(), terrain: window.__origins.terrain(), food: window.__origins.food(),"
            " heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null})")
        m.update({"convergedS": waited, "checkpoint": meta, "tick": tick,
                  "camera": {"up": cam, "alt": cam_alt, "distance": dist, "bearing": bearing}})
        metrics["views"][name] = m
        print(name, "tick", tick, "focus", focus, "bare sources", m["food"]["rendered"]["bare"], "fruit hidden", m["food"]["rendered"]["hiddenFruitInstances"],
              "depleted", len(m["food"]["depleted"]), "converged", waited, flush=True)
    metrics["errors"] = errors
    browser.close()

# A partial run (ONLY=...) updates those views in an existing metrics file.
if only and (out / "metrics.json").exists():
    old = json.loads((out / "metrics.json").read_text())
    old["views"].update(metrics["views"])
    old["errors"] = old.get("errors", []) + metrics["errors"]
    metrics = old
(out / "metrics.json").write_text(json.dumps(metrics, indent=2, default=str))
assert not errors, errors
