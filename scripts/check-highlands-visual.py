"""Phase 12A.1R.2-OPT.4R highlands visual evidence (natural4).

Run a production preview (npm run build && npm run preview), then:
  PREVIEW_URL=http://localhost:4173/ SCREENSHOT_DIR=out QUALITY=DESKTOP_HIGH \
    python scripts/check-highlands-visual.py
World seed 73, natural4 rules (continents-4, relief-3, trunks-3,
ecosystems-2, species-2, wildlife-1), RADIUS (default 128). Writes PNG
screenshots, highlands.json (viewpoints, wildlife at each capture) and
metrics.json.

Views (numbers follow the OPT.4R highlands brief, section 26):
  h01-planet               the planet with its three continents
  h02-h04 landforms-A/B/C  each continent from orbit with the landform
                           overlay (plateaus, mesas, valleys, meadows)
  h05..h12                 ground views from the highland viewpoints:
                           forested plateau, grassland plateau edge, mesa,
                           rocky highlands, alpine meadow, highland valley,
                           mountain river, waterfall, river mouth, a
                           forested scarp (trees on slopes)
  w13..w18                 wildlife after ADVANCE ticks: deer, ibex, hare,
                           a bird over forest, a soaring bird over the
                           mountains, a bird landing on / perched in a tree
  h19-npc                  the selected NPC where it actually is (the
                           report says whether that is a plateau)
  h20-open-world           ground-level landscape at continent A's spawn
Camera hooks are presentation only (window.__origins); the simulation is
advanced only through the engine. Requires Python Playwright with Chromium.
"""
import json
import math
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.getenv("SCREENSHOT_DIR", "highlands-evidence"))
quality = os.getenv("QUALITY", "DESKTOP_HIGH")
settle = int(os.getenv("SETTLE_MS", "6000"))
radius = os.getenv("RADIUS", "128")
advance = int(os.getenv("ADVANCE", "60"))
converge_s = float(os.getenv("CONVERGE_S", "120"))
# ONLY=w13-deer,h19-npc re-captures a subset (the world state, wildlife
# ticks included, evolves exactly as in a full run).
only = set(filter(None, os.getenv("ONLY", "").split(",")))
out.mkdir(parents=True, exist_ok=True)


def yaw_pitch(v):
    n = math.sqrt(sum(c * c for c in v))
    x, y, z = (c / n for c in v)
    return math.atan2(z, x), math.asin(max(-1.0, min(1.0, y)))


def unit(v):
    n = math.sqrt(sum(c * c for c in v))
    return [c / n for c in v]


def sub(a, b):
    return [a[i] - b[i] for i in range(3)]


def tangent(up, to):
    d = sub(to, up)
    k = sum(d[i] * up[i] for i in range(3))
    return unit([d[i] - k * up[i] for i in range(3)])


metrics = {"quality": quality, "radius": radius, "advance": advance, "views": {}}
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    page = browser.new_page(viewport={"width": 1200, "height": 800})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base + "/?PHASE_12A1R_REALISTIC_PLANET_DEMO&quality=" + quality
              + "&world=natural4&radius=" + radius)
    page.locator("#notice").filter(has_text="Tick 0").wait_for(timeout=240000)
    metrics["world"] = page.evaluate("window.__origins.world")
    R = float(radius)
    info = page.evaluate("window.__origins.continents()")
    views = page.evaluate("window.__origins.highlands()")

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
        if only and name not in only:
            return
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
        print(name, "converged", waited, json.dumps(extra or {})[:200], flush=True)

    def stand(up, look_up, pitch, height=1.65):
        page.evaluate(f"window.__origins.stand({json.dumps(up)},{json.dumps(tangent(up, look_up))},{pitch},{height})")

    def frame_target(target_up, target_alt, distance, eye, prefer=None, absolute=False):
        """Camera `distance` m from a target, `eye` m above its own ground
        (or, with `absolute`, at altitude `eye`, kept 1.5 m above the
        ground), pitched at the target. Of 12 bearings the one with the
        widest line of sight over terrain and canopies is used (`prefer`,
        a direction, breaks near-ties toward it)."""
        t = unit(target_up)
        ref = [0, 1, 0] if abs(t[1]) < 0.9 else [1, 0, 0]
        north = tangent(t, ref)
        east = unit([t[1] * north[2] - t[2] * north[1], t[2] * north[0] - t[0] * north[2], t[0] * north[1] - t[1] * north[0]])
        best = None
        for k in range(12):
            a = k * math.pi / 6
            b = [north[i] * math.cos(a) + east[i] * math.sin(a) for i in range(3)]
            cam = unit([t[i] + b[i] * distance / R for i in range(3)])
            ground = page.evaluate(f"window.__origins.height({json.dumps(cam)})")
            cam_alt = max(eye, max(ground, 0) + 1.5) if absolute else max(ground, 0) + eye
            margin = page.evaluate(
                f"window.__origins.sight({json.dumps(cam)},{cam_alt},{json.dumps(t)},{target_alt})")
            score = min(margin, 3.0) + (0.2 * sum(b[i] * prefer[i] for i in range(3)) if prefer else 0)
            if best is None or score > best[0]:
                best = (score, cam, ground, margin)
        _, cam, ground, margin = best
        rel = max(eye - max(ground, 0), 1.5) if absolute else eye
        dh = target_alt - (max(ground, 0) + rel)
        stand(cam, t, -dh / distance, rel)
        return {"camera": cam, "cameraGround": ground, "eye": rel, "distance": distance, "sightMargin": margin}

    # --- orbit -----------------------------------------------------------
    centres = [c["centre"] for c in info["continents"]]
    mean = [sum(c[k] for c in centres) for k in range(3)]
    yaw, pitch = yaw_pitch(mean)
    page.evaluate(f"window.__origins.orbit({yaw},{pitch},1.15)")
    record("h01-planet")
    for i, c in enumerate(centres):
        yaw, pitch = yaw_pitch(c)
        page.evaluate(f"window.__origins.orbit({yaw},{pitch},1.0)")
        o = page.evaluate("window.__origins.overlay('landforms')")
        record(f"h0{2 + i}-landforms-{'ABC'[i]}", {"overlay": o})
    page.evaluate("window.__origins.overlay(null)")

    # --- highland ground views -------------------------------------------
    def pick(continent, name, style=None):
        for v in views:
            if v["continent"].endswith(continent) and v["name"] == name and (style is None or v.get("style") == style):
                return v
        return None

    # (name, viewpoint, camera distance m, eye height m, aim above ground m).
    # Landforms are framed from a distance so the whole feature shows; the
    # camera bearing is chosen for a clear line of sight.
    plan = [
        ("h05-forested-plateau", pick("A", "plateau", "forest"), None, 1.65, 0),
        ("h06-grassland-plateau", pick("B", "plateau-edge", "grassland") or pick("A", "plateau-edge", "grassland"), 30, 2.5, 2),
        ("h07-mesa", pick("B", "mesa") or pick("C", "mesa"), 34, 2.5, 1.5),
        ("h08-rocky-highlands", pick("C", "plateau-edge", "rocky") or pick("C", "rocky"), 34, 3, 2),
        # Meadows are small: stand in the meadow (a distant camera lands on
        # the surrounding scarps).
        ("h09-alpine-meadow", pick("C", "meadow") or pick("A", "meadow"), None, 1.65, 0),
        ("h10-highland-valley", pick("C", "valley") or pick("A", "valley"), 26, 2, 0.5),
        ("h11-mountain-river", pick("C", "mountain-river") or pick("A", "mountain-river"), 12, 1.65, 0),
        ("h11b-waterfall", pick("C", "waterfall") or pick("A", "waterfall"), 12, 1.65, 0),
        ("h11c-river-mouth", pick("A", "mouth") or pick("B", "mouth"), 18, 2, 0),
        ("h12-trees-on-slopes", pick("A", "plateau-edge"), 22, 1.65, 2),
    ]
    for name, v, d, eye, aim in plan:
        if not v:
            metrics["views"][name] = {"missing": True}
            print(name, "MISSING", flush=True)
            continue
        extra = {"view": {k: v[k] for k in ("continent", "name", "style", "standable", "stand", "look") if k in v}}
        if d is None:
            stand(v["standUp"], v["lookUp"], 0.04, eye)
        else:
            look = v["lookUp"]
            h = page.evaluate(f"window.__origins.height({json.dumps(look)})")
            extra["frame"] = frame_target(look, max(h, 0) + aim, d, eye)
        record(name, extra)

    # --- wildlife ----------------------------------------------------------
    tick = page.evaluate(f"window.__origins.advance({advance})")
    metrics["tick"] = tick
    wild = page.evaluate("window.__origins.wildlife()")
    (out / "wildlife.json").write_text(json.dumps(wild, indent=1))

    def choose(species, states=None, prefer=None):
        c = [x for x in wild if x["species"] in species and (states is None or x["state"] in states)]
        if prefer:
            c.sort(key=prefer)
        return c[0] if c else None

    # Deer: the population.ts grazer actors drawn with deer-01. Actors do
    # not collide with each other (ecology rule), so pick the deer farthest
    # from every other actor, advancing a few ticks while all are crowded.
    actors = ["Nova", "Fern-E", "Fern-F", "Deer-E", "Deer-F"]

    def apart(did):
        up = page.evaluate(f"window.__origins.actorUp({json.dumps(did)})")
        if not up:
            return None, -1
        gap = min((math.acos(max(-1, min(1, sum(a * b for a, b in zip(unit(up), unit(o)))))) * R
                   for o in (page.evaluate(f"window.__origins.actorUp({json.dumps(a)})") for a in actors if a != did) if o),
                  default=1e9)
        return up, gap

    deer_ticks = 0
    while True:
        best = max(((d,) + apart(d) for d in ("Deer-E", "Deer-F")), key=lambda r: r[2])
        if best[2] >= 3 or deer_ticks >= 30:
            break
        page.evaluate("window.__origins.advance(3)")
        deer_ticks += 3
    did, up, gap = best
    if up:
        alt = page.evaluate(f"window.__origins.height({json.dumps(up)})")
        e = frame_target(up, max(alt, 0) + 0.7, 7, 2.4)
        record("w13-deer", {"deer": did, "frame": e, "alt": alt, "nearestActorM": gap, "extraTicks": deer_ticks})
    wild = page.evaluate("window.__origins.wildlife()")
    # Birds in flight are framed from a camera at their own altitude
    # (absolute: eye = bird altitude + offset), so they read against the
    # forest or mountains below rather than as a speck in the sky.
    # Hares prefer inland ground (altitude above 3 m, off the beach).
    for name, sp, states, d, eye, lift, absolute, prefer in [
        ("w14-ibex", ["ibex"], None, 6, 1.2, 0.5, False, None),
        ("w15-hare", ["hare"], None, 3.2, 0.6, 0.15, False, lambda x: 0 if x["alt"] > 3 else 1),
        ("w16-bird-over-forest", ["finch"], ["flap", "glide", "soar", "takeoff"], 5, 2.5, 0, True, None),
        ("w17-bird-soaring-mountains", ["chough", "gull"], ["soar", "glide", "flap"], 7, 3, 0, True,
         lambda x: 0 if x["state"] == "soar" else 1),
        # A perched finch sits inside its tree's crown: frame the whole tree
        # from beside the crown.
        ("w18-bird-on-tree", ["finch"], ["perch", "land"], 3, 0.4, 0, True, None),
    ]:
        x = choose(sp, states, prefer=prefer)
        # Birds spend most ticks flying: advance a few ticks at a time (at
        # most 60 more) until one is in the requested state. The extra
        # ticks are recorded with the view.
        extra = 0
        while not x and extra < 60:
            page.evaluate("window.__origins.advance(3)")
            extra += 3
            wild = page.evaluate("window.__origins.wildlife()")
            x = choose(sp, states)
        if not x:
            metrics["views"][name] = {"missing": True}
            print(name, "MISSING", flush=True)
            continue
        e = frame_target(x["up"], x["alt"] + lift, d, x["alt"] + eye if absolute else eye, absolute=absolute)
        record(name, {"entity": x, "frame": e, "extraTicks": extra})

    # --- NPC and open world -----------------------------------------------
    up = page.evaluate("window.__origins.actorUp('Nova')")
    if up:
        alt = page.evaluate(f"window.__origins.height({json.dumps(up)})")
        e = frame_target(up, alt + 0.9, 5, 1.7)
        record("h19-npc", {"npc": "Nova", "up": up, "frame": e})
    spawn = info["spawn"][0]
    a_views = [v for v in info["views"] if v["continent"].endswith("A") and v["name"] == "landscape"]
    if a_views:
        v = a_views[0]
        page.evaluate(f"window.__origins.stand({v['stand']},{v['look']},0.02)")
        record("h20-open-world", {"view": v, "spawn": spawn})
    metrics["errors"] = errors
    browser.close()

(out / "highlands.json").write_text(json.dumps({"views": views, "continents": info}, indent=1))
(out / "metrics.json").write_text(json.dumps(metrics, indent=2))
assert not errors, errors
