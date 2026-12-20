"""Phase 12A.1R.2-OPT.4R.4-M2R visual evidence (natural7, vessels-2).

First write the scenario checkpoints (real engine output, asynchronous
hull-aware planning):
  node scripts/m2r-scenarios.mjs m2r-evidence/checkpoints
then run a production preview (npm run build && npx vite preview) and:
  PREVIEW_URL=http://localhost:4173/ SCREENSHOT_DIR=m2r-evidence QUALITY=DESKTOP_HIGH \
    python scripts/check-m2r-visual.py
Each view loads one sealed checkpoint into the browser engine
(window.__origins.load: restored and validated there), so what is drawn is
the authoritative state the host produced; the camera and the reservation
rings are observer tooling only.

Views (M2R brief):
  r01 sailboat passing shoals          r02 raft in narrow water (R512 river)
  r03 safe harbour approach            r04 reserved landing point (rings)
  r05 NPC boarding (board command issued in the page, transition)
  r06 NPCs seated                      r07 animal transport
  r08 quantity-aware cargo             r09 cargo unloading (store pile, rings)
  r10 ocean voyage                     r11 cross-region transfer
  r12 mid-voyage restore (simulated on in the page)
Requires Python Playwright with Chromium.
"""
import json
import math
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.getenv("SCREENSHOT_DIR", "m2r-evidence"))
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


# Camera per view: (distance m, eye height m, bearing from the bow in degrees).
SHOTS = {
    "r01-shoal-avoidance": (26, 26.0, 160),
    "r02-narrow-water": (9, 4.0, 150),
    "r03-harbour-approach": (18, 7.0, 160),
    "r04-reserved-landing": (9, 6.0, 0),
    "r05-npc-boarding": (7, 3.2, 0),
    "r06-npc-seated": (5.5, 2.4, 120),
    "r07-animal-transport": (5, 2.2, 130),
    "r08-cargo-quantities": (5.5, 2.8, 115),
    "r09-cargo-unloading": (7, 4.5, 0),
    "r10-ocean-voyage": (20, 6.0, 135),
    "r11-cross-region": (18, 6.0, 120),
    "r12-mid-voyage-restore": (16, 5.0, -130),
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
                  + "&world=natural7&radius=" + str(radius))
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

    def aim(name, v, R, look=None):
        """Camera `dist` m from the hull at a bearing from its bow; with
        `look` (a shore point) from the far side of the hull, looking over
        it at that point."""
        dist, eye, bearing = SHOTS[name]
        up, fwd = unit(v["up"]), v["forward"]
        side = cross(fwd, up)
        a = math.radians(bearing)
        d = [fwd[i] * math.cos(a) + side[i] * math.sin(a) for i in range(3)]
        if look is not None:
            t = tangent(up, unit(look))
            # Ahead of the hull on the shore side, looking back along it:
            # the shore point and the hull side it lies by are both in view.
            sign = 1 if sum(fwd[i] * t[i] for i in range(3)) >= 0 else -1
            d = unit([t[i] * 0.6 + sign * fwd[i] * 0.8 for i in range(3)])
        cam = unit([up[i] + d[i] * dist / R for i in range(3)])
        ground = page.evaluate(f"window.__origins.height({json.dumps(cam)})")
        cam_alt = max(v["alt"], ground) + eye
        target_alt = v["alt"] + (1.6 if v["type"] == "SAILBOAT" else 0.5)
        pitch = (cam_alt - target_alt) / dist
        aim_at = unit([(look[i] + up[i]) / 2 for i in range(3)]) if look is not None else up
        page.evaluate(f"window.__origins.stand({json.dumps(cam)},{json.dumps(tangent(cam, aim_at))},{pitch},{cam_alt - max(ground, 0)})")
        return {"up": cam, "alt": cam_alt, "distance": dist, "bearing": bearing}

    for name, meta in index.items():
        if name == "harbours" or (only and name not in only):
            continue
        R = meta["radius"]
        open_world(R)
        sealed = json.loads((cps / (name + ".json")).read_text())
        tick = page.evaluate("s => window.__origins.load(s)", sealed)
        extra = {}
        marks = name in ("r04-reserved-landing", "r09-cargo-unloading")
        extra["reservations"] = page.evaluate(f"window.__origins.reservations({json.dumps(marks)})")
        vs = page.evaluate("window.__origins.vessels()")
        assert vs["views"], name + ": no vessel in the checkpoint"
        v = vs["views"][0]
        look = meta.get("look")
        if marks:
            land = [r for r in extra["reservations"] if r["kind"] == "landing"]
            look = land[0]["at"] if land else None
        camera = aim(name, v, R, look)
        page.wait_for_timeout(1500)
        waited = converged()
        page.wait_for_timeout(settle)
        if name == "r12-mid-voyage-restore":
            before = page.evaluate("window.__origins.vessels().views")
            tick = page.evaluate("window.__origins.advance(5)")
            after = page.evaluate("window.__origins.vessels().views")
            extra["restored"] = {"tickRestored": meta["tick"], "tickAfter": tick, "before": before[0]["up"],
                                 "after": after[0]["up"], "status": after[0]["status"]}
            page.wait_for_timeout(1200)
        if name == "r05-npc-boarding":
            # The founder stands at the landing; the board command goes to the
            # page's engine; the step-over transition is drawn for 0.7 s.
            page.screenshot(path=str(out / (name + "-before.png")), timeout=120000)
            # SwiftShader draws a frame every few hundred ms: slow the
            # presentation-only transition so a frame lands inside it.
            page.evaluate("window.__origins.rideMs(8000)")
            extra["board"] = page.evaluate("c => window.__origins.transport(c)", meta["board"])
            for _ in range(40):
                page.wait_for_timeout(100)
                extra["transition"] = page.evaluate("window.__origins.vessels().rendered")
                if any(r["mode"] == "board" for r in extra["transition"][0]["riders"]):
                    break
            page.wait_for_timeout(2500)
            page.screenshot(path=str(out / (name + ".png")), timeout=120000)
            page.wait_for_timeout(7000)
            extra["after"] = page.evaluate("window.__origins.vessels().rendered")
            page.evaluate("window.__origins.rideMs(700)")
            page.screenshot(path=str(out / (name + "-seated.png")), timeout=120000)
        else:
            page.screenshot(path=str(out / (name + ".png")), timeout=120000)
        m = page.evaluate(
            "({...window.__origins.metrics(), terrain: window.__origins.terrain(),"
            " heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null})")
        vs = page.evaluate("window.__origins.vessels()")
        m.update({"convergedS": waited, "checkpoint": meta, "vessel": vs["views"][0], "rendered": vs["rendered"],
                  "camera": camera, **extra})
        metrics["views"][name] = m
        print(name, "R", R, "tick", tick, v["type"], v["status"], "aboard", len(v["passengers"]), "animals",
              len(v["animals"]), "cargo", len(v["cargo"]), "rendered", json.dumps(vs["rendered"][0].get("cargoModels")),
              "reservations", len(extra["reservations"]), "converged", waited, flush=True)
    metrics["errors"] = errors
    browser.close()

(out / "metrics.json").write_text(json.dumps(metrics, indent=2))
assert not errors, errors
