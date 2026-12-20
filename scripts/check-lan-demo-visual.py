"""M2R.1 LAN 3D demo: browser multi-client checks and visual evidence.

Run against a live `npm run demo:lan` (LAN_URL = the printed base URL, e.g.
http://192.168.x.y:4180/). Three Chromium viewers on THIS machine (desktop
DESKTOP_MEDIUM, phone-sized touch emulation MOBILE_LOW, desktop
DESKTOP_HIGH) observe the same world:
  - same world id / seed / version, same NPC, wildlife and vessel identities,
    identical vessel state for the same revision, ticks within one frame;
  - independent cameras: dragging / zooming one viewer moves only its own
    camera; the world keeps advancing identically;
  - different render quality per viewer (draw calls, triangles, workers);
  - network loss and reconnection (offline → online) resumes the same world;
  - read-only: no command path from the page;
  - plain LAN HTTP is not a secure context: the observer still runs; the
    Web-Crypto pages stop with the HTTPS explanation.
Then captures PHASE_12A_LAN_3D_DEMO views (screens + telemetry) into OUT.
Software WebGL (SwiftShader): FPS numbers are not GPU numbers, and all
viewers run on one machine (not a physical LAN test).
    LAN_URL=http://… OUT=dir python scripts/check-lan-demo-visual.py
"""
import json
import math
import os
import time

from playwright.sync_api import sync_playwright

base = os.environ["LAN_URL"].rstrip("/") + "/"
out = os.environ.get("OUT", "lan-evidence")
os.makedirs(out, exist_ok=True)
report = {"base": base, "checks": [], "views": {}}


def ok(name, detail=""):
    print("PASS", name, detail)
    report["checks"].append({"name": name, "detail": detail})


def wait(page, expr, timeout=180):
    # evaluate() is not subject to the page CSP (wait_for_function would be).
    for _ in range(int(timeout * 4)):
        if page.evaluate(expr):
            return
        time.sleep(0.25)
    raise AssertionError("timeout: " + expr)


def open_viewer(browser, query, **ctx):
    c = browser.new_context(**ctx)
    p = c.new_page()
    p.errors = []
    p.on("pageerror", lambda e: p.errors.append(str(e) + " @ " + (e.stack or "")[:600]))
    p.on("console", lambda m: m.type == "error" and p.errors.append(m.text[:160]))
    p.goto(base + "?" + query)
    wait(p, "!!(window.__lan && window.__lan.telemetry().assets !== 'loading' && window.__lan.state() === 'connected')")
    return c, p


def unit(v):
    n = math.sqrt(sum(c * c for c in v))
    return [c / n for c in v]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def tangent(up, to):
    d = [to[i] - up[i] for i in range(3)]
    k = sum(d[i] * up[i] for i in range(3))
    return unit([d[i] - k * up[i] for i in range(3)])


def aim(page, body, dist, eye, bearing, target_lift, R):
    """Ground camera `dist` m from a body (authoritative up/forward/alt) at a
    bearing from its heading, `eye` m above the higher of water and ground,
    looking at the body (as in scripts/check-m2r-visual.py)."""
    up, fwd = unit(body["up"]), body["forward"]
    side = cross(fwd, up)
    a = math.radians(bearing)
    d = [fwd[i] * math.cos(a) + side[i] * math.sin(a) for i in range(3)]
    cam = unit([up[i] + d[i] * dist / R for i in range(3)])
    ground = page.evaluate(f"window.__lan.height({json.dumps(cam)})")
    alt = body.get("alt", 0) or 0
    cam_alt = max(alt, ground, 0) + eye
    pitch = (cam_alt - (alt + target_lift)) / dist
    page.evaluate(f"window.__lan.stand({json.dumps(cam)},{json.dumps(tangent(cam, up))},{pitch},{cam_alt - max(ground, 0)})")


def world(p):
    return p.evaluate(
        """() => { const f = window.__lan.frame(); const all = f.regions;
        return { session: f.session, seed: f.seed, version: f.version, radius: f.radius, world: f.world, revision: f.revision, tick: all[0].tick,
          npcs: all.flatMap(r => r.actors.map(a => a.id)).sort(),
          wild: all.flatMap(r => (r.wildlife || []).map(a => a.id)).sort(),
          vessels: all.flatMap(r => r.vessels || []),
          owners: all.map(r => [r.id, r.owner, r.epoch]) }; }"""
    )


with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    phone = dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ca, a = open_viewer(browser, "demo=vehicles&quality=DESKTOP_MEDIUM", viewport={"width": 1280, "height": 800})
    cb, b = open_viewer(browser, "demo=planet&quality=MOBILE_LOW", **phone)
    cc, c = open_viewer(browser, "demo=multiplayer&quality=DESKTOP_HIGH", viewport={"width": 1280, "height": 800})
    viewers = {"A desktop MEDIUM": a, "B phone MOBILE_LOW": b, "C desktop HIGH": c}
    time.sleep(6)

    # Evidence views (viewer A desktop MEDIUM, viewer C desktop HIGH).
    def ids(kind):
        return a.evaluate(
            """(k) => { const f = window.__lan.frame();
            if (k === 'vessels') return f.regions.flatMap(r => (r.vessels||[]).map(v => [v.id, v.type, v.animals.length, v.cargo.length]));
            return f.regions.flatMap(r => (r.wildlife||[]).map(x => [x.id, x.species])); }""",
            kind,
        )

    vessels = {t: i for i, t, *_ in ids("vessels")}
    wild = ids("wildlife")
    bird = next((i for i, s in wild if s in ("gull", "finch", "chough")), None)
    ibex = next((i for i, s in wild if s == "ibex"), None)

    R = world(c)["radius"]

    def body(kind, ident):
        return c.evaluate(
            """([k, id]) => { const f = window.__lan.frame();
            const all = f.regions.flatMap(r => k === 'vessel' ? (r.vessels || []) : k === 'wild' ? (r.wildlife || []) : r.actors);
            return all.find(x => x.id === id) || null; }""",
            [kind, ident],
        )

    def record(name, page, how):
        t = page.evaluate("window.__lan.telemetry()")
        report["views"][name] = {"camera": how, "fps": round(t["fps"], 1), "frameMs": round(t["frameMs"], 1), "draws": t["draws"], "triangles": t["triangles"], "patches": t["patches"], "tick": t["tick"], "quality": "DESKTOP_HIGH" if page is c else "DESKTOP_MEDIUM"}
        print("view", name, report["views"][name])

    def shot(name, mode, target=None, wait_s=8):
        if target:
            c.evaluate("(t) => window.__lan.target(t)", target)
        c.evaluate("(m) => window.__lan.view(m)", mode)
        time.sleep(wait_s)
        c.screenshot(path=os.path.join(out, name + ".png"))
        record(name, c, mode + (" " + target if target else ""))

    def close(name, kind, ident, dist, eye, bearing, lift, wait_s=10):
        b_ = body(kind, ident)
        if not b_:
            print("skip", name, "no", ident)
            return
        aim(c, b_, dist, eye, bearing, lift, R)
        time.sleep(wait_s)
        # Moving bodies (vessels underway, animals): aim again at the
        # current authoritative pose once the terrain around has loaded.
        b_ = body(kind, ident) or b_
        aim(c, b_, dist, eye, bearing, lift, R)
        time.sleep(1.5)
        c.screenshot(path=os.path.join(out, name + ".png"))
        record(name, c, f"stand {dist} m from {ident}, eye {eye} m, bearing {bearing}°")
        if kind == "vessel":  # what the authoritative frame carried at the shot
            report["views"][name]["aboard"] = {k: b_.get(k) for k in ("type", "status", "passengers", "animals", "cargo")}

    # Vessels first, before the checks: animal passengers age and may die
    # aboard (logged "died-aboard"), so a long-running world can lose them.
    if "RAFT" in vessels:
        close("v12-animal-passenger-raft", "vessel", vessels["RAFT"], 7, 4.5, 150, 0.2)
        close("v08-raft-river", "vessel", vessels["RAFT"], 12, 5.0, 150, 0.5)
    if "SAILBOAT" in vessels:
        close("v13-cargo-sailboat", "vessel", vessels["SAILBOAT"], 7, 4.5, 100, 0.3)
        close("v11-npc-passengers", "vessel", vessels["SAILBOAT"], 5.5, 2.8, 115, 1.0)
        close("v10-sailboat-sea", "vessel", vessels["SAILBOAT"], 20, 6.0, 135, 1.6)
    if "BOAT" in vessels:
        close("v09-boat-coast", "vessel", vessels["BOAT"], 12, 5.0, 140, 0.5)
    if os.environ.get("ONLY") == "vessels":  # evidence re-shoot of a fresh world
        with open(os.path.join(out, "lan-vessels.json"), "w") as f:
            json.dump(report, f, indent=1)
        raise SystemExit(0)

    # 1. One world: identities and state for the same revision.
    for _ in range(40):
        ws = [world(p) for p in viewers.values()]
        if len({w["revision"] for w in ws}) == 1:
            break
        time.sleep(0.05)
    revs = [w["revision"] for w in ws]
    w0 = ws[0]
    for w in ws[1:]:
        for k in ("session", "seed", "version", "radius", "world", "npcs", "wild"):
            assert w[k] == w0[k], k
        assert abs(w["tick"] - w0["tick"]) <= 1, (w["tick"], w0["tick"])
        if w["revision"] == w0["revision"]:
            assert w["vessels"] == w0["vessels"], "vessel state at the same revision"
            assert w["owners"] == w0["owners"]
    report["world"] = {k: w0[k] for k in ("session", "seed", "version", "radius", "tick")}
    ok(
        "three viewers, one world",
        f"session {w0['session'][:8]} seed {w0['seed']} R{w0['radius']} v{w0['version']}; {len(w0['npcs'])} NPCs, {len(w0['wild'])} wild, "
        f"{len(w0['vessels'])} vessels; revisions {revs}; identical vessels/owners where revisions match",
    )
    time.sleep(6)  # a few more pings: the offset comes from the fastest
    lags = {n: p.evaluate("window.__lan.telemetry().lagMs") for n, p in viewers.items()}
    report["lagMs"] = lags
    ok("sync delay (server stamp → viewer accepted frame)", json.dumps({k: round(v or 0) for k, v in lags.items()}))

    # 2. Independent cameras.
    pa0, pb0 = a.evaluate("window.__lan.position()"), b.evaluate("window.__lan.position()")
    assert pa0 != pb0
    a.mouse.move(500, 400)
    a.mouse.down()
    a.mouse.move(700, 450, steps=12)
    a.mouse.up()
    a.mouse.wheel(0, -600)
    time.sleep(2)
    pa1, pb1 = a.evaluate("window.__lan.position()"), b.evaluate("window.__lan.position()")
    moved_a = sum((x - y) ** 2 for x, y in zip(pa0, pa1)) ** 0.5
    moved_b = sum((x - y) ** 2 for x, y in zip(pb0, pb1)) ** 0.5
    wa, wb = world(a), world(b)
    assert moved_a > 1e-4 and moved_b < 1e-3, (moved_a, moved_b)
    assert wa["session"] == wb["session"] and wa["tick"] > w0["tick"]
    ok("independent cameras", f"viewer A camera moved {moved_a:.4f} (drag + zoom), viewer B {moved_b:.6f}; world still one session, tick {w0['tick']} → {wa['tick']}")

    # 3. Quality per viewer.
    tel = {n: p.evaluate("window.__lan.telemetry()") for n, p in viewers.items()}
    report["telemetry"] = tel
    assert tel["B phone MOBILE_LOW"]["terrainWorkers"] <= tel["A desktop MEDIUM"]["terrainWorkers"]
    ok(
        "per-viewer render quality",
        "; ".join(f"{n}: {t['fps']:.1f} fps, p50 {t['frameMs']:.0f} ms, {t['draws']} draws, {t['triangles']:,} tris, {t['patches']} patches, {t['terrainWorkers']} terrain workers" for n, t in tel.items()),
    )

    errors = {n: p.errors for n, p in viewers.items()}
    assert not any(errors.values()), errors
    ok("no page errors", "3 viewers, before the deliberate failures below")

    # 4. Network loss and reconnection (viewer B): offline, the stream drops,
    #    reconnect attempts fail; back online the viewer resumes the world.
    cb.set_offline(True)
    b.evaluate("window.__lan.drop()")
    time.sleep(1)
    t_before = world(b)["tick"]
    time.sleep(5)
    state_off = b.evaluate("window.__lan.state()")
    tick_off = world(b)["tick"]
    assert state_off == "reconnecting" and tick_off == t_before, (state_off, tick_off, t_before)
    cb.set_offline(False)
    t0 = time.time()
    wait(b, "window.__lan.state() === 'connected' && window.__lan.frame().regions[0].tick > %d" % (t_before + 10), 60)
    back = time.time() - t0
    wbk = world(b)
    assert wbk["session"] == w0["session"]
    ok("reconnect after network loss", f"offline 5 s → state '{state_off}', frozen at tick {tick_off}; online again → same world in {back:.1f} s at tick {wbk['tick']}; rejected stale frames {b.evaluate('window.__lan.rejected()')}")

    # 5. Read-only observer.
    codes = a.evaluate(
        """async () => Promise.all([
          fetch('/api/state', {method:'POST', body:'{}'}).then(r => r.status),
          fetch('/control', {method:'POST', body:'{"cmd":"stop"}'}).then(r => r.status),
          fetch('/api/command', {method:'POST', body:'{}'}).then(r => r.status)])"""
    )
    assert all(x in (404, 405) for x in codes), codes
    ok("read-only observer", f"POST /api/state, /control, /api/command → {codes}; the page has no command controls")

    # 6. Secure context on LAN HTTP.
    secure = a.evaluate("isSecureContext")
    lan_http = base.startswith("http://") and "127.0.0.1" not in base and "localhost" not in base
    if lan_http:
        assert secure is False
        cx = browser.new_context()
        px = cx.new_page()
        px.goto(base + "?ecosystem")
        px.locator("#error").filter(has_text="HTTPS").wait_for(timeout=30000)
        ok("insecure LAN HTTP", "observer runs without a secure context (no Web Crypto, no SharedArrayBuffer); ?ecosystem stops with the HTTPS explanation before any worker")
        cx.close()
    else:
        ok("secure context", f"isSecureContext={secure} (loopback); LAN HTTP fallback not exercised")

    # 7. Evidence views (continued).
    shot("v01-planet-space", "planet")
    for k, who in (("A", "Kin-A1"), ("B", "Kin-B1"), ("C", "Kin-C1")):
        shot(f"v02-continent-{k}-{who}", "region", who)
    wild = ids("wildlife")
    ibex = next((i for i, s_ in wild if s_ == "ibex"), None)
    finch = next((i for i, s_ in wild if s_ == "finch"), None)
    gull = next((i for i, s_ in wild if s_ == "gull"), None)
    if ibex:
        close("v03-mountains-ibex", "wild", ibex, 14, 5.0, 150, 0.6)
    for who in ("Fern-E", "Fern-F", "Nova", "Kin-B1"):
        b_ = body("actor", who)
        spot = b_ and c.evaluate("([u]) => window.__lan.findBiome(u, 'forest', 400)", [b_["up"]])
        if spot:
            ground = c.evaluate(f"window.__lan.height({json.dumps(spot)})")
            z = [0, 0, 1] if abs(spot[2]) < 0.9 else [1, 0, 0]
            heading = tangent(spot, [spot[i] + z[i] for i in range(3)])
            c.evaluate(f"window.__lan.stand({json.dumps(spot)},{json.dumps(heading)},-0.05,1.7)")
            time.sleep(14)
            c.screenshot(path=os.path.join(out, "v05-forest-ground.png"))
            record("v05-forest-ground", c, f"stand in the nearest forest cell to {who}, eye 1.7 m (ground {ground:.1f} m)")
            break
    if gull:
        close("v06-flying-gull", "wild", gull, 9, 2.0, 140, 0.3, wait_s=3)
    a.goto(base + "?demo=workers&quality=DESKTOP_MEDIUM")
    wait(a, "!!(window.__lan && window.__lan.state() === 'connected')")
    time.sleep(8)
    a.screenshot(path=os.path.join(out, "v14-worker-monitor.png"), full_page=True)
    time.sleep(2)
    c.goto(base + "?demo=multiplayer&quality=DESKTOP_HIGH")
    wait(c, "!!(window.__lan && window.__lan.state() === 'connected')")
    time.sleep(8)
    c.screenshot(path=os.path.join(out, "v15-multiplayer-panel.png"), full_page=True)
    b.screenshot(path=os.path.join(out, "v15-phone-viewer.png"))
    report["metrics"] = a.evaluate("fetch('/api/metrics').then(r => r.json())")
    for ctx in (ca, cb, cc):
        ctx.close()
    browser.close()

with open(os.path.join(out, "lan-browser.json"), "w") as f:
    json.dump(report, f, indent=1)
print("check-lan-demo-visual: all checks passed (single machine, SwiftShader)")
