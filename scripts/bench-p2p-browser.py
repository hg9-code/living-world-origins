"""Same-host natural11 browser benchmark. Run with the production preview and relay."""
import json
import os
from pathlib import Path
import time

from p2p_harness import Harness

base = os.getenv("PREVIEW_URL", "http://localhost:4173/")
relay_query = os.getenv("RELAY_QUERY", "")
out = Path(os.getenv("OUT", "p2p-benchmark.json"))
window = float(os.getenv("BENCH_SECONDS", "12"))
cases = os.getenv("BENCH_CASES", "headless,rendered,replica,observer").split(",")
measurements = {}
for case in cases:
    if case not in ("headless", "rendered", "replica", "observer"):
        raise ValueError(case)
    harness = Harness(base)
    try:
        a = harness.peer("primary", render=case == "rendered").start(relay_query)
        invite = a.create("natural11", 128, 73)
        a.js("() => globalThis.__p2p.autoAdmit = true")
        if case in ("replica", "observer"):
            b = harness.peer(case).start(relay_query)
            b.join(invite, "voter" if case == "replica" else "observer")
            if case == "replica":
                harness.wait(lambda: b.diag()["role"] == "STANDBY_REPLICA", 45, what="standby")
            else:
                harness.wait(lambda: b.diag()["frameTick"] is not None, 45, what="observer frame")
        if case == "rendered":
            a.page.wait_for_function("() => !!globalThis.__p2pScreen?.()", timeout=120000)
        harness.wait(lambda: a.diag()["committed"]["tick"] >= 3, 45, what="primary ticks")
        # Warm-up applies to every case. Rendering uses the normal WebGL path.
        time.sleep(3)
        perf = a.page.context.new_cdp_session(a.page)
        perf.send("Performance.enable")

        def get():
            return ({item["name"]: item["value"] for item in perf.send("Performance.getMetrics")["metrics"]}, a.diag())

        m0, d0 = get()
        t0 = time.monotonic()
        time.sleep(window)
        m1, d1 = get()
        elapsed = time.monotonic() - t0
        measurements[case] = {
            "elapsedSeconds": elapsed,
            "ticksPerSecond": (d1["committed"]["tick"] - d0["committed"]["tick"]) / elapsed,
            "stepMs": d1["stepMs"],
            "commitLatencyMs": d1["commitLatencyMs"],
            "stateInstalls": d1["installs"],
            "inKiBps": (d1["bytesIn"] - d0["bytesIn"]) / elapsed / 1024,
            "outKiBps": (d1["bytesOut"] - d0["bytesOut"]) / elapsed / 1024,
            "mainThreadTaskShare": (m1["TaskDuration"] - m0["TaskDuration"]) / elapsed,
            "jsHeapBytes": m1["JSHeapUsedSize"],
            "fps": a.js("() => globalThis.__p2p.fps"),
            "rendererTiming": a.js("() => globalThis.__p2pScreen?.()?.metrics() ?? null"),
            "terrainJobLatencyMs": a.js("() => globalThis.__p2pScreen?.()?.terrain()?.lastLatencyMs ?? null"),
            "simulationWorkerPulse": d1["workerPulse"],
        }
    except Exception as exc:
        measurements[case] = {"failed": str(exc)}
    finally:
        harness.stop()
    print(case, json.dumps(measurements[case]), flush=True)
    out.write_text(json.dumps(measurements, indent=2) + "\n")
raise SystemExit(any("failed" in info for info in measurements.values()))
