# H1R.2 browser performance

The P2P page previously scheduled a second requestAnimationFrame chain even with `render=0`, and scanned a window of 240 frame times on each callback. The diagnostics now sample the existing renderer's FPS value at the normal diagnostic refresh. A render-free primary adds no telemetry animation loop. Simulation and worker scheduling are independent of this presentation change.

For the browser benchmark, build and start the production preview and signaling relay. Run `python scripts/bench-p2p-browser.py`. Select cases with `BENCH_CASES=headless,rendered,replica,observer` and set `PREVIEW_URL` to the production base path. The script uses the same natural11 seed and planet radius, with warm-up and a configurable measurement window. It records step and commit timing, state installs, traffic, Chromium renderer main-thread task share, JS heap and FPS. The task share and heap figures cover the inspected renderer process. They do not aggregate workers or GPU memory.

Worker timings and convergence are a separate CPU-side measurement. [H1R comparison data](performance/h1r/terrain-cpu.json)
