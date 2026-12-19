# Phase 12A.1R.2-OPT.2R: Props Streaming and Shader Warm-up

**Status: implemented and measured on SwiftShader.**

- All OPT.2R acceptance criteria pass on SwiftShader. They have **not** been verified on a physical GPU: **PHYSICAL GPU: NOT TESTED**.
- The Phase 12A.1R.2 gate stays open. OPT.3 has not started.

**Scope.** OPT.2R closes the two main-thread limitations OPT.2 left open:

- prop placement (`flora.within`) and instance transforms ran on the main thread, paced by frames;
- one shader-compile stall of 0.2–0.9 s happened when props first appeared.

**Unchanged:** terrain geometry, GLB assets, flora rules, ecology, resources, collision, NPC simulation, authority and checkpoint schemas.

## Summary

All numbers are medians over 3 runs, SwiftShader Chromium 161, on the same machine and day. Ranges are [min–max].

| Measure | OPT.2 | OPT.2R |
|---|---|---|
| Full scene (terrain + props), DESKTOP_HIGH regional, natural R32 | 21.2 s [21.1–22.0] | **6.4 s** [6.4–6.6] |
| Full scene, DESKTOP_HIGH regional, legacy R32 | 21.9 s | **6.6 s** |
| Full scene, DESKTOP_HIGH regional, natural R512 | 12.1 s | **5.4 s** |
| Full scene, LOW_MOBILE regional / ground | 8.8 s / 2.05 s | **1.6 s / 0.9 s** |
| `frame.select` max while streaming, DESKTOP_HIGH | 16–29 ms | **5.4–11 ms** |
| `frame.select` max, LOW_MOBILE | 19–30 ms | **6.5–8.8 ms** |
| Main-thread placement query per view (`props.query` total) | 60–630 ms (max 20–30 ms per patch) | **0 ms** (workers) |
| Long tasks while streaming (first props, regional) | 704–904 ms (1 task, 4–6 new programs) | **0 ms, 0 new programs** |
| Long-task total, start-up + all views, natural R32 DESKTOP_HIGH | 334 + 904 = 1,238 ms | **281 + 0 = 281 ms** |
| First rendered frame | 0.48–0.59 s | **0.91–1.17 s** (warm-up runs before it) |
| Terrain convergence | unchanged | unchanged (± noise) |

**Prop instances are identical in every view.** The 4,221 recorded prop sets match byte for byte, and the scene instance counts agree in all 22 screenshot views.

**Trade-off:** the first frame appears 0.4–0.6 s later. In exchange, the main thread is no longer blocked for 0.7–1.5 s at the moment props first stream in, while the user is moving.

## Architecture

```
render loop (main)                           terrain workers (1–2, OPT.2 pool)
 select(camera)
  ├ wanted terrain leaves ─┐
  ├ props of shown patches ┤ PatchScheduler ── 'patch' → buildPatch  (terrain, OPT.2)
  │  (P2 near / P3 far)    │ (one queue,    ── 'props' → buildProps  (flora.within +
  │                        │  one pool)                 packed Float32 matrices)
  ├ commit (≤ 4 ms, ≤ 32): ◄── transferred buffers ──────┘
  │   terrain → BufferGeometry
  │   props   → InstancedMesh per GLB part (shared geometry/material),
  │             instanceMatrix.set(matrices), boundingSphere
  └ display / evict / prune
shader warm-up (start-up, once): compile() → fence → 1×1 canvas render → fence
```

- **Pure prop builder (`src/biosphere/prop-build.ts`).**
  - The CPU half of the former `buildProps()`: the unchanged `flora.within` query, grouping by asset in first-appearance order, and the instance transform.
  - The transform repeats the Three.js r181 calls it replaces, operation by operation: `crossVectors`, `normalize`, `multiplyScalar`/`addScaledVector`, `makeBasis` and `setPosition`. They run in float64 and are stored into one column-major `Float32Array`, exactly as `setMatrixAt`/`toArray` do.
  - No Three.js, DOM or WebGL. `sink` and the grass/pebble low-LOD rule moved here unchanged.
- **Protocol.** The `terrain` role gains a `props` job.
  - **Request:** patch rectangle, layer set and LOD. It is validated strictly: known layers without duplicates, a known LOD, and the same bounds as patch requests.
  - **Reply:** assets, LODs, counts and `matrices`. Validation checks finite values, an exact length, that the counts sum to `instances`, and at most 65,536 instances.
  - The matrix buffer is transferred, not copied. Each worker keeps its own `sharedFlora` instance; it needs no Web Crypto.
- **Scheduler.** `patch-scheduler.ts` now carries both kinds of job in one bounded queue and one worker pool, so there are no extra workers and no separate competition.
  - **Ranking:** props are P2 near, P3 far. Refinement terrain (P0, P1) always comes first; aging still prevents starvation.
  - **Main-thread fallback:** `drain` builds queued terrain before props, which is the OPT.2 order (see [Fallback regression found and fixed](#fallback-regression-found-and-fixed)).
  - **Unchanged from OPT.2:** request ids, epochs, stale rejection, restart, retry and fallback all apply to props too.
- **`mesh.ts`.**
  - Props of shown patches are queued as `props:<patch>|<layers:lod>`.
  - On commit, after an ownership check (the patch is still shown and wants exactly this set), `commitProps` builds one `InstancedMesh` per library part over the shared GLB geometry and material. It copies the matrices with one `set()` and computes the bounding sphere.
  - Commits share the 4 ms / 32-commit frame budget with terrain.
  - The old props stay visible until their replacement is committed, so they don't pop out when the LOD changes.
  - New stat: `propsPending`.
- **Shader warm-up (`src/planet/shader-warmup.ts`).**
  - **Investigation.** OPT.2 profiles show exactly one long stall per session: the render that first draws streamed props. It compiled 4 new programs on DESKTOP_HIGH (instanced GLB variants and their shadow-depth variants) and 2 on LOW_MOBILE (no shadows). SwiftShader Chromium does **not** expose `KHR_parallel_shader_compile`, so `compileAsync()` alone would only move the stall to first use.
  - **Implementation (`async`, the default).** Warm objects reuse the library's geometry and materials: one `InstancedMesh` per distinct GLB part (grass casts no shadow), the skinned humanoid, and the terrain and water materials. The procedure:
    1. `renderer.compile(scene)` issues every compile and link at once without querying status.
    2. A WebGL2 `fenceSync` is awaited by `setTimeout` polling. The GPU process compiles while the main thread stays free.
    3. One 1×1-viewport render to the canvas, before the first visible frame, does the first use. It covers status queries, the exact shadow-depth variants and driver pipelines, with the same program cache keys as real frames.
    4. A second fence wait.

    Warm objects are removed; nothing is disposed.
  - **Modes.** `?warmup=sync` renders the warm objects once, blocking; `?warmup=off` keeps the OPT.2 behaviour. Both exist for A/B measurement.
- **`render.ts`.**
  - The draw loop starts after the warm-up; on failure it logs a warning and continues.
  - Two performance marks: `origins:first-frame` and `origins:warmup`.
  - `?terrainPredict=0|1` switches P3 prediction for A/B measurement; by default prediction is on with workers.

## Files changed

| File | Change |
|---|---|
| `src/biosphere/prop-build.ts` | **New.** Pure prop builder |
| `src/planet/shader-warmup.ts` | **New.** Shader warm-up |
| `src/biosphere/mesh.ts` | Props through the scheduler; `commitProps`; `propsPending`; `materials` |
| `src/biosphere/patch-scheduler.ts` | `props` jobs; terrain-first main-thread drain; `stats.props` and `propsMs` |
| `src/biosphere/terrain-runtime.ts` | `props` handler (worker `sharedFlora` + pure builder) |
| `src/workers/protocol.ts`, `src/workers/runtime.ts` | `props` job types, validation and transfer; the simulation runtime refuses it |
| `src/biosphere/library.ts` | `allParts()` for the warm-up |
| `src/planet/render.ts`, `src/biosphere/embodied-demo.ts` | Warm-up before the first frame, `?warmup`, `?terrainPredict`, marks, `__origins.warmup()` |
| `scripts/props-reference.mjs` + `tests/fixtures/props-reference.json.gz` | **New.** Byte-exact prop reference (commit `21a7f9d`, written from the unmodified OPT.2 code) |
| `tests/prop-workers.test.ts` | **New.** 11 tests |
| `scripts/bench-terrain.mjs` | `--props 1` (stand-in library; convergence includes props) |
| `scripts/profile-terrain-browser.py` | See below |
| `scripts/check-terrain-visual.py` | `CONVERGE=1` also waits for `propsPending` |
| `docs/…` | This report, TEST_PLAN, ARCHITECTURE, CHANGELOG |

`scripts/profile-terrain-browser.py` gains:

- options `COMPLETE=1`, `WARMUP` and `EXTRA_QUERY`;
- start-up long tasks, the first-frame time and the warm-up result;
- worker heaps (CDP `Runtime.getHeapUsage`).

No npm script was added. `src/biosphere/detail.ts`, named in the brief, does not exist; it was removed in `bf00de3`.

## Determinism

The reference was written **before any source change**, from the OPT.2 code (`858c614`), and committed alone (`21a7f9d`). It covers:

- legacy and natural worlds;
- R 32, 128 and 512;
- dense (res 24, depth 4) and sparse (res 16, depth 3) profiles;
- every cube face, plus a face seam and a cube corner;
- cameras at ground level and at 60 m.

Together these give depths 2–4, all six layer/LOD combinations, 4,221 patch prop sets and 67,484 instance slots. For each `InstancedMesh` it records:

- the part name (asset:LOD:part), the count and the SHA-256 of the exact `instanceMatrix` bytes;
- the bounding sphere and the shadow flags.

| Path | Compared | Mismatches |
|---|---|---|
| A: OPT.2 `terrainTiles()` (reference self-check, and in a worktree at `858c614`) | 4,221 | 0 |
| B: pure `buildProps()` (asset order, counts, matrix bytes) | 4,221 (script), 395 (test sample) | 0 |
| A′: OPT.2R `terrainTiles()`, main thread through the scheduler and `commitProps` | 4,221 | 0 |
| C: real Node worker threads with transferred buffers (test sample) | 112 sets | 0 |
| C′: `terrainTiles()` with 2 worker threads vs the main-thread path, every shown patch, after camera moves (test) | all shown | 0 |
| D: fallback (scheduler main mode, same builder) (test) | sample | 0 |
| Terrain gate (OPT.2 reference, unchanged) | 5,628 + 5,628 | 0 |

- **No tolerance.** Digests must be equal.
- **Script fix, not a data change.** One change was made to the reference **script** during development: the patch LOD is now read from the scene's part names instead of from the order of library calls, which changed once commits were batched. The old code still passes with the new script (checked in the `858c614` worktree), and the reference data was not touched.

## Shader warm-up results

Three runs per mode, warm-up result read from `__origins.warmup()`:

| Scenario | Mode | First frame | Warm-up wall time | Warm-up main-thread time | Start-up long tasks | Long tasks in views | New programs in views |
|---|---|---|---|---|---|---|---|
| natural R32 DESKTOP_HIGH | OPT.2 | — (≈0.5 s) | — | — | 334 ms | 904 ms (1 task) | 12 (4 per run) |
| | off | 0.57 s | — | — | 328 ms | 884 ms [875–2,892] | 12 |
| | **async** | **1.17 s** | 0.65 s | **63 ms** | 281 ms | **0** | **0** |
| legacy R32 DESKTOP_HIGH | off | 0.48 s | — | — | 212 ms | 1,028 ms | 12 |
| | **async** | 1.08 s | 0.62 s | 60 ms | 188 ms | **0** | **0** |
| natural R512 DESKTOP_HIGH | off | 0.52 s | — | — | 282 ms | 1,497 ms [724–3,226] | 12 |
| | **async** | 1.15 s | 0.61 s | 62 ms | 264 ms | **0** | **0** |
| natural R32 LOW_MOBILE | off | 0.54 s | — | — | 247 ms | 207 ms | 6 |
| | **async** | 0.91 s | 0.42 s | 53 ms | 258 ms | **0** | **0** |

Smoke run, n = 1, `sync` mode (natural R32 DESKTOP_HIGH):

- the warm render blocked for 54 ms;
- the regional view still had a 1,113 ms stall with 2 new programs;
- so `sync` only moves part of the cost and misses variants. It is kept only for measurement.

**Is this only relocation?** No.

- **Total main-thread blocking falls.** Start-up long tasks stay the same (≈190–330 ms; module, GLB parsing and the first frame). The streaming stall of 0.2–1.5 s disappears. The warm-up itself costs only 53–63 ms of main-thread time; for the remaining 0.4–0.65 s the main thread is idle while the GPU process compiles.
- **Start-up latency grows.** The first frame is 0.4–0.6 s later; this is the cost.

On a GPU **with** `KHR_parallel_shader_compile` the same code path waits on the fence, and the trade-off may differ. **Not tested.**

## Performance before and after (SwiftShader)

### Browser

Same scenarios, viewpoints, seeds and settings for OPT.2 (built from `858c614` and served on its own port) and OPT.2R. A completion probe at 250 ms; complete means:

- terrain idle;
- props idle (`propsPending` 0, where reported);
- the instance count unchanged for 1.5 s.

Full data and summary are in `opt2r/data/browser-*.json.gz` and `browser-summary.txt`.

| natural R32 DESKTOP_HIGH | OPT.2 | OPT.2R |
|---|---|---|
| regional: terrain / full scene | 5.0 / 21.2 s | 4.5 / **6.4 s** |
| ground: terrain / full scene | 3.7 / 8.9 s | 2.8 / **7.0 s** |
| ground revisit: terrain / full scene | 5.6 / 6.5 s | 5.5 / 7.6 s |
| `frame.select` max (regional / ground / revisit) | 29 / 17 / 17 ms | **8.9 / 5.4 / 11 ms** |
| frame interval p50 (regional) | 717 ms | 533 ms |

- **legacy R32 DESKTOP_HIGH:** regional full scene 21.9 → 6.6 s; ground 9.2 → 9.6 s; revisit 6.6 → 8.7 s; `select` max 20 → 7 ms.
- **natural R512 DESKTOP_HIGH:** regional 12.1 → 5.4 s; ground 4.1 → 4.1 s; revisit 4.7 → 5.3 s; `select` max 22 → 7.5 ms.
- **natural R32 LOW_MOBILE:** regional 8.8 → 1.6 s; ground 2.05 → 0.9 s; revisit 1.8 → 1.7 s; `select` max 30 → 8.8 ms.

**The OPT.2 main-thread prop cost is now in the workers.**

- OPT.2 `props.query`: median 2–10 ms, max 20–30 ms, 60–630 ms per view.
- OPT.2R per prop job:

  | | Where | Median | Notes |
  |---|---|---|---|
  | Build | worker | 2.5–9 ms | 0.2–0.3 ms on revisits, flora memo warm |
  | Commit | main thread | 0.1–0.2 ms | max ≤ 7 ms |
  | Queue wait | — | 15–255 ms | |
  | Commit wait | — | 60–930 ms | dominated by SwiftShader frame intervals of 0.15–0.9 s |
  | Request → commit | — | 0.12–1.9 s | |

**Ground and revisit views are mixed.** OPT.2R is sometimes 1–2 s slower to full completion there. These views have few prop jobs, so they gain little from workers. Possible contributors: prop jobs at P2 share the worker queue with terrain, and commits wait for the next frame (≈0.5–1 s per frame on SwiftShader). Their `select` peaks are still 2–3× lower.

### Frame-rate independence (headless, `--props 1`, 3 runs)

Each cell is the full scene (terrain + props), median of the per-configuration medians.

| Simulated frame interval | OPT.2, 2 workers | OPT.2R, 2 workers |
|---|---|---|
| none: `select()` max | 6.6–15.0 ms | **0.7–3.8 ms** (one 11.3 ms) |
| 100 ms: regional | 2.5–7.0 s, 24–61 frames | **0.8–1.2 s, 9–12 frames** |
| 100 ms: ground | 0.9–1.7 s, 9–16 frames | **0.2–0.6 s, 3–7 frames** |

The main-thread path (`--workers 0`) is unchanged: wall time, frames and `select` max are within noise of OPT.2. Instance counts are identical in all 96 configuration × view cells. Data: `opt2r/data/headless-*.json.gz`.

### Fallback regression found and fixed

- **Symptom.** The first OPT.2R browser fallback measurement (`?terrainWorkers=0`) showed regional terrain convergence at 57 s against 32 s for OPT.2.
- **Cause.** Props shared the single main-thread drain at equal rank with far terrain.
- **Fix.** `drain` builds queued terrain before props, which is the OPT.2 order. A test covers it.
- **Re-measured.** Regional terrain 34.9 s [31.5–36.3] against 32.1 s; full scene 45.4 s against 46.9 s; ground 16.0/17.6 s against 15.7/17.8 s.
- **Data.** Both measurements are kept: `browser-opt2r-w0-before-fix.json.gz` and `browser-opt2r-w0.json.gz`.

## Memory

Median of 3 runs, after convergence:

| natural R32 DESKTOP_HIGH | OPT.2 | OPT.2R | OPT.2R warm-up off |
|---|---|---|---|
| Main JS heap | 20.7 MB | 23.4 MB | 20.7 MB |
| Worker heaps (sum of 2 workers), regional / ground / revisit | 4.8 / 8.1 / 9.8 MB | 11.0 / 11.8 / 14.7 MB | 10.1 / 9.8 / 14.1 MB |
| Live terrain buffers, regional / ground / revisit | 10.2 / 12.9 / 15.7 MB | 10.5 / 13.2 / 15.9 MB | 10.1 / 12.8 / 15.9 MB |

- **Workers.** Each worker now holds its own flora instance and placement memo (bounded to 400,000 entries by `flora.ts`). That adds about 2–6 MB of worker heap. The main thread's flora memo no longer grows in worker mode.
- **Warm-up.** It adds about 1.3–2.7 MB of main heap (programs and their uniforms, the shadow-depth material variants, and the warm humanoid's skeleton until it is collected). With `warmup=off` the main heap equals OPT.2.
- **Prop buffers.**
  - 64 bytes per instance in transit. A regional DESKTOP_HIGH view, about 1,400 instances, is about 90 KB, transferred and then released.
  - In the scene, each part keeps its own `instanceMatrix`, as before (trees have 2 parts).
  - GLB geometry and materials are shared, never copied. `renderer.info.memory.geometries` counts library and terrain geometries; instancing adds no geometry.
- **Eviction and disposal.** Props of hidden patches are released at once (as in OPT.2). Evicted patches dispose their geometry. `dispose()` returns live terrain bytes to 0 (test). The queue is bounded at 256 shared entries.

## P3 prediction: enabled vs disabled

| natural R32, median of 3 | DESKTOP_HIGH P3 on | DESKTOP_HIGH P3 off | LOW_MOBILE P3 on | LOW_MOBILE P3 off |
|---|---|---|---|---|
| regional: terrain convergence | **4.46 s** | 5.75 s | **0.83 s** | 1.55 s |
| regional: full scene | **6.43 s** | 6.90 s | **1.63 s** | 1.84 s |
| ground: terrain / full | 2.75 / 6.96 s | 3.67 / 6.97 s | 0.43 / 0.91 s | 0.45 / 0.90 s |
| revisit: terrain / full | **5.47** / 7.63 s | 6.95 / 8.20 s | 1.39 / 1.67 s | 1.21 / 1.62 s |
| Hit rate (`predict.used` / P3 built), regional / ground / revisit | 65% / 35% / 58% | — | 71% / 0% / 61% | — |
| Extra live terrain buffers (regional) | +2.2 MB | — | +1.1 MB | — |
| Extra geometries | +16–20 | — | +16–40 | — |
| Worker utilisation | 5–8% | 5–7% | 11–15% | 11–14% |

**Decision: keep P3 on (the default with workers).**

- **Benefit.** Regional terrain converges 22% faster (DESKTOP_HIGH) and 46% faster (LOW_MOBILE), and the DESKTOP_HIGH revisit is 21% faster.
- **Cost.** Bounded: at most `min(16, cache)` patches, about 1–2 MB. Utilisation barely changes.
- **Where it doesn't help.** The ground view, and the LOW_MOBILE revisit, which is slightly slower with P3. This is reported, not hidden.

## Visual evidence

**Method.** `scripts/check-terrain-visual.py` ran on natural R32 DESKTOP_HIGH with `CONVERGE=1`, which now waits until terrain and props are both complete:

- once on OPT.2R (default workers and warm-up);
- once on OPT.2 (`858c614`, 12 s settle so its main-thread props finish).

Both runs produced 22 screenshots.

**Results.**

- 0 page errors in both runs.
- **Identical** `instances` and shown-patch counts in all 22 views (for example coastline 1,344/1,344, river bridge 1,770/1,770, descent 1,604/1,604).
- `propsPending` 0 in every view.
- **What the screenshots show** (contact sheets [OPT.2R](opt2r/visual/opt2r-default.webp) and [OPT.2](opt2r/visual/opt2-reference.webp)):
  - GLB trees, rocks, logs and grass with their materials;
  - the skinned NPC standing on the ground;
  - no holes, cracks, duplicated or floating props.
- **Pixel differences** come from the viewpoint. The descent/NPC views follow the NPC, and the simulation ran longer in the OPT.2 run because of its 12 s settle (tick 113 against 64, NPC at 48.8 m against 29.2 m). Animated water adds the rest. See `opt2r/visual/descent-3-opt2r-vs-opt2-diff.webp`.
- **Pre-existing.** The two NPCs overlap in the NPC-scale view in both OPT.2 and OPT.2R.

These are SwiftShader images; rendering on a physical GPU was not checked.

## Regression tests

Node 24.24.0. Logs are in `opt2r/baseline/` and `opt2r/after/`; summaries are committed and `*.log` files are git-ignored.

| Command | Baseline (OPT.2, `858c614`) | After |
|---|---|---|
| `npm run typecheck` | PASS | PASS |
| `npm test` | PASS, 198/198, 23 files | **PASS, 209/209, 24 files** (+11 `prop-workers.test.ts`) |
| `npm run build` | PASS | PASS (`terrain-worker` chunk 33 KB, no Three.js) |
| `npm run test:host-cli` | PASS | PASS |
| `npm run assets:validate` | PASS | PASS |
| `npm run test:host` | — | PASS |
| `npm run test:ecology-host` | — | PASS |
| `npm run eval:terrain` | — | PASS; output **identical** to the authority-phase log |
| `npm run check:world -- runs/host-8790/transfer.json` | — | PASS; restores at tick 768 |
| `node scripts/terrain-reference.mjs --check …` | — | PASS; 5,628 + 5,628, 0 failures |
| `node scripts/props-reference.mjs --check …` | — | PASS; 4,221 + 4,221, 0 failures |

**Covered scenarios** (`prop-workers.test.ts` plus the OPT.2 tests):

- worker start-up (`ping` before dispatch), worker failure, restart and retry;
- fallback after repeated crashes and without a factory;
- world switching (new epoch and workers; props match the reference);
- camera movement, stale results (unwanted, old epoch);
- cache eviction, disposal (live bytes 0);
- GLB placement equal to the main-thread path; no duplicated prop groups;
- terrain compatibility (both byte gates).

The Dedicated Host and checkpoint restoration are covered by `test:host`, `test:ecology-host`, `test:host-cli` and `check:world`.

**Unchanged:** authoritative simulation, NPC identity and memory, physics (`relief-1`, `trunks-1`), geography versions, resources and `Planet.version` 2 checkpoints. No host, simulation or checkpoint file was modified.

## Acceptance criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Heavy prop calculations run off the main thread | **PASS** | Worker mode: 0 `props.query` on the main thread (test, browser); commit 0.1–0.2 ms median |
| 2 | Prop generation independent of render FPS | **PASS** | 100 ms frames: full scene in 3–12 frames vs 9–61 |
| 3 | Worker and fallback placement deterministic | **PASS** | Byte gate A = A′ = B = C = D, no tolerance |
| 4 | Three.js instancing works | **PASS** | Identical instances in 22 views; screenshots; bounding spheres and shadow flags in the gate |
| 5 | Main-thread commits bounded | **PASS** | Shared 4 ms / 32-commit budget; `props.commit` max ≤ 7 ms |
| 6 | Shader warm-up implemented and benchmarked | **PASS** | async/sync/off A/B, 3 runs × 4 scenarios; first-frame cost reported |
| 7 | No new rendering errors | **PASS** | 0 page errors in 54 profiled browser runs and 2 × 22 screenshots |
| 8 | Worker failures recover safely | **PASS** | Restart/retry and fallback tests (props and terrain) |
| 9 | Memory bounded | **PASS** | Bounded queue, memo, cache and P3; live bytes 0 after dispose; worker heaps measured |
| 10 | P3 prediction evaluated | **PASS** | On/off A/B; kept, with the measured gain and cost |
| 11 | Full scene completion benchmarked vs OPT.2 | **PASS** | Browser and headless tables |
| 12 | Main-thread responsiveness measured and improved | **PASS (SwiftShader)** | `select` max 16–30 → 5–11 ms; streaming long tasks 0.2–1.5 s → 0. First frame +0.4–0.6 s. |
| 13 | Browser visual tests pass | **PASS (SwiftShader)** | Visual evidence above |
| 14 | Regression tests pass | **PASS** | Table above |
| 15 | Authoritative simulation unchanged | **PASS** | Host, ecology-host, `eval:terrain` identical, checkpoint restore |
| 16 | Documentation complete | **PASS** | This report, TEST_PLAN, ARCHITECTURE, CHANGELOG |
| — | Physical GPU | **NOT TESTED** | No hardware GPU available; no Android, iPhone, LAN, Firefox or Safari |

## Remaining limitations

1. **SwiftShader only.**
   - The software rasteriser shares the CPU with the workers. Frame intervals of 0.15–1.2 s dominate commit waits.
   - The warm-up's fence path was measured **without** `KHR_parallel_shader_compile`.
   - **PHYSICAL GPU: NOT TESTED.**
2. **Later first frame.** The warm-up delays the first frame by 0.4–0.6 s. A loading indicator, or warming only GLB variants after the first frame, are possible follow-ups. Both are untested.
3. **Commits wait for a frame.** Commit wait is still bound to the next frame: results are visible only when a frame runs. Generation itself is frame-independent.
4. **Ground and revisit completion are mixed** compared with OPT.2 (some 1–2 s slower to full completion). The `select` peaks are still lower there.
5. **Worker heaps grew** by about 2–6 MB (flora per worker). The flora memo is shared across patches but not across workers.
6. **Start-up long tasks remain** (≈190–330 ms: module evaluation, GLB parsing, first frame). OPT.2R did not change them.
7. **LOD depth does not scale with radius** (OPT.1 finding). Unchanged by design.
8. **Measurement limits.** 3 runs per configuration on a laptop with frequency scaling; 250 ms completion polling.

## Reproduction

```bash
export PATH=$HOME/.nvm/versions/node/v24.24.0/bin:$PATH
node scripts/props-reference.mjs --check tests/fixtures/props-reference.json.gz     # ≈ 36 s
node scripts/terrain-reference.mjs --check tests/fixtures/terrain-reference.json.gz # ≈ 45 s
# Headless props matrix (repeat with --workers 0 and with --frame-ms 100)
node --expose-gc scripts/bench-terrain.mjs --runs 3 --worlds natural,legacy --radii 32,512 \
  --lods low,high --views regional,ground --cycles 2 --props 1 --workers 2 --frame-ms 0 --out h.json
# Browser: OPT.2 in a worktree on 4174, OPT.2R on 4173 (npm run build && npx vite preview --port N)
SC=natural:32:LOW_MOBILE,natural:32:DESKTOP_HIGH,legacy:32:DESKTOP_HIGH,natural:512:DESKTOP_HIGH
RUNS=3 COMPLETE=1 CONVERGE_S=150 PREVIEW_URL=http://localhost:4174/ SCENARIOS=$SC OUT=opt2 \
  python scripts/profile-terrain-browser.py
RUNS=3 COMPLETE=1 CONVERGE_S=150 PREVIEW_URL=http://localhost:4173/ SCENARIOS=$SC WARMUP=default,off OUT=opt2r \
  python scripts/profile-terrain-browser.py
RUNS=3 COMPLETE=1 PREVIEW_URL=http://localhost:4173/ SCENARIOS=natural:32:LOW_MOBILE,natural:32:DESKTOP_HIGH \
  EXTRA_QUERY='&terrainPredict=0' OUT=nop3 python scripts/profile-terrain-browser.py
# Visual evidence
WORLD=natural QUALITY=DESKTOP_HIGH CONVERGE=1 SETTLE_MS=3000 SCREENSHOT_DIR=vis python scripts/check-terrain-visual.py
# Summaries: python docs/performance/opt2r/data/summarise-browser.py (run inside that folder)
```
