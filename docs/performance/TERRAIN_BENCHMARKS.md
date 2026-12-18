# Terrain benchmarks (Phase 12A.1R.2-OPT.1)

All values were measured on 2026-12-18 on the machine below. Raw data is in [`data/`](data/). Values marked **NOT MEASURED** were not obtained.

## Environment

| Item | Value |
|---|---|
| CPU | Intel Core i7-8650U @ 1.90 GHz, 4 cores / 8 threads (laptop; frequency scaling active) |
| RAM | 15 GiB |
| GPU | **No hardware GPU used.** Browser WebGL = `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)`. Physical GPU model: UNKNOWN / not used. |
| Browser | Playwright Chromium 161.0.8219.4, headless, `--enable-unsafe-swiftshader --use-angle=swiftshader` |
| Node.js | v24.24.0 |
| OS | Debian GNU/Linux 13 (trixie), Linux 6.12.122 |
| World seed | 73, the demo seed (fixed) |
| Headless camera direction | `[0.12, 0.31, 0.94]` normalised, the same for every pair |
| Browser viewpoints | orbital `orbit(0, 0.35, 1.0)`, regional `orbit(0, 0.35, 0.4)`, ground: 3 m from the NPC Nova via `clearNear`, revisit after `orbit(2.4, 0.2, 1.0)` |

### LOD tiers

`render.ts` has **only two terrain tiers**: `lowProfile` (LOW_MOBILE and MID_MOBILE) and everything else (DESKTOP_INTEGRATED and DESKTOP_HIGH). The benchmark adds a synthetic *medium* tier so that the effect of resolution can be separated from the effect of depth.

| Tier | Resolution | Max depth | Budget ms/frame | Cache | Sparse props | Used by |
|---|---|---|---|---|---|---|
| low | 16 | 3 | 5 | 24 | yes | LOW_MOBILE, MID_MOBILE |
| medium (synthetic) | 24 | 3 | 8 | 64 | no | benchmark only |
| high | 24 | 4 | 8 | 64 | no | DESKTOP_INTEGRATED, DESKTOP_HIGH |

## Coverage

| Benchmark | Worlds | Radii | LOD | Views | Runs |
|---|---|---|---|---|---|
| Headless CPU (`bench-terrain.mjs`) | legacy, natural | 32, 128, 512 | low, medium, high | orbital, regional, ground; warm; 6 load/unload cycles; revisit | 5 cold processes each (90 runs) |
| Browser (`profile-terrain-browser.py`) | legacy, natural | 32 (both), 128, 512 (natural) | LOW_MOBILE, DESKTOP_HIGH | orbital, regional, ground, ground revisit | 3 fresh contexts each (18 runs) |
| Browser CPU profile (`CPU_PROFILE=1`, dev server) | natural | 32 | DESKTOP_HIGH | ground | 1 |

Legacy at R = 128 and 512 is not run in the browser. Headless runs show that radius does not change per-patch cost, and the legacy fixture is not intended for large radii.

## Headless CPU results (Node 24, no WebGL)

Each scenario has n = 5 cold processes. "Build" is one patch: geometry plus water, without props. Medians are taken over runs; the max is the largest value seen in any run. A p95 is shown only where one view had n ≥ 20 patch builds.

### Per-patch build and initialisation

| World | R | LOD | Cold init ms, median [min–max] | Patch build ms, median | Patch build ms, p95 (max over runs) | Patch build ms, max | µs per relief sample | Patches built (all runs) |
|---|---|---|---|---|---|---|---|---|
| legacy | 32 | low | 192 [189–196] | 1.99 | 4.3 | 5.6 | 5.0 | 385 |
| legacy | 32 | medium | 207 [205–227] | 3.91 | 5.7 | 6.3 | 4.4 | 385 |
| legacy | 32 | high | 211 [203–222] | 3.53 | 6.6 | 8.7 | 4.3 | 535 |
| legacy | 128 | low | 188 [184–195] | 1.98 | 4.2 | 4.2 | 5.0 | 425 |
| legacy | 128 | medium | 204 [203–222] | 3.73 | 6.5 | 10.9 | 4.4 | 425 |
| legacy | 128 | high | 213 [209–220] | 3.52 | 6.5 | 11.6 | 4.3 | 595 |
| legacy | 512 | low | 198 [195–201] | 1.97 | 3.7 | 5.6 | 4.8 | 425 |
| legacy | 512 | medium | 211 [203–220] | 3.71 | 6.4 | 11.3 | 4.4 | 425 |
| legacy | 512 | high | 210 [203–222] | 3.54 | 6.6 | 8.0 | 4.2 | 595 |
| natural | 32 | low | 261 [259–292] | 2.61 | 4.5 | 7.6 | 7.3 | 385 |
| natural | 32 | medium | 295 [287–309] | 5.19 | 8.3 | 11.6 | 7.1 | 385 |
| natural | 32 | high | 291 [288–297] | 5.04 | 7.3 | 10.7 | 6.8 | 535 |
| natural | 128 | low | 261 [257–276] | 2.58 | 4.0 | 7.4 | 7.3 | 405 |
| natural | 128 | medium | 304 [291–310] | 4.98 | 9.1 | 17.3 | 6.8 | 405 |
| natural | 128 | high | 292 [287–317] | 4.89 | 7.3 | 11.0 | 6.7 | 575 |
| natural | 512 | low | 270 [261–289] | 2.55 | 6.8 | 7.6 | 7.2 | 425 |
| natural | 512 | medium | 303 [289–307] | 5.12 | 7.7 | 14.8 | 6.9 | 425 |
| natural | 512 | high | 287 [281–312] | 4.95 | 7.2 | 13.8 | 6.8 | 595 |

### View convergence and main-thread blocking per `select()` call

Wall time is the time to converge a view (no pending patches) when `select()` is called back-to-back with no rendering. Frame time is the duration of one `select()` call, which is the main-thread block per rendered frame.

The 6 root patches are built when the tiles are created (inside cold init), so the orbital view converges in about 1 ms. Ground runs right after regional and reuses its patches.

| World | R | LOD | Orbital ms | Regional ms / calls | Ground ms / calls | `select()` ms, median | `select()` ms, max | Shown patches (ground) | Terrain triangles (ground) |
|---|---|---|---|---|---|---|---|---|---|
| legacy | 32 | low | 0.8 | 144 / 24 | 26 / 4 | 6.0 | 9.1 | 75 | 81,126 |
| legacy | 32 | medium | 0.8 | 260 / 25 | 48 / 5 | 11.0 | 13.1 | 75 | 174,426 |
| legacy | 32 | high | 0.8 | 326 / 30 | 89 / 9 | 10.4 | 13.4 | 102 | 237,408 |
| legacy | 128 | low | 0.8 | 146 / 24 | 40 / 7 | 5.9 | 8.5 | 81 | 87,384 |
| legacy | 128 | medium | 0.8 | 266 / 25 | 77 / 8 | 11.0 | 14.2 | 81 | 187,894 |
| legacy | 128 | high | 1.2 | 323 / 30 | 135 / 13 | 10.6 | 14.1 | 111 | 258,364 |
| legacy | 512 | low | 1.0 | 147 / 24 | 40 / 7 | 5.9 | 8.6 | 81 | 87,384 |
| legacy | 512 | medium | 1.1 | 269 / 25 | 76 / 7 | 11.0 | 13.6 | 81 | 187,894 |
| legacy | 512 | high | 0.8 | 322 / 30 | 134 / 13 | 10.7 | 13.4 | 111 | 258,364 |
| natural | 32 | low | 0.8 | 195 / 32 | 31 / 5 | 5.7 | 10.6 | 75 | 68,758 |
| natural | 32 | medium | 0.8 | 369 / 33 | 61 / 6 | 10.5 | 19.0 | 75 | 145,748 |
| natural | 32 | high | 0.7 | 448 / 42 | 118 / 12 | 10.3 | 17.4 | 102 | 189,320 |
| natural | 128 | low | 0.8 | 188 / 32 | 40 / 6 | 5.7 | 9.5 | 78 | 70,958 |
| natural | 128 | medium | 1.0 | 369 / 33 | 79 / 8 | 10.1 | 18.8 | 78 | 150,376 |
| natural | 128 | high | 0.8 | 448 / 42 | 157 / 16 | 10.0 | 17.4 | 108 | 198,112 |
| natural | 512 | low | 0.8 | 205 / 33 | 50 / 8 | 6.4 | 11.2 | 81 | 74,066 |
| natural | 512 | medium | 1.1 | 370 / 33 | 100 / 10 | 10.4 | 19.5 | 81 | 157,000 |
| natural | 512 | high | 0.8 | 446 / 42 | 178 / 18 | 10.1 | 17.5 | 111 | 204,736 |

### Warm cache and revisit

- **Warm** is a second `terrainTiles` instance in the same process. It reuses the relief, geography and flora module caches and rebuilds every patch.
- Warm ground convergence starts from empty patches and goes straight to the ground view (every depth), so it is larger than the ground column above, which followed regional.
- **Revisit** is a return to the ground view after 6 load/unload cycles, counting the patches that had to be rebuilt.

| World | R | LOD | Cold init ms | Warm init ms | Warm ground convergence ms | Revisit rebuilds |
|---|---|---|---|---|---|---|
| legacy | 32 | low | 192 | 18 | 139 | 61 |
| legacy | 32 | medium | 207 | 30 | 283 | 42 |
| legacy | 32 | high | 211 | 32 | 372 | 85 |
| legacy | 128 | low | 188 | 15 | 150 | 67 |
| legacy | 128 | medium | 204 | 31 | 306 | 49 |
| legacy | 128 | high | 213 | 31 | 397 | 99 |
| legacy | 512 | low | 198 | 17 | 151 | 67 |
| legacy | 512 | medium | 211 | 31 | 307 | 49 |
| legacy | 512 | high | 210 | 31 | 396 | 99 |
| natural | 32 | low | 261 | 21 | 198 | 63 |
| natural | 32 | medium | 295 | 41 | 402 | 36 |
| natural | 32 | high | 291 | 49 | 530 | 76 |
| natural | 128 | low | 261 | 20 | 202 | 64 |
| natural | 128 | medium | 304 | 41 | 408 | 42 |
| natural | 128 | high | 292 | 44 | 554 | 97 |
| natural | 512 | low | 270 | 21 | 214 | 67 |
| natural | 512 | medium | 303 | 41 | 423 | 45 |
| natural | 512 | high | 287 | 45 | 562 | 100 |

### Build-stage share (pooled over runs, regional and ground views)

| World | R | LOD | sample | material | water | normals | other (index, skirt, geometry, attributes) |
|---|---|---|---|---|---|---|---|
| legacy | 32 | low | 68 % | 12 % | 11 % | 3 % | 6 % |
| legacy | 32 | medium | 71 % | 12 % | 10 % | 3 % | 4 % |
| legacy | 32 | high | 72 % | 11 % | 10 % | 3 % | 4 % |
| legacy | 128 | low | 69 % | 12 % | 11 % | 3 % | 6 % |
| legacy | 128 | medium | 71 % | 12 % | 10 % | 3 % | 4 % |
| legacy | 128 | high | 72 % | 11 % | 10 % | 3 % | 4 % |
| legacy | 512 | low | 69 % | 12 % | 11 % | 3 % | 6 % |
| legacy | 512 | medium | 71 % | 12 % | 10 % | 3 % | 4 % |
| legacy | 512 | high | 72 % | 11 % | 10 % | 3 % | 4 % |
| natural | 32 | low | 79 % | 8 % | 7 % | 2 % | 4 % |
| natural | 32 | medium | 81 % | 8 % | 6 % | 2 % | 3 % |
| natural | 32 | high | 82 % | 7 % | 6 % | 2 % | 3 % |
| natural | 128 | low | 79 % | 8 % | 7 % | 2 % | 4 % |
| natural | 128 | medium | 81 % | 8 % | 6 % | 2 % | 3 % |
| natural | 128 | high | 82 % | 7 % | 5 % | 2 % | 3 % |
| natural | 512 | low | 79 % | 8 % | 7 % | 3 % | 4 % |
| natural | 512 | medium | 81 % | 8 % | 6 % | 2 % | 3 % |
| natural | 512 | high | 83 % | 7 % | 6 % | 2 % | 3 % |

### Memory (Node, after `gc()` ×2)

| World | R | LOD | Bytes uploaded per patch | Bytes retained per patch | Live terrain MB after each of 6 cycles | Peak terrain MB | Heap MB after cycles (min–max) | Live bytes after dispose |
|---|---|---|---|---|---|---|---|---|
| legacy | 32 | low | 41,004 | 44,076 | 1.35 (all runs) | 7.3 | 20.6–21.0 | 0 |
| legacy | 32 | medium | 85,644 | 90,252 | 6.46, 6.47 (all runs) | 14.9 | 20.9–21.4 | 0 |
| legacy | 32 | high | 86,316 | 90,924 | 6.48 (all runs) | 20.2 | 21.2–21.6 | 0 |
| legacy | 128 | low | 41,448 | 44,520 | 1.35 (all runs) | 7.9 | 20.6–21.1 | 0 |
| legacy | 128 | medium | 86,988 | 91,596 | 6.46 (all runs) | 16.2 | 21.1–21.4 | 0 |
| legacy | 128 | high | 87,384 | 91,992 | 6.48 (all runs) | 22.1 | 21.1–21.7 | 0 |
| legacy | 512 | low | 41,448 | 44,520 | 1.35 (all runs) | 7.9 | 20.6–21.1 | 0 |
| legacy | 512 | medium | 86,988 | 91,596 | 6.46 (all runs) | 16.2 | 21.2–21.4 | 0 |
| legacy | 512 | high | 87,384 | 91,992 | 6.48 (all runs) | 22.1 | 21.1–21.7 | 0 |
| natural | 32 | low | 41,340 | 44,412 | 1.31 (all runs) | 7.0 | 21.6–21.9 | 0 |
| natural | 32 | medium | 86,472 | 91,080 | 6.22 (all runs) | 14.3 | 22.0–22.3 | 0 |
| natural | 32 | high | 84,888 | 89,496 | 6.13 (all runs) | 18.6 | 20.6–22.5 | 0 |
| natural | 128 | low | 40,680 | 43,752 | 1.29 (all runs) | 7.3 | 21.5–21.9 | 0 |
| natural | 128 | medium | 85,116 | 89,724 | 6.24 (all runs) | 15.0 | 22.0–22.3 | 0 |
| natural | 128 | high | 83,364 | 87,972 | 6.08 (all runs) | 19.6 | 20.6–22.5 | 0 |
| natural | 512 | low | 41,136 | 44,208 | 1.29 (all runs) | 7.6 | 21.5–21.9 | 0 |
| natural | 512 | medium | 86,172 | 90,780 | 6.24 (all runs) | 15.6 | 22.0–22.3 | 0 |
| natural | 512 | high | 84,408 | 89,016 | 6.08 (all runs) | 20.2 | 20.6–22.5 | 0 |


## Browser results (Chromium, SwiftShader)

Each scenario has n = 3 fresh browser contexts, which means cold HTTP, module, relief, flora and patch caches. Views run in order: orbital → regional → ground → (leave) → ground revisit. A view has converged when no patch has been pending for 1.5 s; every view converged within the 150 s limit. There were 0 page errors in 18 runs.

**These are software-rendering numbers.** They do not represent a physical GPU.

### Startup

| World | R | Quality | Ready (Tick 0) s | GLB library load ms (46 files, 4.4 MB) | First render with new shader programs ms (max) |
|---|---|---|---|---|---|
| legacy | 32 | LOW_MOBILE | 0.5 | 214 [206–216] | 165 |
| natural | 32 | LOW_MOBILE | 0.6 | 214 [206–222] | 38 |
| legacy | 32 | DESKTOP_HIGH | 0.6 | 211 [210–225] | 196 |
| natural | 32 | DESKTOP_HIGH | 0.6 | 227 [220–236] | 38 |
| natural | 128 | DESKTOP_HIGH | 0.6 | 238 [223–249] | 40 |
| natural | 512 | DESKTOP_HIGH | 0.6 | 221 [218–229] | 39 |

### Convergence, frame interval and patch latency per view

The table shows medians over 3 runs. Builds are the patches built during the view. The frame interval is the time between rendered frames, unclamped. Main-thread busy is the CPU time of `select()` plus `render()`. Latencies are per patch and are pooled medians over runs; their max is over all runs.

| World | R | Quality | View | Converge s | Builds | Frames | Frame interval ms, median / p95 | Main-thread busy s | Patch build ms, median | Request→build ms, median / max | Build→insert ms, median | Request→first frame ms, median / max |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| legacy | 32 | LOW_MOBILE | orbital | 1.8 | 0 | 19 | 17 / 633 | 0.0 | — | — / — | — | — / — |
| legacy | 32 | LOW_MOBILE | regional | 15.5 | 71 | 95 | 150 / 233 | 1.3 | 4.0 | 1,829 / 14,099 | 1,936 | 5,999 / 14,102 |
| legacy | 32 | LOW_MOBILE | ground | 5.3 | 14 | 30 | 167 / 200 | 0.3 | 4.2 | 1,189 / 3,441 | 177 | 1,340 / 3,445 |
| legacy | 32 | LOW_MOBILE | groundRevisit | 5.0 | 59 | 48 | 100 / 167 | 0.4 | 3.9 | 1,091 / 3,059 | 523 | 1,547 / 3,063 |
| natural | 32 | LOW_MOBILE | orbital | 1.7 | 0 | 18 | 67 / — | 0.0 | — | — / — | — | — / — |
| natural | 32 | LOW_MOBILE | regional | 16.3 | 71 | 119 | 150 / 200 | 1.4 | 5.8 | 2,547 / 14,313 | 3,291 | 9,445 / 14,318 |
| natural | 32 | LOW_MOBILE | ground | 5.1 | 14 | 43 | 100 / 183 | 0.3 | 7.0 | 1,409 / 3,157 | 191 | 2,170 / 3,158 |
| natural | 32 | LOW_MOBILE | groundRevisit | 5.2 | 56 | 69 | 83 / 133 | 0.5 | 5.3 | 1,060 / 3,308 | 573 | 1,725 / 3,310 |
| legacy | 32 | DESKTOP_HIGH | orbital | 1.8 | 0 | 6 | 17 / — | 0.0 | — | — / — | — | — / — |
| legacy | 32 | DESKTOP_HIGH | regional | 56.4 | 92 | 84 | 417 / 2,416 | 2.4 | 8.3 | 9,829 / 51,629 | 12,348 | 18,978 / 51,639 |
| legacy | 32 | DESKTOP_HIGH | ground | 22.4 | 31 | 36 | 467 / 1,267 | 0.6 | 9.8 | 10,633 / 20,826 | 1,324 | 11,445 / 63,610 |
| legacy | 32 | DESKTOP_HIGH | groundRevisit | 15.5 | 53 | 44 | 400 / 866 | 0.6 | 8.3 | 4,275 / 13,062 | 2,383 | 8,575 / 90,581 |
| natural | 32 | DESKTOP_HIGH | orbital | 2.0 | 0 | 5 | 17 / — | 0.0 | — | — / — | — | — / — |
| natural | 32 | DESKTOP_HIGH | regional | 55.6 | 91 | 105 | 383 / 1,800 | 2.4 | 11.0 | 12,551 / 52,698 | 14,573 | 24,221 / 52,703 |
| natural | 32 | DESKTOP_HIGH | ground | 20.7 | 31 | 41 | 350 / 1,367 | 0.7 | 12.1 | 9,404 / 18,577 | 1,008 | 11,560 / 59,942 |
| natural | 32 | DESKTOP_HIGH | groundRevisit | 12.4 | 49 | 53 | 150 / 533 | 0.7 | 10.2 | 3,309 / 9,256 | 1,844 | 6,226 / 9,262 |
| natural | 128 | DESKTOP_HIGH | orbital | 1.7 | 0 | 7 | 17 / — | 0.0 | — | — / — | — | — / — |
| natural | 128 | DESKTOP_HIGH | regional | 43.5 | 92 | 105 | 367 / 767 | 2.4 | 11.1 | 12,915 / 40,501 | 13,246 | 23,431 / 40,507 |
| natural | 128 | DESKTOP_HIGH | ground | 26.3 | 56 | 59 | 417 / 850 | 1.0 | 10.6 | 10,188 / 24,787 | 1,703 | 10,455 / 44,727 |
| natural | 128 | DESKTOP_HIGH | groundRevisit | 19.3 | 71 | 70 | 233 / 483 | 0.9 | 10.2 | 5,402 / 24,340 | 5,236 | 12,395 / 24,346 |
| natural | 512 | DESKTOP_HIGH | orbital | 1.6 | 0 | 7 | 17 / — | 0.0 | — | — / — | — | — / — |
| natural | 512 | DESKTOP_HIGH | regional | 42.8 | 92 | 105 | 367 / 933 | 2.4 | 11.1 | 12,766 / 39,833 | 13,540 | 22,947 / 39,839 |
| natural | 512 | DESKTOP_HIGH | ground | 24.1 | 56 | 60 | 383 / 1,000 | 1.0 | 10.7 | 9,638 / 22,025 | 1,917 | 10,016 / 44,455 |
| natural | 512 | DESKTOP_HIGH | groundRevisit | 25.5 | 71 | 74 | 367 / 700 | 1.0 | 10.2 | 8,634 / 23,227 | 3,985 | 15,552 / 75,304 |

### Main-thread responsiveness and render-call cost

- **Long tasks** come from `PerformanceObserver('longtask')`, for tasks over 50 ms.
- **Event-loop lag** is the lateness of a 50 ms `setTimeout` chain.
- **Input delay** comes from Event Timing, for synthetic `mousemove` events from Playwright. Only events over 16 ms are reported; n = 0 means no slow input event was observed.
- **`render()` CPU** is the CPU time of the render call. It includes synchronous driver work and is **not** GPU time.

| World | R | Quality | View | Long tasks (n, all runs) | Longest task ms | Event-loop lag ms, p95 / max | Slow input events n / max delay ms | `select()` ms, median / max | `render()` CPU ms, median | `render()` with new geometry ms, median | `render()` with new shader program ms, max |
|---|---|---|---|---|---|---|---|---|---|---|---|
| legacy | 32 | LOW_MOBILE | orbital | 0 | — | 4 / 618 | 24 / 234.8 | 0.0 / 0 | 1.2 | — | — |
| legacy | 32 | LOW_MOBILE | regional | 3 | 240 | 8 / 234 | 0 / — | 8.1 / 26 | 1.8 | 3.0 | 229 |
| legacy | 32 | LOW_MOBILE | ground | 0 | — | 4 / 14 | 0 / — | 6.5 / 16 | 2.0 | 3.0 | — |
| legacy | 32 | LOW_MOBILE | groundRevisit | 0 | — | 6 / 16 | 0 / — | 7.2 / 22 | 1.7 | 3.0 | — |
| natural | 32 | LOW_MOBILE | orbital | 0 | — | 4 / 534 | 24 / 12.0 | 0.0 / 0 | 1.3 | — | — |
| natural | 32 | LOW_MOBILE | regional | 3 | 211 | 11 / 193 | 0 / — | 7.3 / 26 | 1.7 | 3.0 | 200 |
| natural | 32 | LOW_MOBILE | ground | 0 | — | 10 / 24 | 0 / — | 6.4 / 27 | 2.1 | 2.6 | — |
| natural | 32 | LOW_MOBILE | groundRevisit | 0 | — | 6 / 28 | 0 / — | 5.7 / 18 | 1.6 | 2.4 | — |
| legacy | 32 | DESKTOP_HIGH | orbital | 0 | — | 2 / 1,334 | 8 / 9.6 | 0.1 / 0 | 2.3 | — | — |
| legacy | 32 | DESKTOP_HIGH | regional | 3 | 1,229 | 3 / 1,216 | 0 / — | 11.6 / 31 | 2.9 | 9.5 | 1,200 |
| legacy | 32 | DESKTOP_HIGH | ground | 0 | — | 2 / 45 | 0 / — | 11.0 / 28 | 5.0 | 5.7 | — |
| legacy | 32 | DESKTOP_HIGH | groundRevisit | 0 | — | 3 / 37 | 0 / — | 12.4 / 30 | 2.6 | 5.3 | — |
| natural | 32 | DESKTOP_HIGH | orbital | 0 | — | — / 1,599 | 16 / 9.0 | 0.1 / 0 | 3.2 | — | — |
| natural | 32 | DESKTOP_HIGH | regional | 4 | 793 | 3 / 789 | 0 / — | 11.7 / 36 | 1.9 | 6.7 | 780 |
| natural | 32 | DESKTOP_HIGH | ground | 1 | 53 | 4 / 44 | 0 / — | 11.8 / 35 | 4.7 | 5.3 | — |
| natural | 32 | DESKTOP_HIGH | groundRevisit | 0 | — | 4 / 35 | 0 / — | 10.5 / 26 | 1.2 | 4.6 | — |
| natural | 128 | DESKTOP_HIGH | orbital | 0 | — | — / 1,289 | 16 / 16.1 | 0.0 / 0 | 2.3 | — | — |
| natural | 128 | DESKTOP_HIGH | regional | 3 | 765 | 4 / 788 | 0 / — | 11.6 / 29 | 2.0 | 6.7 | 748 |
| natural | 128 | DESKTOP_HIGH | ground | 0 | — | 3 / 40 | 0 / — | 12.0 / 26 | 4.7 | 5.3 | — |
| natural | 128 | DESKTOP_HIGH | groundRevisit | 0 | — | 3 / 22 | 0 / — | 11.0 / 22 | 1.1 | 5.5 | — |
| natural | 512 | DESKTOP_HIGH | orbital | 0 | — | 6 / 1,218 | 24 / 7.1 | 0.0 / 0 | 2.0 | — | — |
| natural | 512 | DESKTOP_HIGH | regional | 3 | 752 | 4 / 766 | 0 / — | 11.5 / 46 | 2.1 | 7.9 | 740 |
| natural | 512 | DESKTOP_HIGH | ground | 0 | — | 4 / 44 | 0 / — | 11.6 / 27 | 4.4 | 5.3 | — |
| natural | 512 | DESKTOP_HIGH | groundRevisit | 0 | — | 4 / 30 | 0 / — | 11.2 / 25 | 1.8 | 4.0 | — |

### Props (GLB instancing) and memory

Heap is `performance.memory.usedJSHeapSize`, which Chromium quantises coarsely. Geometries, textures and programs come from `renderer.info`. Live terrain MB is the profiler's CPU-side terrain buffer bytes.

| World | R | Quality | View | `flora.within` ms, median / max | Instancing ms, median | Instances placed | Heap MB | Geometries | Textures | Programs | Live terrain MB | Evicted (cumulative) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| legacy | 32 | LOW_MOBILE | regional | 7.4 / 18.5 | 0.3 | 943 | 38 | 79 | 43 | 8 | 3.4 | 0 |
| legacy | 32 | LOW_MOBILE | ground | 7.4 / 14.6 | 0.3 | 498 | 38 | 125 | 53 | 8 | 4.1 | 0 |
| legacy | 32 | LOW_MOBILE | groundRevisit | 0.2 / 1.2 | 0.1 | 1,199 | 38 | 129 | 53 | 8 | 4.0 | 66 |
| natural | 32 | LOW_MOBILE | regional | 7.3 / 25.9 | 0.3 | 1,239 | 38 | 82 | 43 | 8 | 3.3 | 0 |
| natural | 32 | LOW_MOBILE | ground | 8.5 / 21.2 | 0.3 | 348 | 38 | 114 | 48 | 8 | 3.9 | 0 |
| natural | 32 | LOW_MOBILE | groundRevisit | 0.2 / 1.5 | 0.2 | 1,421 | 38 | 124 | 53 | 8 | 3.7 | 66 |
| legacy | 32 | DESKTOP_HIGH | regional | 2.2 / 11.6 | 0.2 | 611 | 16 | 126 | 55 | 14 | 8.9 | 0 |
| legacy | 32 | DESKTOP_HIGH | ground | 1.0 / 10.3 | 0.2 | 584 | 16 | 188 | 61 | 14 | 11.9 | 0 |
| legacy | 32 | DESKTOP_HIGH | groundRevisit | 0.1 / 0.8 | 0.1 | 732 | 16 | 219 | 63 | 14 | 11.2 | 64 |
| natural | 32 | DESKTOP_HIGH | regional | 2.3 / 12.6 | 0.2 | 707 | 16 | 129 | 45 | 14 | 8.1 | 0 |
| natural | 32 | DESKTOP_HIGH | ground | 1.1 / 8.6 | 0.2 | 467 | 16 | 179 | 56 | 14 | 10.7 | 0 |
| natural | 32 | DESKTOP_HIGH | groundRevisit | 0.1 / 2.7 | 0.2 | 693 | 16 | 224 | 64 | 14 | 9.9 | 63 |
| natural | 128 | DESKTOP_HIGH | regional | 2.3 / 9.1 | 0.2 | 453 | 17 | 109 | 45 | 14 | 8.1 | 0 |
| natural | 128 | DESKTOP_HIGH | ground | 0.8 / 5.5 | 0.2 | 406 | 17 | 178 | 51 | 14 | 12.7 | 0 |
| natural | 128 | DESKTOP_HIGH | groundRevisit | 0.1 / 3.6 | 0.1 | 494 | 17 | 217 | 61 | 14 | 11.8 | 87 |
| natural | 512 | DESKTOP_HIGH | regional | 2.4 / 11.1 | 0.2 | 453 | 18 | 109 | 44 | 14 | 8.2 | 0 |
| natural | 512 | DESKTOP_HIGH | ground | 0.7 / 9.2 | 0.1 | 148 | 18 | 164 | 46 | 14 | 12.8 | 0 |
| natural | 512 | DESKTOP_HIGH | groundRevisit | 0.1 / 4.1 | 0.1 | 427 | 18 | 207 | 56 | 14 | 11.8 | 88 |

### Browser CPU profile (V8 sampling, dev server, natural R = 32, n = 1 per quality)

Self time comes from `Profiler.start/stop` over each view, sampled every 0.5 ms. The dev server keeps function names; `chunk-*.js` is the pre-bundled Three.js. Raw data: [`data/browser-cpu-profile.json`](data/browser-cpu-profile.json).

| Quality / view | Span s | (idle) | Top JavaScript self time |
|---|---|---|---|
| DESKTOP_HIGH regional | 53.1 | 95.5 % | `getProgramInfoLog` 487 ms, `getShaderInfoLog` 367 ms (synchronous shader-status checks inside Three's program creation); `noise` `relief-noise.ts:26` 287 ms; `sample` `relief.ts:130` 201 ms; `build` `mesh.ts:228` 78 ms; `locate` `terrain.ts:27` 66 ms; `fieldAt` `geography.ts:64` 48 ms; GC 40 ms |
| DESKTOP_HIGH ground | 20.7 | 96.5 % | `noise` 120 ms; `sample` 77 ms; `build` 36 ms; `locate` 29 ms; Three `toArray` / `fromBufferAttribute` 32 ms; GC 14 ms |
| LOW_MOBILE regional | 16.4 | 90.9 % | `getProgramInfoLog` 252 ms; `noise` 239 ms; `sample` 174 ms; GC 46 ms; `fieldAt` 35 ms; `build` 34 ms |
| LOW_MOBILE ground | 5.1 | 93.7 % | `noise` 51 ms; `sample` 36 ms; `build` 14 ms |
| LOW_MOBILE orbital | 2.6 | 79.4 % | `(program)` 469 ms (native, unattributed) |

Garbage collection is ≤ 0.3 % of every span.

### Dispose timing and load/unload cycles (headless, n = 3 per scenario)

[`data/headless-cycles.json`](data/headless-cycles.json), R = 32, 6 cycles of ground A → orbit → ground B → orbit.

| World | LOD | Evictions | `release()` CPU ms, median / p95 / max | Builds over 6 cycles | Live terrain MB after each cycle |
|---|---|---|---|---|---|
| legacy | low | 761 | 0.001 / 0.003 / 0.02 | 708 | 1.35 (all 6 cycles, all runs) |
| legacy | high | 1,070 | 0.001 / 0.002 / 0.03 | 1,027 | 6.48 |
| natural | low | 1,004 | 0.001 / 0.002 / 0.03 | 951 | 1.31 |
| natural | high | 1,105 | 0.001 / 0.002 / 0.04 | 1,062 | 6.13 |

`release()` only marks the buffers for deletion. The WebGL `deleteBuffer` happens in the renderer's dispose listener, and its browser cost is **NOT MEASURED** separately.

### Not measured

- **GPU execution time per patch, and GPU upload time.** Only the CPU time of `render()` with new geometry was measured. `EXT_disjoint_timer_query_webgl2` reports as available on SwiftShader, but it would time CPU emulation.
- **Physical GPUs, other browsers (Firefox, Safari), Android, iPhone and LAN clients.**
- **GPU memory.** The renderer reports buffer and texture counts but not bytes. Estimates are in the [report](PHASE_12A_OPT1_REPORT.md#memory-findings).
- **Real user input latency.** Only synthetic Playwright pointer moves were measured.

