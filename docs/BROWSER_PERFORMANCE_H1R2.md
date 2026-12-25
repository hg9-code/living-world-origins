# H1R.2 browser performance

The P2P page previously scheduled a second requestAnimationFrame chain even with `render=0`, and scanned a window of 240 frame times on each callback. The diagnostics now sample the existing renderer's FPS value at the normal diagnostic refresh. A render-free primary adds no telemetry animation loop. Simulation and worker scheduling are independent of this presentation change.

For the browser benchmark, build and start the production preview and signaling relay. Run `python scripts/bench-p2p-browser.py`. Select cases with `BENCH_CASES=headless,rendered,replica,observer` and set `PREVIEW_URL` to the production base path. The script uses the same natural11 seed and planet radius, with warm-up and a configurable measurement window. It records step and commit timing, state installs, traffic, Chromium renderer main-thread task share, JS heap and FPS. The task share and heap figures cover the inspected renderer process. They do not aggregate workers or GPU memory.

Worker timings and convergence are a separate CPU-side measurement. [H1R comparison data](performance/h1r/terrain-cpu.json)

## Controlled measurements

In a contended local cloud run with concurrent validation, the render-free primary advanced at 3.12 ticks/s. Turning on WebGL for the primary produced 1.11 ticks/s, with Chromium renderer-main-thread task share increasing from 9.0% to 56.6% and JS heap from 7.7 to 17.2 MiB. These are short windows on software rendering. They compare modes within one build and do not establish a before/after speedup. The initial benchmark reported rounded FPS, so a display of zero alone cannot distinguish a renderer taking more than two seconds per frame from inactivity. The diagnostics now retain the fractional reading.

CI also ran a render-free primary with two standby replicas and a rendering observer. The H1R.2 primary measured 44.9 ms median simulation step time and 139.3 ms median commit latency in the first passing job. The corresponding H1R recheck measured 35.5 ms and 110.6 ms. The feature change added local water perception work. The runner conditions differed and cannot isolate its cost. Step timing covers simulation and checkpoint generation together. [Browser job and diagnostics](https://github.com/hg9-code/living-world-origins/actions/runs/51694348354/job/159800258236)

## Terrain and props worker measurements

Two runs per mode used the same low-LOD R32 ground benchmark as H1R, with its CPU props stand-in. Every sample produced 1,663 instances. Other operations shared the two-core CPU quota.

| Workers | Main-thread select median (ms) | Ground convergence (s) |
| --- | ---: | ---: |
| 0 | 30.17–82.21 | 6.83–17.85 |
| 1 | 0.48–0.57 | 8.27–11.96 |
| 2 | 0.51–0.61 | 7.34–8.53 |

Worker-mode median queue waits were approximately 3.8–5.0 s, versus 2–8 ms of dispatch overhead and about 1 ms waiting to commit a result. Work accumulated faster than it drained during the cold start. With two workers the per-patch median build time rose, consistent with CPU contention in this run. The sample did not establish a reliably faster convergence mode. Terrain scheduling remains unchanged.

[Full CPU measurements and queue timing](performance/h1r2/terrain-cpu.json)

A direct idle-page comparison used the published-base preview for each revision, Chromium, and `?p2p&render=0`. Instrumenting page requests for animation callbacks gave 142 over four seconds on H1R and zero on H1R.2. This verifies removal of the duplicate work. It does not measure whole-process CPU savings.

On the final Pages-base build, a second same-machine browser sample recorded 2.38 ticks/s render-free and 1.49 ticks/s with software WebGL. The rendering sample was heavily CPU-contended and reported a fractional FPS below 1. The local replica and observer modes timed out. Connected render-under-P2P results come from the GitHub runner, separate from these single-machine measurements.

[Local mode comparison](performance/h1r2/browser-local.json) · [Pages-base rerun](performance/h1r2/browser-pages-preview.json)
