"""Phase 12A.1R.2-OPT.4R visual evidence: three continents (natural3).

Run a production preview (npm run build && npm run preview), then:
  PREVIEW_URL=http://localhost:4173/ SCREENSHOT_DIR=out QUALITY=DESKTOP_HIGH \
    python scripts/check-continents-visual.py
World seed 73, natural3 rules, RADIUS (default 128). Writes PNG screenshots,
continents.json (the page's continent statistics, spawn regions and
viewpoints) and metrics.json.

Views:
  c01-planet            full planet from the direction between the continents
  c02-c04 orbit-A/B/C   each continent from orbit (no overlay)
  c05-c07 boundary-A/B/C  the same with the continent overlay (boundaries,
                        mountains, rivers, rapids, waterfalls)
  c08-species, c09-spawn  species-richness and spawn-suitability overlays
  g-<continent>-<feature> ground views per continent: landscape (spawn
                        region, facing the nearest mountains), mountains
                        (from three cells away), river, waterfall (a rapids
                        or waterfall reach), coastal-plain (looking along
                        the coast), forest, grassland (where the continent
                        has them)
Overlays are presentation only (window.__origins hooks); they never touch
the simulation. Requires Python Playwright with Chromium.
"""
import json
import math
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.getenv("SCREENSHOT_DIR", "continents-evidence"))
quality = os.getenv("QUALITY", "DESKTOP_HIGH")
settle = int(os.getenv("SETTLE_MS", "6000"))
radius = os.getenv("RADIUS", "128")
converge_s = float(os.getenv("CONVERGE_S", "120"))
out.mkdir(parents=True, exist_ok=True)


def yaw_pitch(v):
    # render.ts orbit: camera at (cos yaw cos pitch, sin pitch, sin yaw cos pitch).
    n = math.sqrt(sum(c * c for c in v))
    x, y, z = (c / n for c in v)
    return math.atan2(z, x), math.asin(max(-1.0, min(1.0, y)))


metrics = {"quality": quality, "radius": radius, "views": {}}
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    page = browser.new_page(viewport={"width": 1200, "height": 800})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base + "/?PHASE_12A1R_REALISTIC_PLANET_DEMO&quality=" + quality
              + "&world=natural3&radius=" + radius)
    page.locator("#notice").filter(has_text="Tick 0").wait_for(timeout=180000)
    metrics["world"] = page.evaluate("window.__origins.world")
    info = page.evaluate("window.__origins.continents()")
    (out / "continents.json").write_text(json.dumps(info, indent=2))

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

    def record(name, extra=None):
        waited = converged()
        page.wait_for_timeout(settle)
        page.screenshot(path=str(out / (name + ".png")), timeout=120000)
        m = page.evaluate(
            "({...window.__origins.metrics(), terrain: window.__origins.terrain(),"
            " heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null})"
        )
        m["convergedS"] = waited
        if extra:
            m.update(extra)
        metrics["views"][name] = m
        print(name, "converged", waited, json.dumps(m)[:160], flush=True)

    centres = [c["centre"] for c in info["continents"]]
    # GROUND_ONLY=1 recaptures only the ground views (orbit and overlay
    # views kept from an earlier run of the same build).
    ground_only = os.getenv("GROUND_ONLY") == "1"
    if ground_only:
        previous = out / "metrics.json"
        if previous.exists():
            metrics["views"].update({k: v for k, v in json.loads(previous.read_text())["views"].items() if k.startswith("c")})
    if not ground_only:
        mean = [sum(c[k] for c in centres) for k in range(3)]
        yaw, pitch = yaw_pitch(mean)
        page.evaluate(f"window.__origins.orbit({yaw},{pitch},1.15)")
        record("c01-planet")
        letters = ["A", "B", "C"]
        for i, c in enumerate(centres):
            yaw, pitch = yaw_pitch(c)
            page.evaluate(f"window.__origins.orbit({yaw},{pitch},1.0)")
            record(f"c0{2 + i}-orbit-{letters[i]}")
        for i, c in enumerate(centres):
            yaw, pitch = yaw_pitch(c)
            page.evaluate(f"window.__origins.orbit({yaw},{pitch},1.0)")
            o = page.evaluate("window.__origins.overlay('continents')")
            record(f"c0{5 + i}-boundary-{letters[i]}", {"overlay": o})
        yaw, pitch = yaw_pitch(mean)
        page.evaluate(f"window.__origins.orbit({yaw},{pitch},1.15)")
        o = page.evaluate("window.__origins.overlay('species')")
        record("c08-species", {"overlay": o})
        o = page.evaluate("window.__origins.overlay('spawn')")
        record("c09-spawn", {"overlay": o})
        page.evaluate("window.__origins.overlay(null)")

    # Positive pitch looks down. Mountains are seen from three cells away.
    pitches = {"landscape": 0.02, "mountains": -0.12, "river": 0.28, "waterfall": 0.25,
               "coastal-plain": 0.1, "forest": 0.06, "grassland": 0.08}
    for v in info["views"]:
        name = f"g-{v['continent'][-1]}-{v['name']}"
        page.evaluate(f"window.__origins.stand({v['stand']},{v['look']},{pitches[v['name']]})")
        # standable=False means no authoritatively standable point was found
        # in the cell (the view is then taken from the cell centre; reported).
        record(name, {"view": v})
    metrics["errors"] = errors
    browser.close()

(out / "metrics.json").write_text(json.dumps(metrics, indent=2))
assert not errors, errors
