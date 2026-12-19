"""Phase 12A.1R.2 visual evidence: repeatable orbit, ground and NPC views.

Run a production preview (npm run build && npm run preview), then:
  PREVIEW_URL=http://localhost:4173/ SCREENSHOT_DIR=out QUALITY=DESKTOP_HIGH \
    python scripts/check-terrain-visual.py
Writes PNG screenshots and metrics.json. Uses world seed 73 like the demo.
WORLD=legacy|compatible|natural|natural2 and RADIUS=32|128|512 select the
world model;
non-legacy geographies take their ground viewpoints from the page's
landmark finder (nearest coast, pass, river, bridge, forest, ridge).
EXTRA_QUERY is appended to the page URL (e.g. "&terrainWorkers=0" for the
OPT.2 main-thread fallback). CONVERGE=1 waits, before each screenshot, until
no terrain patch has been pending for 1 s (at most CONVERGE_S seconds) and
records how long that took; where the build reports propsPending (OPT.2R),
the shown patches' props must be complete too.
OPT4=1 adds OPT.4 views: a ground view across the E/F cube-face edge
("14-face-edge"), a steep close-up of the ground for material seams between
LOD levels ("15-seam-closeup", "15b-seam-closeup-far") and a revisit of the
NPC-scale view after the cycles ("16-revisit").
Requires Python Playwright with Chromium. The viewpoints use presentation-only
hooks on window.__origins; they never touch the simulation.
"""
import json
import math
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.getenv("SCREENSHOT_DIR", "terrain-evidence"))
quality = os.getenv("QUALITY", "DESKTOP_HIGH")
settle = int(os.getenv("SETTLE_MS", "6000"))
world = os.getenv("WORLD", "legacy")
radius = os.getenv("RADIUS", "32")
extra = os.getenv("EXTRA_QUERY", "")
wait_converged = os.getenv("CONVERGE") == "1"
converge_s = float(os.getenv("CONVERGE_S", "120"))
out.mkdir(parents=True, exist_ok=True)

# E-face cell (x, y) to unit direction, matching src/biosphere/terrain.ts.
def cell(x, y, dx=0.0, dy=0.0):
    # E basis: up=+x, north=+y, east=up x north=+z; point() uses east*x.
    v = (1.0, (y + dy) / 16.5, (x + dx) / 16.5)
    n = math.sqrt(sum(c * c for c in v))
    return [c / n for c in v]

orbits = [
    ("01-planet", 0.42, 0.26, 1.0),
    ("02-planet-face-E", 0.0, 0.05, 1.0),
    ("03-continent", 0.25, 0.2, 0.6),
    ("04-low-orbit-coast", 0.55, 0.1, 0.42),
]
grounds = [
    ("05-coastline", cell(9.6, 0.3), cell(14, 0.6), 0.18),
    ("06-mountain-pass", cell(-1.6, -2.4), cell(-6, -2), 0.0),
    ("07-river-bank", cell(1.5, 0.6), cell(4.5, 1.4), 0.28),
    ("08-river-bridge", cell(2.5, -9.5), cell(3.1, -5.5), 0.12),
    ("09-forest-rocks", cell(0.4, 2.4), cell(1.4, 6), 0.05),
    ("10-ridge-scree", cell(-6.5, 3.2), cell(-4.5, 6), -0.05),
]
metrics = {"quality": quality, "views": {}}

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
    metrics["library"] = page.evaluate("window.__origins.library")
    metrics["world"] = page.evaluate("window.__origins.world")
    if world != "legacy":
        names = {"coast": "05-coastline", "pass": "06-mountain-pass",
                 "river": "07-river-bank", "bridge": "08-river-bridge",
                 "forest": "09-forest-rocks", "ridge": "10-ridge-scree"}
        grounds = []
        for l in page.evaluate("window.__origins.landmarks()"):
            # Stand on the land cell next to the feature, facing it.
            # Positive pitch looks down towards the water.
            pitch = 0.28 if l["name"] in ("coast", "river", "bridge") else 0.1
            grounds.append((names[l["name"]], l["stand"], l["look"], pitch))
        grounds.sort()
        metrics["landmarks"] = grounds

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

    def record(name):
        waited = converged() if wait_converged else None
        page.wait_for_timeout(settle)
        page.screenshot(path=str(out / (name + ".png")))
        metrics["views"][name] = page.evaluate(
            "({...window.__origins.metrics(), terrain: window.__origins.terrain(),"
            " memory: window.__origins.memory(),"
            " heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null})"
        )
        metrics["views"][name]["convergedS"] = waited
        print(name, "converged", waited, json.dumps(metrics["views"][name])[:200])

    for name, yaw, pitch, zoom in orbits:
        page.evaluate(f"window.__origins.orbit({yaw},{pitch},{zoom})")
        record(name)
    for name, up, forward, pitch in grounds:
        page.evaluate(f"window.__origins.stand({up},{forward},{pitch})")
        record(name)
    # NPC-scale view: stand 3 m from Nova and face her.
    nova = page.evaluate("window.__origins.actorUp('Nova')")
    offset = [nova[0], nova[1] + 0.06, nova[2] + 0.06]
    if world != "legacy":
        # A clear spot about 3 m from Nova (no trunk, rock or deep water).
        offset = page.evaluate(f"window.__origins.clearNear({nova}, 3)")
    page.evaluate(f"window.__origins.stand({offset},{nova},0.12)")
    record("11-npc-scale")
    # Run the authoritative simulation briefly; the skinned clip follows the
    # NPC's action while the ground view stays put.
    page.click("#run")
    page.wait_for_timeout(4000)
    metrics["npc_state_running"] = page.locator("#state").inner_text()
    record("11b-npc-running")
    page.click("#run")
    metrics["npc_state_paused"] = page.locator("#state").inner_text()
    # Continuous descent and ascent on the same globe; repeated twice to
    # exercise streaming, eviction and reload of the same patches.
    for cycle in range(2):
        for i, zoom in enumerate([1.0, 0.7, 0.5, 0.4, 0.34, 0.325]):
            page.evaluate(f"window.__origins.orbit(0.0,0.35,{zoom})")
            if cycle == 0:
                record(f"12-descent-{i}")
            else:
                page.wait_for_timeout(1500)
        page.evaluate(f"window.__origins.stand({offset},{nova},0.12)")
        page.wait_for_timeout(3000)
        for i, zoom in enumerate([0.34, 0.5, 1.0, 2.0]):
            page.evaluate(f"window.__origins.orbit(0.0,0.35,{zoom})")
            if cycle == 0:
                record(f"13-ascent-{i}")
            else:
                page.wait_for_timeout(1500)
    metrics["after_cycles"] = page.evaluate("window.__origins.terrain()")
    if os.getenv("OPT4") == "1":
        # E/F cube-face edge: E's +z edge (east = +z) is F's face. Stand on
        # the nearest clear land spot to the edge point and look across it.
        edge = page.evaluate("window.__origins.clearNear([0.70710678,0.05,0.70710678], 2)")
        across = [0.62, 0.06, 0.78]
        page.evaluate(f"window.__origins.stand({edge},{across},0.18)")
        record("14-face-edge")
        # Material seams: a steep look at the ground near Nova, where the
        # finest patches border coarser ones (2:1) within a few metres.
        page.evaluate(f"window.__origins.stand({offset},{nova},0.9)")
        record("15-seam-closeup")
        page.evaluate(f"window.__origins.stand({offset},{nova},0.45)")
        record("15b-seam-closeup-far")
        page.evaluate(f"window.__origins.stand({offset},{nova},0.12)")
        record("16-revisit")
    metrics["errors"] = errors
    browser.close()

(out / "metrics.json").write_text(json.dumps(metrics, indent=2))
assert not errors, errors
