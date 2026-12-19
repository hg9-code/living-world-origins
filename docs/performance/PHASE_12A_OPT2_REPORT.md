# Phase 12A.1R.2-OPT.2 · Frame-independent terrain streaming report

> Scope: terrain **presentation** streaming only. Authoritative terrain, physics, NPC state, geography generation and checkpoint schemas are unchanged.
>
> Builds on the [OPT.1 report](PHASE_12A_OPT1_REPORT.md) and implements its [plan](OPT2_IMPLEMENTATION_PLAN.md), with the deviations listed below.
>
> - Every browser number comes from **SwiftShader** (software rendering) on one laptop.
> - **PHYSICAL GPU: NOT TESTED.**
> - Raw data: [`opt2/data/`](opt2/data/).

## Summary

- **Frame-independent generation.**
  - Terrain patches are now generated in module Web Workers, dispatched by an event-driven priority scheduler. A worker's completion starts the next job immediately: no frame, timer or polling sits in between.
  - In a headless run with a simulated 400 ms frame, the ground view converges in **5–7 frames** with workers. The main-thread path needs **70–92 frames**. The worker frame count barely changes between 16 ms and 400 ms frames.
- **Byte-identical output.** Patches match the OPT.1 builder byte for byte:
  - **5,628** reference patches through the new main-thread path and the pure builder (positions, normals, colours, splats, indices, water, bounding sphere);
  - a cross-section of **85** patches (all 12 world × radius × resolution sets, all faces, depths 0–4) through real worker threads with transferred buffers; the unit test checks 508 through the pure builder;
  - worker and main-thread `terrainTiles` output, compared frame by frame in tests.
- **Visible terrain convergence on SwiftShader.** Median of 3 runs, same seed, views and settings:

  | | OPT.1 | OPT.2 default workers |
  |---|---|---|
  | DESKTOP_HIGH regional view | 41.8–53.0 s | 4.4–6.2 s |
  | DESKTOP_HIGH ground view | 18.1–24.2 s | 2.8–4.6 s |
  | LOW_MOBILE regional view | 13.5–14.2 s | 1.1 s |
  | LOW_MOBILE ground view | 3.3–3.4 s | 0.5–0.6 s |

  The OPT.1 worst case for one patch, request to first frame, was 40–62 s on DESKTOP_HIGH. With workers the worst seen is 6.8 s, and the median is 0.6–2.1 s.
- **What did not improve, reported separately:**
  - Steady-state frame time is unchanged.
  - The worst `select()` call on the main thread is still 14–47 ms (`frame.select` max), because GLB prop placement (`flora.within` + instancing) still runs on the main thread.
  - The shader-compile long task (0.8–1.0 s on DESKTOP_HIGH) is unchanged.
  - Props now finish after the terrain. Full completion (terrain and props) improves less than terrain alone: 1.6–2.4× on DESKTOP_HIGH.
- **Workers.** One or two workers already saturate the patch demand. Four are slower per patch on this 4-core / 8-thread CPU, because they compete with SwiftShader. The default is therefore 1 on mobile profiles and `min(2, cores − 1)` elsewhere.
- **Status.** All regression commands pass. **OPT.2 is complete except for criterion 13 (main-thread blocking), which is PARTIAL, and physical-GPU validation, which is NOT TESTED.** See [Acceptance](#acceptance-criteria).

## Architecture

```
main thread (render loop)                              terrain workers (N, module)
──────────────────────────                             ───────────────────────────
select(camera) once per frame                          terrain-worker.ts → terrain-runtime.ts
  mark / predict (P3) / cover / display  (unchanged)     validate envelope (role 'terrain')
  plan wanted leaves → PatchJob {key, input, P, d}       relief(seed, geography)   (cached)
  scheduler.update(jobs) ──────────────┐                 buildPatch(relief, input) (pure)
     drop unwanted queued / ready       │                 validate reply
     re-prioritise, dispatch idle ──────┼── postMessage ─► 
                                        │   ◄─ transfer ── {key, epoch, res, typed arrays}
  commit ready results (P0 first,       │  WorkerManager resolves → scheduler.#done
    ≤ commitBudget ms, ≤ commitMax)     │     validate epoch / key / grid / still wanted
    apply(): BufferGeometry from arrays │     → ready map, then pump() → next job at once
  props (main thread, frame budget)     │
  insert when cover() allows (atomic    │  (no frame needed between a completion
    sibling groups, unchanged)          │   and the next dispatch)
  evict hidden LRU, prune               │
render                                  └─ fallback: scheduler.drain(budget) builds the
                                           same queue on the main thread (pure builder)
```

### Pure patch builder (`src/biosphere/patch-build.ts`)

`buildPatch(relief, {face, a0, a1, b0, b1, res, radius})` is the CPU half of the old `mesh.ts` `build()`, with no Three.js, DOM, WebGL, renderer or camera dependency. It returns exactly sized typed arrays:

| Array | Type | Vertices or indices |
|---|---|---|
| position, normal, color | Float32 ×3 | (res+1)² + 4·res (grid + skirts) |
| splatA / splatB | Float32 ×4 / ×2 | same |
| index | Uint16 | 6·res² + 24·res (grid + skirt walls) |
| water (optional) | position, normal, color, info Float32 ×3; index Uint16 | (res+1)² |

The arithmetic is the same as before, step for step:

- **Normals.** `BufferGeometry.computeVertexNormals()` accumulated into a `Float32Array` after every triangle, then normalised as `x · (1 / (len || 1))`. The pure builder does the same: float32 accumulation after each triangle, then the same normalisation.
- **Vector maths.** `Vector3.normalize()`, `distanceTo()` and the cross product are written out in the same operation order.
- **Colours.** `THREE.Color(hex)` converts sRGB to the linear working space, and `lerp`/`multiplyScalar` use the same formulas.
- **Iteration order.** Sampling, skirt and water loops are unchanged.

`mesh.ts` keeps only the Three.js half. `apply()` wraps the arrays in `BufferAttribute`s without copying or recomputing them; the GPU upload happens at the next render.

A side effect: buffers are now allocated at exactly the size used. OPT.1 found about 5 % waste here, because attributes were `subarray` views of oversized buffers (see the memory results below).

### Worker implementation

| File | Role |
|---|---|
| `src/biosphere/terrain-runtime.ts` | Handles `ping` and `patch` envelopes. Caches relief per (seed, geography), builds the patch, then validates the reply. Errors become `error` envelopes. |
| `src/biosphere/terrain-worker.ts` | Module worker entry. Replies with every geometry buffer in the transfer list. |
| `src/workers/protocol.ts` | New role `terrain` and job `patch`, with strict request and reply validation: exact keys, face id, coordinate ranges, finite floats, exact array lengths, index bounds. `transfers()` collects patch buffers. |
| `src/workers/browser.ts` | `terrainWorker` factory. Unlike `browserWorker`, it does not call `requireWebCrypto()`, so terrain keeps working on insecure LAN origins. |
| `scripts/terrain-port.mjs`, `scripts/terrain-thread.mjs` | The same runtime in a Node worker thread, for tests and the headless benchmark. |

- **Reuse.** The existing `WorkerManager` handles spawning, readiness (`ping`), per-job timeout (10 s), request/reply correlation, and restart by generation (`recover()`, which ignores obsolete replies). The scheduler gives each worker one job at a time (`limit 1`). No new pool class was written.
- **World identity.** Each request carries seed, geography id, radius, patch rectangle and resolution. The worker refuses geography ids it does not know.
- **No Web Crypto.** Neither the worker nor the scheduler needs it.

### Scheduler (`src/biosphere/patch-scheduler.ts`)

- **Persistent queue.** `Map<key, Entry>` of wanted patches that are neither in flight nor finished. The key is `face:depth:a0:b0`; the request carries the resolution.
- **Frame-independent dispatch.** `pump()` starts the best queued job on every idle, ready worker. It runs:
  - on `update()` (once per frame);
  - when a worker becomes ready;
  - when a worker restarts;
  - **on every job completion**.

  Generation therefore continues between frames, with no `requestAnimationFrame` involvement, no timer and no polling.
- **Bounded.**
  - In flight: at most one job per worker. The default worker count is 1 on LOW/MID_MOBILE and `min(2, hardwareConcurrency − 1)` otherwise; `?terrainWorkers=0..8` overrides it.
  - Queue: at most 256 entries. The lowest-ranked entries are dropped (`overflow`) and re-requested by a later frame if still wanted.
  - Results awaiting commit: bounded by the wanted set.
  - Predictions: at most `min(16, cache)`.
- **No duplicates.** A key that is queued, in flight or ready is never requested again; `update()` only changes its priority.
- **Ordering.** Entries are compared by, in order:
  1. aged priority class;
  2. camera distance;
  3. arrival sequence (a stable tie-break).
- **Aging.** A waiting entry rises one class every 1.5 s, so P3 work cannot starve.

### Priority rules

| Class | Meaning | Rule (mesh.ts `priorityOf`) |
|---|---|---|
| P0 | Completes a visible refinement | Wanted leaf of a split parent in which a sibling is already built or finished. Until all 4 exist, `cover()` keeps the whole group invisible. |
| P1 | Near the camera | Distance < 2 × patch edge |
| P2 | Other visible detail | Every other wanted leaf |
| P3 | Predictive | Worker mode only. The 4 children of leaves within 1.35 × the split distance, nearest first, at most `min(16, cache)`. Built predictions are kept while they stay predicted; insertions count as `predict.used`. |

Priorities are recomputed from the camera on every `select()`, for queued work and for finished results awaiting commit.

### Sibling scheduling

- **Insertion stays atomic.** `cover()` and `display()` are unchanged: a refined group is inserted only when all 4 children are built; until then the built parent stays visible. This prevents holes and partial groups.
- **What changed is scheduling.** Once one sibling is built or finished, the missing siblings become P0. They jump ahead of the rest of the queue for dispatch and are committed first.

### Stale request management

- **In-flight jobs are never cancelled.** A build takes milliseconds, and killing a worker would cost a respawn.
- **A result is accepted only if all of these hold:**
  1. its request id is the current in-flight id for the key (`#flight` and `#flightKey`);
  2. its request epoch and the reply's epoch equal the scheduler epoch;
  3. the reply key and resolution match the request;
  4. the key is still wanted.

  Anything else increments `stale` and is dropped; the transferred arrays become garbage.
- **Check at commit time.** `mesh.ts` checks again: the node with that key must exist in the current tree, be unbuilt, and use the current grid resolution. If not, the result goes to `reject()`.
- **Finished but unwanted.** Results that become unwanted before commit are released in `update()`.
- **World switch.** A world switch disposes the old tiles. That bumps the epoch, terminates its workers and clears every queue. The new world gets a new scheduler.
- **Worker failure.**
  - A crash, error event or timeout makes `WorkerManager` mark the worker failed.
  - The patch is re-queued, up to `maxFailures` attempts, and the worker restarts through `recover()` with a new generation.
  - After 3 consecutive failures the scheduler falls back to the main thread for the session and logs one console warning. In-flight patches are re-queued for it, and `stats().streaming` reports `mode: 'main'` and `fallbackReason`.

### Main-thread commit budget

These stages are now measured separately:

| Stage | Where | Profiler stage |
|---|---|---|
| A. Generation | worker | `worker.build`; `queue.wait` (request → dispatch); `worker.roundTrip`; `worker.overhead` (round trip − build: postMessage, structured clone, event-loop wait) |
| B. Three.js geometry | main | `commit.apply` |
| C. Scene insertion | main | `latency.buildToSiblingReady`, `latency.siblingReadyToInsert`, `latency.buildToInsert` |
| D. GPU upload | main, at render | `frame.renderWithNewGeometry` (CPU time of the render call, as in OPT.1). **Not** a GPU timing. |

- **Commit budget.** Worker results are committed P0-first: at least one per frame, then more while under `commitBudget` (4 ms) and `commitMax` (32 per frame).
- **Commit wait.** `commit.wait` (result received → committed) is the time a finished result waits for the next frame. It is reported separately from `queue.wait`.

### Main-thread fallback

- **When it applies:**
  - no worker factory (Node, tests);
  - `count 0` (`?terrainWorkers=0`);
  - `Worker` missing or throwing at spawn;
  - repeated failure.
- **How it works.** The scheduler runs in `main` mode. `select()` calls `scheduler.drain(budget)`, which builds the same queue, in the same priority order, with the same pure builder. Each call does at least one build, then continues while under the frame budget, as OPT.1 did.
- **Output.** Same bytes (proven below).
- **Diagnostics.** A console warning when it activates; `stats().streaming.mode` and `fallbackReason` report it.

### Deviations from the plan

- **Props stay on the main thread.** `flora.within` and the instance matrices are not in the worker. This keeps the byte gate focused on terrain geometry. As a result, props remain frame-coupled main-thread work; see [limitations](#remaining-limitations).
- **Normals.** The plan allowed a 1e-6 tolerance; instead they are reproduced **exactly**, with no tolerance.
- **One worker message per patch.** There is no separate `init` message: each request carries seed, geography and radius, and the worker caches relief per (seed, geography).
- **Worker pool size.** The plan proposed `clamp(cores − 2, 1, 4)`. The default is now 1 on mobile profiles and `min(2, cores − 1)` elsewhere, because the worker-count measurements below show no gain from more workers.
- **Two additions not in the plan:** P3 prediction and the P0 sibling rule.

## Determinism: byte-identical gate

| Comparison | How | Coverage | Result |
|---|---|---|---|
| A. OPT.1 builder | `tests/fixtures/terrain-reference.json.gz` (commit `e7a27f5`), written by `scripts/terrain-reference.mjs --write` from the **unmodified** OPT.1 `mesh.ts`, before any OPT.2 source change | 5,628 patches: legacy and natural; R 32/128/512; res 16/24 (plus the res 32/48 legacy roots); all 6 faces, a seam (1, 1, 0.05), a corner (1, 1, 1); depths 0–4; 5,095 with water | reference |
| B. Pure builder | `--check`, and `tests/terrain-workers.test.ts` | all 5,628 (script); 508 sampled (test) | **0 mismatches** |
| C. Worker output | real Node worker threads (`scripts/terrain-port.mjs`) through `PatchScheduler` and `WorkerManager`, buffers transferred | 85 sampled; plus `terrainTiles` with 2 workers, displayed patches against the inline instance | **0 mismatches** |
| D. Main-thread fallback | `--check` through the refactored `terrainTiles()` (no workers), including the bounding sphere | all 5,628 | **0 mismatches** |

- **Exact bytes.** The comparison is SHA-256 over the exact bytes of: positions, normals, colours, splatA, splatB, indices, water positions, water normals, water colours, water info, water indices. It also covers vertex and index counts and the bounding sphere (centre and radius).
- **No tolerance.** No floating-point tolerance is used, and the reference was not regenerated.
- **Browser worker.** The browser worker runs the same module code. Its output was checked indirectly: the converged screenshots with and without workers are compared in [visual validation](#visual-validation). It was not checked byte for byte.
- **Headless structure.** Across the 54-run matrix (`opt2/data/headless-after-inline.json.gz`), shown, built and triangle counts are identical to OPT.1 in **486 of 486** view comparisons.

## Performance results

### Environment

| | |
|---|---|
| CPU | Intel Core i7-8650U (4 cores / 8 threads, frequency scaling active), 15 GiB RAM |
| OS | Debian 13, Linux 6.12 |
| Node | v24.24.0 |
| Browser | Chromium 161.0.8219.4 headless, `--enable-unsafe-swiftshader --use-angle=swiftshader` |
| GPU | **SwiftShader** (ANGLE Vulkan, Subzero): software. **PHYSICAL GPU: NOT TESTED** |
| Seed / views | 73; the same views and scripts as OPT.1 |

**Before vs after on the same machine and day.**

- **Before** is the OPT.1 commit `3ec2537`, built in a separate worktree and served on port 4174.
- **After** is OPT.2, served on port 4173.
- **Discarded data.** The discarded OPT.1 dataset with frame intervals capped at 100 ms is not used.

### 1. Generation throughput (headless, frame-rate independence)

- **Method.** `bench-terrain.mjs` with natural R 32/512, LOD low/high, ground view, 3 cold runs each. `--frame-ms F` waits F ms between `select()` calls, simulating a render loop.
- **What is reported.** Ground-view convergence. Each cell shows wall time, then the number of `select()` calls ("frames"); every value is a median, n = 3 per LOD/radius, ranges over the 4 combinations.

| Frame interval | Main thread (OPT.1 scheduling) | 1 worker | 2 workers | 4 workers |
|---|---|---|---|---|
| 16 ms | 1.3–2.1 s · 54–73 frames | 0.49–0.83 s · 30–50 | 0.42–0.60 s · 26–36 | 0.51–0.75 s · 30–43 |
| 100 ms | 7.4–12.6 s · 68–108 | 0.62–0.82 s · 7–9 | 0.52–0.72 s · 6–8 | 0.62–0.84 s · 7–9 |
| 400 ms | 28.2–37.5 s · 70–92 | 1.6–2.0 s · 5–6 | 1.6–2.0 s · 5–6 | 2.0–2.4 s · 6–7 |

- **Worst `select()` call** (max per run): 11–31 ms on the main thread; 3.5–6.6 ms with workers. With workers, `select()` is the commit budget (4 ms) plus planning.
- **Build time per patch:** 2.2–5.0 ms in a worker (1–2 workers); 5–10 ms with 4 workers (CPU contention).
- **Main-thread builder, `budget: Infinity`** (54 cold runs, ground view, `build.total` median): 1.7–4.3 ms against 2.0–4.8 ms for OPT.1, about 10–17 % faster. The cause is no `Vector3`/`Color` objects and no oversized `subarray` buffers.

### 2. Visible terrain convergence (browser, SwiftShader)

- **Method.** `profile-terrain-browser.py` with 6 scenarios × 3 fresh contexts per build. "Converged" is the first 250 ms poll after which no wanted patch was pending for 1.5 s.
- **Columns.** Converged time is a median with its range. Request→first frame: "first" is the fastest single patch and "p50"/"max" are per run, taken as the median and the maximum over runs. All runs converged within 150 s, and **all 72 browser runs (18 OPT.1, 54 OPT.2) had 0 page errors**.

| Scenario | View | OPT.1 | OPT.2 `terrainWorkers=0` | OPT.2 default workers |
|---|---|---|---|---|
| legacy R32 DESKTOP_HIGH | regional | 53.0 s [48.5–55.8] | 24.8 s | **6.2 s** [4.2–6.5] |
| | ground | 19.1 s | 13.8 s | **4.6 s** |
| | revisit | 10.3 s | 10.1 s | **5.7 s** |
| natural R32 DESKTOP_HIGH | regional | 52.7 s | 32.4 s | **4.7 s** |
| | ground | 18.1 s | 15.5 s | **3.5 s** |
| | revisit | 11.1 s | 11.0 s | **6.1 s** |
| natural R128 DESKTOP_HIGH | regional | 42.1 s | 31.1 s | **4.4 s** |
| | ground | 24.2 s | 21.8 s | **2.8 s** |
| | revisit | 16.3 s | 13.5 s | **4.8 s** |
| natural R512 DESKTOP_HIGH | regional | 41.8 s | 32.7 s | **5.1 s** |
| | ground | 21.6 s | 19.0 s | **3.1 s** |
| | revisit | 18.0 s | 15.8 s | **4.0 s** |
| legacy R32 LOW_MOBILE | regional | 13.5 s | 4.7 s | **1.1 s** |
| | ground | 3.3 s | 1.7 s | **0.6 s** |
| natural R32 LOW_MOBILE | regional | 14.2 s | 5.7 s | **1.1 s** |
| | ground | 3.4 s | 1.9 s | **0.5 s** |

**Request → first rendered frame per patch, median over runs of each run's median and max** (DESKTOP_HIGH, regional and ground):

| | OPT.1 | OPT.2 default workers |
|---|---|---|
| median | 9.9–24.1 s | 0.6–2.1 s |
| max | 40.4–62.2 s | 1.2–2.7 s (revisit up to 6.6 s) |

- **`terrainWorkers=0`.** The fallback is already faster than OPT.1, because P0 sibling scheduling raises the order in which patches complete groups. It is still frame-coupled.
- **Revisit.** The revisit includes patches evicted while away. With workers, the max of up to 6.6 s comes from patches that were requested and cached while the camera was elsewhere.

**Sibling completion** (natural R32 DESKTOP_HIGH, regional view, run 0):

| | OPT.1 | OPT.2 `terrainWorkers=0` | OPT.2 default |
|---|---|---|---|
| build → insert (median) | 14.6 s | 6.0 s | 0.40 s |
| build → sibling ready (median) | not instrumented | 0.90 s | 0.018 s |
| sibling ready → insert (median) | not instrumented | 4.1 s | 0.38 s |
| priority mix of committed patches | — | P0 65 · P1 1 · P2 27 | P0 90 · P2 2 · P3 30 |

- **Sibling wait.** With workers, the wait between siblings almost disappears (18 ms).
- **Remaining wait.** What remains is mostly the wait for the next frame, `commit.wait`, median 0.37 s, which is about one SwiftShader frame.

### 3. Rendering responsiveness (main thread)

**During streaming** (same matrix, per view):

| Metric | OPT.1 | OPT.2 default |
|---|---|---|
| `frame.select` max | 19–36 ms | 14–47 ms |
| `commit.apply` per patch | — (part of build) | median 0.1 ms, max 2.1 ms |
| `commit.frame` per frame | — | max 4.1 ms (budget 4 ms + 1 patch) |
| main-thread patch builds | 30–93 per view | **0** (worker mode; only the 6 roots at start) |
| long tasks, regional (sum) | 745–912 ms | 796–1,026 ms (the shader-compile task, see below) |
| event-loop lag, median | 0.1 ms | 0.1 ms |
| frame interval, median during the view | 150–483 ms | 433–1,250 ms |

- **Why the in-view frame interval is higher.** With workers the view window is only the 3–6 s of heavy streaming: new geometry, props and SwiftShader uploads. OPT.1's window also contains its slow steady tail. The figure is not comparable on its own.
- **Steady state.** A separate steady-state measurement was taken: converge, wait 2 s, then record 10 s (`opt2/data/browser-steady.json`, 3 runs each).

| Steady state, natural R32 | OPT.1 | OPT.2 w0 | OPT.2 default |
|---|---|---|---|
| DESKTOP_HIGH regional, frame interval median | 933–1,850 ms | 900–917 ms | 917 ms |
| DESKTOP_HIGH ground, median / p95 | 333 / 350–650 ms | 333 / 350–650 ms | 350–400 / 1,300 ms |
| LOW_MOBILE regional, median | 167 ms | 167 ms | 167 ms |
| LOW_MOBILE ground, median | 100 ms | 100 ms | 100 ms |

- **What the steady-state numbers show.**
  - With equal work, steady-state frame time is unchanged.
  - The remaining difference (DESKTOP_HIGH ground p95, and `select` about 9 ms in the regional steady window) is **prop placement still catching up** after the terrain converged. It was confirmed by instrumenting `buildProps`: about 3 props per frame on newly visible patches, with no churn and no repeated rebuilds.
  - In OPT.1 that work was interleaved with the slow terrain builds.
- **Completion times.** These are measured separately (`opt2/data/browser-completion.json`, 3 runs, 1 s polling). Each cell gives terrain converged → terrain and props complete.

| natural R32 | OPT.1 | OPT.2 w0 | OPT.2 default |
|---|---|---|---|
| DESKTOP_HIGH regional | 59.6 → 59.6 s | 33.5 → 52.1 s | 9.2 → 25.0 s |
| DESKTOP_HIGH ground | 20.7 → 22.6 s | 16.7 → 19.3 s | 7.4 → 13.9 s |
| LOW_MOBILE regional | 17.0 → 18.4 s | 6.4 → 14.1 s | 2.7 → 10.1 s |
| LOW_MOBILE ground | 4.0 → 5.3 s | 2.9 → 5.3 s | 1.4 → 4.2 s |

  With 1 s polling and profile resets, these are coarser and slower than the matrix figures above.

**Conclusion.**

- Generation throughput and visible terrain convergence improve greatly.
- Main-thread blocking per call is not reduced, because props dominate it.
- Steady-state rendering is unchanged.
- Full scene completion (with props) improves 1.3–2.4×.

### 4. SwiftShader CPU contention: worker count

natural R32, 3 runs each (`opt2/data/browser-workers.json.gz`):

| Workers | DESKTOP_HIGH regional / ground converged | worker build median | `frame.select` max | LOW_MOBILE regional / ground |
|---|---|---|---|---|
| 1 | 6.5 / 3.7 s | 8.0–8.7 ms | 15–36 ms | 1.2 / 0.5 s |
| 2 | 5.4 / 2.7 s | 8.3–12.5 ms | 20–29 ms | 1.2 / 0.6 s |
| 4 | 5.3 / 2.7 s | 11.6–16.2 ms | 18–47 ms | 1.1 / 0.5 s |

- **Contention.** Workers compete with the SwiftShader rasteriser for CPU: a patch takes 2–5 ms in Node and 8–16 ms in a browser worker here.
- **More is not better.** Beyond 2 workers convergence does not improve, while per-patch time and main-thread outliers grow. The conservative default is kept.
- **Utilisation.** Busy share since start was 5–10 % in the browser matrix: the workers are mostly idle and wait for the next frame's wanted set.

### 5. Memory

| | OPT.1 | OPT.2 |
|---|---|---|
| Node, peak terrain CPU bytes (54 runs) | 15.6 MB median [7.0–22.1] | 14.8 MB [6.5–21.0] |
| Node, live over load/unload cycles | 6.2 MB median | 5.9 MB |
| Node, live bytes after dispose | 0 | 0 |
| Browser, natural R32 DESKTOP_HIGH regional: live terrain bytes | 8.1 MB | 10.4 MB (default) / 7.8 MB (w0) |
| Browser, the same: renderer geometries | 129 | 200 (default) / 114 (w0) |
| Browser, the same: main JS heap | 16.3 MB | 20.7 MB / 19.6 MB |

- **Exact buffers.** They save about 5 % of CPU bytes.
- **Higher live bytes with workers.** P3 predictions keep up to `min(16, cache)` extra patches. Worker mode also tends to keep more patches built at once, because it converges faster.
- **Bounds.**
  - The queue is bounded at 256 entries.
  - In flight: at most 1 per worker.
  - Results awaiting commit: at most the wanted set.
  - Hidden-patch cache: unchanged, 24 or 64 patches.
- **Worker heap: NOT MEASURED in the browser.** `performance.memory` covers only the main thread. Each worker holds its own relief cache; OPT.1 measured about 4 MB per relief and geography in Node.

### 6. Shader compilation (separate from terrain)

- **Unchanged finding.** One long task per session at first render with new programs: 0.55–1.0 s on DESKTOP_HIGH and about 0.2–0.3 s on LOW_MOBILE. It is measured as `frame.renderWithNewProgram`, the CPU time of the render call, not a GPU timing.
- **Not terrain generation.** It occurs with and without workers and is counted in the long-task sums above.
- **Not changed in OPT.2.** Shader warm-up (`renderer.compileAsync` before the first terrain frame, or a progressive material warm-up) remains a separate optimisation for OPT.3.

## Visual validation

- **Method.** `scripts/check-terrain-visual.py` with `WORLD=natural RADIUS=32 QUALITY=DESKTOP_HIGH CONVERGE=1 SETTLE_MS=3000`, once with the default workers and once with `EXTRA_QUERY=&terrainWorkers=0`, on the production preview.
- **Views (22 screenshots per run).** Before each shot the script waits until no patch has been pending for 1 s.
  - orbits;
  - landmark ground views: coast, pass, river, bridge, forest, ridge;
  - the NPC-scale view and the NPC running;
  - a descent/ascent sequence repeated twice, which exercises eviction and reload.
- **Results.**
  - 0 page errors in both runs.
  - Both runs end with 0 pending.
  - Worker run: 532 builds, 462 evicted, 47 stale results rejected, mode `workers`.
  - Fallback run: 360 builds, 290 evicted, mode `main`.
- **Images.** Contact sheets: [workers](opt2/visual/workers-default.webp) and [fallback](opt2/visual/workers-0-fallback.webp).
  - The terrain shape, coast and riverbanks, and materials are the same.
  - GLB trees and rocks and the skinned NPC are visible and correctly placed in both.
  - No holes, cracks or stale patches were seen at any view.
- **Pixel differences** between the two runs (`opt2/visual/descent-2-workers-vs-fallback-diff.webp`) do not come from terrain:
  - camera smoothing and NPC position (the script runs the simulation briefly, so the ticks differ);
  - animated water;
  - props still being placed in the fallback run at capture time. Its convergence check covers terrain patches only.
- **Hole-free coverage.** Also asserted in tests on every frame, through camera moves with real worker threads: the shown patch areas tile every face exactly.

These are SwiftShader screenshots: rendering quality on a physical GPU was not checked here.

## Regression tests

Node 24.24.0. Logs are in `opt2/after/` and `opt2/baseline/`; `*.log` files are git-ignored, and the summaries are committed.

| Command | Before (OPT.1 head) | After | Time after |
|---|---|---|---|
| `npm run typecheck` | PASS | PASS | 3.0 s |
| `npm test` | PASS, 185/185, 22 files | **PASS, 198/198, 23 files** (+13 `terrain-workers.test.ts`) | 14.6 s |
| `npm run build` | PASS | PASS (emits a 26.7 KB `terrain-worker` chunk, no Three.js) | 5.2 s |
| `npm run test:host-cli` | PASS | PASS | 6.2 s |
| `npm run assets:validate` | PASS | PASS | 0.5 s |
| `npm run test:host` (Dedicated Host + security) | — | PASS | 32.9 s |
| `npm run test:ecology-host` | — | PASS | 36.8 s |
| `npm run eval:terrain` | — | PASS; route output **identical** to the authority-phase log | 1.8 s |
| `npm run check:world -- runs/host-8790/transfer.json` | — | PASS; restores at tick 768, same session | 0.6 s |
| `node scripts/terrain-reference.mjs --check …` | — | PASS: 5,628 + 5,628 compared, 0 failures | 43.5 s |
| `node --expose-gc scripts/bench-terrain.mjs --runs 3` | PASS (253 s) | PASS; 0 structural differences | ≈ 4.5 min |

Scenarios covered by `tests/terrain-workers.test.ts`:

| Scenario | Covered by |
|---|---|
| Worker initialisation | `ping` readiness before dispatch |
| Worker failure | port `failed` |
| Worker restart | `recover()` generation 2 |
| Main-thread fallback | after repeated crashes, and without a factory |
| Priority ordering | P0 > P1 > P2 > P3, distance, arrival |
| Sibling priority | P0 dispatched first |
| Duplicate request prevention | — |
| Stale result rejection | camera move; world switch / epoch |
| Camera movement | real threads, mid-stream moves |
| World switching | dispose, then a new world with a different geography and radius |
| Cache eviction | bounded `cached` / `predicted` |
| Buffer disposal | live bytes 0 |
| Byte-identical geometry | — |

Checkpoint restoration and the Dedicated Host are covered by `check:world`, `test:host` and `test:ecology-host`.

**Preserved and unchanged:**

- NPC identity and memory;
- authoritative physics (`relief-1`, `trunks-1`, `cells-1`);
- geography versions;
- resource identities;
- checkpoint schemas (`Planet.version` 2).

No checkpoint, host or simulation file was modified.

## Acceptance criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Generation independent of rendered frame count | **PASS** | Frame-interval matrix: 5–7 frames at 400 ms vs 70–92 |
| 2 | Event-driven dispatch | **PASS** | Completion → `pump()`; test "dispatches … event-driven" |
| 3 | Pure patch builder | **PASS** | `patch-build.ts`; 5,628 patches byte-identical |
| 4 | Worker generation | **PASS** | Browser matrix (mode `workers`, 0 main-thread builds); Node threads |
| 5 | Transferable buffers | **PASS** | `transfers()` lists all 11 patch buffers. Test "transfers every geometry buffer without copying": after `postMessage` the sender's arrays have `byteLength` 0, and the received bytes are identical. |
| 6 | Priority scheduling | **PASS** | Tests; priority counters in the browser |
| 7 | Sibling completion prioritised | **PASS** | P0 rule; build → sibling-ready median 0.90 s → 0.018 s |
| 8 | Stale results rejected | **PASS** | Tests; 47 stale rejected in the visual run, none shown |
| 9 | Main-thread commits bounded | **PASS** | `commit.frame` max 4.1 ms; `commitMax` 32 |
| 10 | Main-thread fallback | **PASS** | `?terrainWorkers=0` and crash tests; byte-identical |
| 11 | Byte-identical to the original builder | **PASS** | A = B = C = D, SHA-256, no tolerance |
| 12 | No new holes or cracks | **PASS** | Per-frame coverage tests; 22 + 22 screenshots |
| 13 | Main-thread blocking reduced in representative cases | **PARTIAL** | Terrain builds removed from the main thread (0 vs 30–93 per view); headless max `select()` 11–31 → 3.5–6.6 ms. In the browser, `frame.select` max (14–47 ms) and long tasks are **not** reduced: props and shader compilation dominate. |
| 14 | Benchmarked against OPT.1 | **PASS** | Same machine and day; 18 OPT.1 + 54 OPT.2 browser runs; headless matrix |
| 15 | Regression tests pass | **PASS** | Table above |
| 16 | Dedicated Host compatible | **PASS** | `test:host`, `test:ecology-host`, `test:host-cli`, `check:world` |
| 17 | Documentation | **PASS** | This report; TEST_PLAN, ARCHITECTURE, CHANGELOG, plan status |
| 18 | Browser visual tests pass | **PASS (SwiftShader)** | Visual validation above |
| — | Physical GPU | **NOT TESTED** | No hardware GPU available |

**OPT.2 is not marked fully complete.**

- Criterion 13 is partial in the browser.
- No physical GPU was tested.

## Remaining limitations

1. **Props are frame-coupled main-thread work.** `flora.within`, instance matrices and `InstancedMesh` creation run under the frame budget. They now finish after the terrain, and they dominate `frame.select` peaks and full-scene completion. This is the next candidate: move flora queries and matrix packing to the terrain worker.
2. **Shader compilation is unchanged.** One long task of 0.55–1.0 s on DESKTOP_HIGH and about 0.2–0.3 s on LOW_MOBILE. It needs a separate warm-up step.
3. **Commit waits for a frame.** Finished results wait for the next `select()` (median 0.37 s per SwiftShader frame). Visibility is inherently frame-paced; only generation is decoupled.
4. **SwiftShader only.**
   - The workers compete with the software rasteriser: 8–16 ms per patch in the browser against 2–5 ms in Node.
   - **PHYSICAL GPU: NOT TESTED.**
   - Not tested: Android, iPhone, LAN clients, Firefox, Safari.
   - Results must not be read as hardware-GPU performance.
5. **Worker memory: NOT MEASURED in the browser.** Each worker keeps its own relief cache (about 4 MB in Node).
6. **Prediction costs memory.** P3 adds up to `min(16, cache)` kept patches, about 2 MB at res 24. Prediction hits are counted (`predict.used`); their benefit was not isolated in a separate benchmark.
7. **Roots and the legacy single-level mode build on the main thread.** That is 6 patches at start-up (about 30–50 ms).
8. **Browser worker output was not checked byte for byte.** The same module was checked in Node worker threads, and the screenshots match.
9. **Measurement limits.**
   - Run-to-run variation from CPU frequency scaling.
   - 3 runs per configuration.
   - The completion-time probe uses 1 s polling.
   - `worker.overhead` (round trip minus build) mixes postMessage, structured clone and event-loop wait. It is not a pure transfer time.
10. **LOD depth does not scale with radius.** This is the OPT.1 finding and was not addressed, by design.

## Reproduction

```bash
export PATH=$HOME/.nvm/versions/node/v24.24.0/bin:$PATH   # Node 24

# Byte gate (≈ 45 s). Never use --write on the committed reference.
node scripts/terrain-reference.mjs --check tests/fixtures/terrain-reference.json.gz

# Headless: main-thread path, same matrix as OPT.1 (≈ 4.5 min)
node --expose-gc scripts/bench-terrain.mjs --runs 3 --out after.json
# Headless: frame-rate independence (≈ 25 min for all)
for f in 16 100 400; do for w in 0 1 2 4; do
  node --expose-gc scripts/bench-terrain.mjs --runs 3 --worlds natural --radii 32,512 \
    --lods low,high --views ground --cycles 0 --workers $w --frame-ms $f --out frames-f$f-w$w.json
done; done

# Browser: OPT.1 build in a worktree (port 4174) and OPT.2 (port 4173)
git worktree add --detach ../opt1 3ec2537 && ln -s "$PWD/node_modules" ../opt1/node_modules
(cd ../opt1 && npm run build && npx vite preview --port 4174 --strictPort &)
npm run build && npx vite preview --port 4173 --strictPort &
PREVIEW_URL=http://localhost:4174/ RUNS=3 CONVERGE_S=150 OUT=before python scripts/profile-terrain-browser.py
PREVIEW_URL=http://localhost:4173/ RUNS=3 CONVERGE_S=150 WORKERS=default,0 OUT=after python scripts/profile-terrain-browser.py
PREVIEW_URL=http://localhost:4173/ RUNS=3 CONVERGE_S=150 WORKERS=1,2,4 \
  SCENARIOS=natural:32:LOW_MOBILE,natural:32:DESKTOP_HIGH OUT=workers python scripts/profile-terrain-browser.py

# Visual validation, converged views, with and without workers
CONVERGE=1 SETTLE_MS=3000 WORLD=natural QUALITY=DESKTOP_HIGH SCREENSHOT_DIR=vis python scripts/check-terrain-visual.py
CONVERGE=1 SETTLE_MS=3000 WORLD=natural QUALITY=DESKTOP_HIGH EXTRA_QUERY='&terrainWorkers=0' SCREENSHOT_DIR=vis0 \
  python scripts/check-terrain-visual.py

# Interactive: /?PHASE_12A1R_REALISTIC_PLANET_DEMO&profile=terrain&world=natural&terrainWorkers=2
#   __origins.terrain().streaming, __origins.profile()
```

- **Raw results** are in `opt2/data/`.
- **Steady-state and completion probes.** `browser-steady.json` and `browser-completion.json` came from two ad-hoc probe scripts using the same views. They are not part of the repository; their method is described in [Rendering responsiveness](#3-rendering-responsiveness-main-thread).
- **npm scripts.** No npm script was added.
