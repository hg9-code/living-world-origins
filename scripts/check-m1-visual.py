"""Phase 12A.1R.2-OPT.4R.4-M1 visual evidence (natural5).

Run a production preview (npm run build && npm run preview), then:
  PREVIEW_URL=http://localhost:4173/ SCREENSHOT_DIR=out QUALITY=DESKTOP_HIGH \
    python scripts/check-m1-visual.py
World seed 73, natural5 rules (continents-5, relief-3, trunks-4,
ecosystems-2, species-2, wildlife-1, founders-1), RADIUS (default 128).
Writes PNG screenshots, m1.json (founder sites, habitats and entities of
every view) and metrics.json.

Views (numbers follow the M1 brief, Part E):
  m01..m03  the founder population of CONTINENT_A / B / C at its site
  m04       a founder on the plateau (CONTINENT_B founders-1 site)
  m05       a CONTINENT_B grassland plateau (continents-5)
  m06       alpine flowers and shrubs (trunks-4) on a meadow
  m07       deer (grazer actors, deer-01)       m08  ibex on a slope
  m09       hare on grassland                   m10  birds over mountains
  m11       a bird landing on / perched in a tree
  m12       an NPC and wildlife sharing a habitat
Every view records the authoritative habitat (biome, landform) at the
subject, so the report states where each animal actually is. Camera hooks
are presentation only (window.__origins); the simulation advances only
through the engine. Requires Python Playwright with Chromium.
"""
import json
import math
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.getenv("SCREENSHOT_DIR", "m1-evidence"))
quality = os.getenv("QUALITY", "DESKTOP_HIGH")
settle = int(os.getenv("SETTLE_MS", "6000"))
radius = os.getenv("RADIUS", "128")
advance = int(os.getenv("ADVANCE", "60"))
converge_s = float(os.getenv("CONVERGE_S", "120"))
only = set(filter(None, os.getenv("ONLY", "").split(",")))
out.mkdir(parents=True, exist_ok=True)


def unit(v):
    n = math.sqrt(sum(c * c for c in v))
    return [c / n for c in v]


def sub(a, b):
    return [a[i] - b[i] for i in range(3)]


def tangent(up, to):
    d = sub(to, up)
    k = sum(d[i] * up[i] for i in range(3))
    return unit([d[i] - k * up[i] for i in range(3)])


def metres(a, b, R):
    return math.acos(max(-1, min(1, sum(x * y for x, y in zip(unit(a), unit(b)))))) * R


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
              + "&world=natural5&radius=" + radius)
    page.locator("#notice").filter(has_text="Tick 0").wait_for(timeout=300000)
    metrics["world"] = page.evaluate("window.__origins.world")
    R = float(radius)
    founders = page.evaluate("window.__origins.founders()")
    views = page.evaluate("window.__origins.highlands()")
    assert founders and len(founders) == 3, founders
    # Actors are created by the first rendered frames after Tick 0.
    for _ in range(150):
        if page.evaluate("window.__origins.actorUp('Kin-A1')"):
            break
        page.wait_for_timeout(200)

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

    def habitat(up):
        return page.evaluate(f"window.__origins.habitat({json.dumps(up)})")

    def record(name, extra=None):
        if only and name not in only:
            return
        # Let the LOD selection see the new camera before waiting for it.
        page.wait_for_timeout(1500)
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
        print(name, "converged", waited, json.dumps(extra or {})[:240], flush=True)

    def stand(up, look_up, pitch, height=1.65):
        page.evaluate(f"window.__origins.stand({json.dumps(up)},{json.dumps(tangent(up, look_up))},{pitch},{height})")

    def frame_target(target_up, target_alt, distance, eye, absolute=False):
        """Camera `distance` m (a number or a list tried in order until the
        line of sight clears by 0.5 m) from a target, `eye` m above its own
        ground (or at altitude `eye` with `absolute`), pitched at the
        target; of 12 bearings the one with the widest line of sight."""
        t = unit(target_up)
        ref = [0, 1, 0] if abs(t[1]) < 0.9 else [1, 0, 0]
        north = tangent(t, ref)
        east = unit([t[1] * north[2] - t[2] * north[1], t[2] * north[0] - t[0] * north[2], t[0] * north[1] - t[1] * north[0]])
        overall = None
        dists = distance if isinstance(distance, list) else [distance]
        # Trunks near the sight line (presentation framing only): a trunk
        # within 0.7 m of the camera-target segment counts as a blocked view.
        trees = page.evaluate(f"window.__origins.props({json.dumps(t)}, {max(dists) + 2}, ['tree'])")

        def trunk_clear(cam):
            def flat(v):
                # Local tangent-plane metres around the target.
                d = sub(unit(v), t)
                return [d[i] * R for i in range(3)]
            a, b = flat(cam), [0.0, 0.0, 0.0]
            ab = sub(b, a)
            L2 = sum(x * x for x in ab) or 1e-9
            clear = 9.0
            for tr in trees:
                p = flat(tr["up"])
                k = max(0.0, min(1.0, sum((p[i] - a[i]) * ab[i] for i in range(3)) / L2))
                q = [a[i] + ab[i] * k for i in range(3)]
                if k > 0.97:
                    continue  # the target's own tree (perched birds)
                clear = min(clear, math.sqrt(sum((p[i] - q[i]) ** 2 for i in range(3))) - 0.7)
            return clear

        for dist in dists:
            best = None
            for k in range(12):
                a = k * math.pi / 6
                b = [north[i] * math.cos(a) + east[i] * math.sin(a) for i in range(3)]
                cam = unit([t[i] + b[i] * dist / R for i in range(3)])
                ground = page.evaluate(f"window.__origins.height({json.dumps(cam)})")
                cam_alt = max(eye, max(ground, 0) + 1.5) if absolute else max(ground, 0) + eye
                margin = page.evaluate(
                    f"window.__origins.sight({json.dumps(cam)},{cam_alt},{json.dumps(t)},{target_alt})")
                if not absolute:
                    margin = min(margin, trunk_clear(cam))
                if best is None or min(margin, 3.0) > best[0]:
                    best = (min(margin, 3.0), cam, ground, margin, dist)
            if overall is None or best[0] > overall[0]:
                overall = best
            if best[0] >= 0.5:
                overall = best
                break
        _, cam, ground, margin, distance = overall
        rel = max(eye - max(ground, 0), 1.5) if absolute else eye
        dh = target_alt - (max(ground, 0) + rel)
        stand(cam, t, -dh / distance, rel)
        return {"camera": cam, "cameraGround": ground, "eye": rel, "distance": distance, "sightMargin": margin}

    def actor(aid):
        return page.evaluate(f"window.__origins.actorUp({json.dumps(aid)})")

    # --- founder populations on A, B, C ------------------------------------
    for i, site in enumerate(founders):
        ups = [u for u in (actor(f) for f in site["founders"]) if u]
        centre = unit([sum(u[k] for u in ups) for k in range(3)]) if ups else site["up"]
        alt = page.evaluate(f"window.__origins.height({json.dumps(centre)})")
        e = frame_target(centre, max(alt, 0) + 0.9, [6, 8, 11, 15, 4.5, 3.5], 2.2)
        if e["sightMargin"] < 0 and ups:
            # Dense forest: frame the nearest founder alone, closer and lower.
            alt = page.evaluate(f"window.__origins.height({json.dumps(ups[0])})")
            e = frame_target(ups[0], max(alt, 0) + 1.0, [3, 4, 5, 2.5], 1.7)
            centre = ups[0]
        record(f"m0{1 + i}-population-{'ABC'[i]}", {"site": site, "frame": e, "habitat": habitat(centre),
                                                     "founders": site["founders"]})
    b = next(s for s in founders if s["continent"] == "CONTINENT_B")
    up = actor(b["founders"][0])
    alt = page.evaluate(f"window.__origins.height({json.dumps(up)})")
    e = frame_target(up, max(alt, 0) + 0.9, [4, 6, 8], 1.6)
    record("m04-npc-on-plateau", {"npc": b["founders"][0], "habitat": habitat(up), "frame": e, "site": b})

    # --- continent B plateau and alpine vegetation ------------------------
    def pick(continent, name, style=None):
        for v in views or []:
            if v["continent"].endswith(continent) and v["name"] == name and (style is None or v.get("style") == style):
                return v
        return None

    v = pick("B", "plateau-edge", "grassland") or pick("B", "plateau", "grassland")
    if v:
        look = v["lookUp"]
        h = page.evaluate(f"window.__origins.height({json.dumps(look)})")
        e = frame_target(look, max(h, 0) + 0.2, [22, 30], 3.5)
        record("m05-b-grassland-plateau", {"view": {k: v[k] for k in ("continent", "name", "style") if k in v},
                                           "habitat": habitat(look), "frame": e})
    else:
        metrics["views"]["m05-b-grassland-plateau"] = {"missing": True}
    # Alpine plants (trunks-4): the densest cluster near the meadow, plateau
    # and founder viewpoints, framed close and from above.
    centres = [x["standUp"] for x in (pick("C", "meadow"), pick("A", "meadow"), v) if x] + [b["up"]]
    best = None
    for c in centres:
        plants = page.evaluate(f"window.__origins.props({json.dumps(c)}, 40, ['alpine'])")
        for p in plants[:400]:
            n = sum(1 for q in plants if metres(p["up"], q["up"], R) < 1.6)
            near = {q["asset"] for q in plants if metres(p["up"], q["up"], R) < 1.6}
            score = (sum(1 for a in near if a.startswith("flower")), len(near), n)
            if best is None or score > best[0]:
                best = (score, p, c)
    if best:
        (_, kinds, n), p, c = best
        e = frame_target(p["up"], p["height"] + 0.1, [1.6, 2.2, 3.0], 0.9)
        record("m06-alpine-flowers-shrubs", {"plant": p, "clusterKinds": kinds, "clusterPlants": n,
                                             "habitat": habitat(p["up"]), "frame": e})
    else:
        metrics["views"]["m06-alpine-flowers-shrubs"] = {"missing": True}

    # --- wildlife -----------------------------------------------------------
    tick = page.evaluate(f"window.__origins.advance({advance})")
    # Rendered actors ease to the new authoritative tick; frame them after.
    page.wait_for_timeout(3000)
    metrics["tick"] = tick
    wild = page.evaluate("window.__origins.wildlife()")
    (out / "wildlife.json").write_text(json.dumps(wild, indent=1))
    framed = []
    for did in ("Deer-E", "Deer-F"):
        up = actor(did)
        if up:
            alt = page.evaluate(f"window.__origins.height({json.dumps(up)})")
            framed.append((frame_target(up, max(alt, 0) + 0.7, [6, 8, 11, 15], 2.4), did, up, alt))
    if framed:
        _, did, up, alt = max(framed, key=lambda f: f[0]["sightMargin"])
        e = frame_target(up, max(alt, 0) + 0.7, [6, 8, 11, 15], 2.4)
        record("m07-deer", {"deer": did, "habitat": habitat(up), "frame": e})

    def choose(species, states=None, prefer=None):
        c = [x for x in wild if x["species"] in species and (states is None or x["state"] in states)]
        if prefer:
            c.sort(key=prefer)
        return c[0] if c else None

    land = {}

    def landform(x):
        k = json.dumps(x["up"])
        if k not in land:
            land[k] = habitat(x["up"]) or {}
        return land[k]

    for name, sp, states, d, eye, lift, absolute, prefer in [
        # Ibex: prefer one on hills, ranges or scree (a slope).
        ("m08-ibex-on-slope", ["ibex"], None, 6, 1.2, 0.5, False,
         lambda x: 0 if landform(x).get("landform") in ("hills", "range", "mesa") or landform(x).get("kind") in ("scree", "ridge", "pass") else 1),
        # Hare: prefer grassland biomes.
        ("m09-hare-on-grassland", ["hare"], None, 3.2, 0.6, 0.15, False,
         lambda x: 0 if "grassland" in (landform(x).get("biome") or "") else 1),
        ("m10-birds-over-mountains", ["chough", "gull", "finch"], ["soar", "glide", "flap"], [6, 8, 10], 1.7, 0, False,
         lambda x: (0 if landform(x).get("landform") in ("range", "hills", "mesa", "plateau", "meadow") else 1,
                    x["alt"] - max(page.evaluate(f"window.__origins.height({json.dumps(x['up'])})"), 0))),
        ("m11-bird-landing-on-tree", ["finch"], ["land", "perch"], [2, 3, 5, 8], 0.4, 0, True,
         lambda x: 0 if x["state"] == "land" else 1),
    ]:
        x = choose(sp, states, prefer=prefer)
        extra = 0
        while not x and extra < 180:
            page.evaluate("window.__origins.advance(3)")
            extra += 3
            wild = page.evaluate("window.__origins.wildlife()")
            x = choose(sp, states)
        if not x:
            metrics["views"][name] = {"missing": True}
            print(name, "MISSING", flush=True)
            continue
        # Perched birds sit inside foliage: of up to 6 candidates, frame the
        # one with the clearest line of sight.
        cands = [x] + ([y for y in wild if y["species"] in sp and (states is None or y["state"] in states)
                        and y["id"] != x["id"]][:5] if name.startswith("m11") else [])
        if len(cands) > 1:
            x = max(cands, key=lambda y: frame_target(y["up"], y["alt"] + lift, d, y["alt"] + eye,
                                                       absolute=absolute)["sightMargin"])
        e = frame_target(x["up"], x["alt"] + lift, d, x["alt"] + eye if absolute else eye, absolute=absolute)
        record(name, {"entity": x, "habitat": habitat(x["up"]), "frame": e, "extraTicks": extra})

    # --- an NPC and wildlife sharing a habitat -------------------------------
    wild = page.evaluate("window.__origins.wildlife()")
    ground = [x for x in wild if x["species"] in ("ibex", "hare")]
    pairs = []
    for site in founders:
        for f in site["founders"]:
            u = actor(f)
            if not u:
                continue
            for x in ground:
                pairs.append((metres(u, x["up"], R), f, u, x))
    pairs.sort(key=lambda p: p[0])

    def behind(pair):
        gap, fid, u, x = pair
        away = tangent(x["up"], u)
        cam = unit([x["up"][k] - away[k] * 3.5 / R for k in range(3)])
        cg = page.evaluate(f"window.__origins.height({json.dumps(cam)})")
        ng = page.evaluate(f"window.__origins.height({json.dumps(u)})")
        return page.evaluate(f"window.__origins.sight({json.dumps(cam)},{max(cg, 0) + 1.6},{json.dumps(u)},{max(ng, 0) + 0.9})")

    # Of the six closest pairs, the one whose NPC is visible past the animal.
    pairs = sorted(pairs[:6], key=lambda p: -behind(p))
    if pairs:
        gap, fid, u, x = pairs[0]
        # Camera 3.5 m beyond the animal on the NPC-animal line, looking at
        # the NPC: the animal in the foreground, the NPC behind it.
        away = tangent(x["up"], u)
        cam = unit([x["up"][k] - away[k] * 3.5 / R for k in range(3)])
        cg = page.evaluate(f"window.__origins.height({json.dumps(cam)})")
        ng = page.evaluate(f"window.__origins.height({json.dumps(u)})")
        dh = (max(ng, 0) + 0.9) - (max(cg, 0) + 1.6)
        dx = (max(page.evaluate(f"window.__origins.height({json.dumps(x['up'])})"), 0) + 0.2) - (max(cg, 0) + 1.6)
        # Halfway between the pitch to the NPC and the pitch to the animal.
        stand(cam, u, -(dh / (gap + 3.5) + dx / 3.5) / 2, 1.6)
        e = {"camera": cam, "cameraGround": cg, "eye": 1.6, "distance": gap + 3.5,
             "sightMargin": page.evaluate(f"window.__origins.sight({json.dumps(cam)},{max(cg, 0) + 1.6},{json.dumps(u)},{max(ng, 0) + 0.9})")}
        record("m12-npc-and-wildlife", {"npc": fid, "entity": x, "gapM": gap, "npcHabitat": habitat(u),
                                         "entityHabitat": habitat(x["up"]), "frame": e})
    metrics["errors"] = errors
    browser.close()

(out / "m1.json").write_text(json.dumps({"founders": founders, "views": views}, indent=1))
(out / "metrics.json").write_text(json.dumps(metrics, indent=2))
assert not errors, errors
