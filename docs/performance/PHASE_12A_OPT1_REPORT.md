# Phase 12A.1R.2-OPT.1 · Terrain performance profiling report

**Branch:** `feature/phase-12a1r2-opt1-profiling`, based on `feature/phase-12a1r2-terrain` at `bb9a98a`.

**Scope.** This phase adds instrumentation and measurement only.
- No terrain algorithm, LOD rule, authority, physics or NPC code was changed.
- Worker streaming and geomorphing are **not** implemented. OPT.2 is planned but not started.
- Phase 12A.2 has not started, and the 12A.1R.2 gate remains open.

**Related documents:**
- [Profiling architecture and patch lifecycle](TERRAIN_PROFILING.md)
- [Benchmarks with all tables](TERRAIN_BENCHMARKS.md)
- [OPT.2 plan](OPT2_IMPLEMENTATION_PLAN.md)
- [Raw data](data/)

## Summary

1. **The 59–81 s latency is not the cost of building a patch.** It is the queue wait of a single patch while frames rendered by SwiftShader take 0.35–0.47 s (median) to 2.4 s (p95). The streaming queue builds only about 1–2 patches per rendered frame, so throughput follows the frame rate. During streaming the main thread is idle 91–96 % of the time.
2. **A patch takes 2–5 ms of CPU** in Node, or 4–12 ms in the browser while competing with SwiftShader. Of that, 68–83 % is relief sampling, and `noise()` is the hottest function.
3. **Shader compilation causes the largest main-thread stall:** a single 0.75–1.2 s long task on DESKTOP_HIGH, and 0.2–0.24 s on LOW_MOBILE, when scenery materials first render.
4. **Patch latency also includes a sibling wait.** A built patch is shown only when all four siblings are built. In the regional view this wait is 1.9–14.6 s (median).
5. **Memory is bounded.** No leak was found. Live terrain buffers stay flat across 6 load/unload cycles, and process ArrayBuffers return to baseline after dispose.
6. **Radius does not change the cost per patch.** It does change terrain resolution: the maximum quadtree depth is fixed, so vertex spacing grows linearly with radius.

## Baseline and regression tests

Commands were run with Node v24.24.0. Logs: [`baseline/`](baseline/) and [`after/`](after/).

| Command | Baseline (before instrumentation) | After OPT.1 |
|---|---|---|
| `npm run typecheck` | PASS, exit 0, 2.8 s, 0 warnings | PASS, exit 0, 2.8 s |
| `npm test` | PASS, 181/181 tests, 21 files, 6.9 s | PASS, **185/185** (+4 profiler tests), 22 files, 7.1 s |
| `npm run build` | PASS, 4.8 s | PASS, 4.8 s |
| `npm run test:host-cli` | PASS, 6.3 s | PASS, 6.1 s |
| `npm run assets:validate` | PASS: 16 assets, 48 files, 5,544,632 bytes | PASS, identical output (only the validator's own RSS differs) |
| `npm run test:host` | NOT RUN in baseline (run in the previous phase) | PASS, 32.6 s |
| `npm run test:ecology-host` | NOT RUN in baseline | PASS, 37.0 s |
| `npm run eval:terrain` | reference: `docs/phase-12a1r2/authority/eval-terrain.log` | PASS, **identical** to the reference |
| `npm run check:world -- runs/host-8790/transfer.json` | — | PASS, restores at tick 768 |

**Behaviour preservation.**
- Only presentation files changed: `src/biosphere/mesh.ts`, `src/planet/render.ts` and `src/biosphere/embodied-demo.ts`, plus the new `src/biosphere/terrain-profiler.ts`.
- `tests/terrain-profiler.test.ts` proves byte-identical geometry, and identical shown, built and triangle counts, with the profiler on and off, for both legacy and natural worlds.
- Seeds, terrain, authoritative physics, checkpoints and NPC behaviour are unchanged. The evidence is the identical `eval:terrain` output, the host suites passing, and the checkpoint restoring.

## Benchmark environment

| Item | Value |
|---|---|
| Hardware | Laptop, Intel Core i7-8650U (4 cores / 8 threads, 1.9 GHz base), 15 GiB RAM |
| GPU renderer | **SwiftShader** (ANGLE, Vulkan 1.3 software device). No physical GPU was used; the physical GPU model is UNKNOWN. |
| Browser | Chromium 161.0.8219.4 (Playwright, headless) |
| Node.js | v24.24.0 |
| OS | Debian GNU/Linux 13, Linux 6.12.122 |
| Seed | 73 |
| Radii | 32, 128, 512 |
| LOD | low (res 16, depth 3), high (res 24, depth 4), and a synthetic medium tier (res 24, depth 3) for headless runs only |
| Runs | headless: 5 cold processes per scenario (90 runs). Browser: 3 fresh contexts per scenario (18 runs). CPU profile: 1 per quality. Dispose cycles: 3 per scenario. |

## Patch generation timings

These figures summarise the full tables in [TERRAIN_BENCHMARKS.md](TERRAIN_BENCHMARKS.md).

| Measurement | Legacy | Natural |
|---|---|---|
| Cold init (relief, geography, flora and 6 root patches), Node | 188–213 ms | 261–304 ms |
| Warm init (same seed, caches warm), Node | 15–32 ms | 20–49 ms |
| Patch build, res 16, Node median | 2.0 ms | 2.6 ms |
| Patch build, res 24, Node median (p95) | 3.5–3.9 ms (≤ 6.6) | 4.9–5.2 ms (≤ 9.1) |
| Patch build, res 24, browser median | 8.3–9.8 ms | 10.2–12.1 ms |
| Relief sample cost | 4.2–5.0 µs | 6.7–7.3 µs |
| Build share: sample / material / water / normals / other | 68–72 / 11–12 / 10–11 / 3 / 4–6 % | 79–83 / 7–8 / 5–7 / 2 / 3–4 % |
| `flora.within` per props job, browser (cold → warm) | 7.4 → 0.2 ms (LOW_MOBILE) | 7.3–8.5 → 0.2 ms (LOW_MOBILE) |
| Instancing per props job, browser | 0.1–0.3 ms | 0.1–0.3 ms |
| GLB library load (46 files, 4.4 MB) | 211–214 ms | 214–238 ms |
| `render()` CPU when new geometry is uploaded (not GPU time) | 3.0–9.5 ms | 2.4–7.9 ms |
| `release()` per evicted patch, CPU | ≈ 1 µs | ≈ 1 µs |
| GPU upload and GPU execution | NOT MEASURED | NOT MEASURED |

**Radius.** The per-patch cost does not change with radius. Ground views at R = 128 and 512 build more patches (56 instead of 31 in the browser), because the eye is closer to the surface in planet units, so convergence takes longer: 24–26 s instead of 21–22 s on DESKTOP_HIGH.

The fixed quadtree depth means vertex spacing near the face centres is about `0.0052 R` for the high tier and `0.0156 R` for the low tier:

| Tier | R = 32 | R = 128 | R = 512 |
|---|---|---|---|
| high | 0.17 m | 0.67 m | 2.7 m |
| low | 0.5 m | 2.0 m | 8.0 m |

This is a quality-scaling gap, not a performance problem.

## Main-thread analysis

- **Busy time is small.** While streaming, `select()` plus `render()` keeps the main thread busy for 2.4 s out of a 43–56 s regional convergence on DESKTOP_HIGH, and 1.3–1.4 s out of 16 s on LOW_MOBILE. The V8 profile shows 91–96 % idle.
- **Per-frame block from `select()`.** In the browser it takes a median of 6–12 ms and a maximum of 26–46 ms. In Node the median is 10–12 ms for the 8 ms budget, and 6 ms for the 5 ms budget.
  - The budget is checked only before a job starts (`mesh.ts`, `selectInner` job loop), so one build always overshoots it.
  - Each patch build runs as one synchronous loop in `build()` (`src/biosphere/mesh.ts`): sampling → index → skirts → `computeVertexNormals` → colour and splat loop → water.
- **Long tasks.**
  - The only recurring long task is shader program creation when GLB scenery first renders in the regional view. It takes 0.75–1.2 s on DESKTOP_HIGH and 0.2–0.24 s on LOW_MOBILE, and occurs once per session.
  - The CPU profile attributes it to `getProgramInfoLog` / `getShaderInfoLog`, the synchronous status checks in Three's `WebGLProgram`.
  - The ground views show at most one 53 ms task.
- **Event-loop lag** has a p95 of 2–11 ms during streaming.
- **Unattributed stall.** The first view after load (orbital) shows a single 0.5–1.6 s lag with no long-task entry, and V8 reports idle. This stall happens outside JavaScript, probably in GPU-process or compositor work, but it is **not attributed**.
- **Input.** Synthetic pointer moves saw a delay of at most 235 ms, during that startup window only. During streaming no input event exceeded 16 ms. This is synthetic input; real devices are NOT MEASURED.
- **Hot functions** (V8 self time, natural DESKTOP_HIGH regional):

  | Function | Location | Self time |
  |---|---|---|
  | `getProgramInfoLog` | shader compile | 487 ms |
  | `getShaderInfoLog` | shader compile | 367 ms |
  | `noise` | `relief-noise.ts:26` | 287 ms |
  | `sample` | `relief.ts:130` | 201 ms |
  | `build` | `mesh.ts:228` | 78 ms |
  | `locate` | `terrain.ts:27` | 66 ms |
  | `fieldAt` | `geography.ts:64` | 48 ms |

  GC is ≤ 0.3 % of every span.
- **Allocations** (moderate, confirmed in code):
  - one `samples[]` object per vertex;
  - `number[]` index arrays converted by Three;
  - a `T.Vector3` per skirt and water vertex;
  - oversized backing buffers kept alive by `subarray`.

## SwiftShader findings

The original figure is the statement "59–81 s request to ready" in `PHASE_12A1R2_AUTHORITY_MIGRATION.md`, measured with `scripts/check-terrain-visual.py`.

1. **What was timed?** `tiles.stats().lastLatencyMs`: the time from the first moment a patch entered the pending set until its build started and finished, for **the most recently built patch only**. It did not include sibling wait, upload or display.
2. **A single patch or a whole scene?** A single patch, but one that had waited while the script moved through several viewpoints at roughly 6–7 s each. That is why the value rose view by view, up to 59.1 s at `10-ridge-scree` and 81.0 s at `11-npc-scale` in `metrics-natural-DESKTOP_HIGH-32.json`.
3. **Software rendering?** Yes. The GPU was SwiftShader (ANGLE/Vulkan).
4. **Cold or warm cache?** Mixed. It ran mid-session: relief and the GLB library were warm, and patches were partly cached.
5. **Radius and LOD?** R = 32, DESKTOP_HIGH (res 24, depth 4, budget 8 ms, cache 64).
6. **Asset loading included?** No. The library had loaded before (about 210 ms), but props jobs share the same per-frame job slots.
7. **Shader compilation included?** Not in the build time, but compile stalls of up to 1.2 s happened in the same frames and delayed the queue.
8. **Main thread blocked?** Only briefly: 6–12 ms per frame from `select()`, plus the one shader-compile stall. Throughput was limited by frames that took 0.35–2.4 s in SwiftShader rasterisation, while JavaScript was 91–96 % idle.
9. **Memory pressure?** No. The JS heap stayed at 16–18 MB and geometries stayed at 207–225 after evictions.
10. **Reproducible?** Yes. Fresh runs give request→first-frame maxima of 52.7–90.6 s and request→build maxima of 39.8–52.7 s on DESKTOP_HIGH, with 18.6–24.8 s for the ground views. The same views on LOW_MOBILE stay under 14.4 s.

**Conclusion.** These numbers come from a software rasteriser, slowed further by a scheduler tied to the frame rate. They are not a measurement of physical GPU performance, and they do not show that patch generation is slow.

## Memory findings

- **No leak.**
  - In Node, live terrain bytes stayed constant over all 6 cycles in every run: 1.31–1.35 MB at low and 6.13–6.48 MB at high, through 708–1,105 evictions.
  - Process `arrayBuffers` returned from 10.3 MB to 1.2 MB after `dispose()`, and stayed at 1.2 MB across 4 more instances.
  - The heap stays at 20.6–22.5 MB.
- **Bounded in the browser.** Evictions of 63–88 occurred on the ground revisit, while geometries stayed at 207–225 and heap at 16–18 MB (DESKTOP_HIGH). Disposal was exercised there too.
- **Per patch.** Uploaded buffers are 84.9 KB at res 24 and 41.3 KB at res 16. Retained CPU buffers are 89.5 KB and 44.4 KB; the 5–7 % difference is the oversized backing that `subarray` keeps alive.
- **Live terrain buffers in the browser.** 8–13 MB on DESKTOP_HIGH and 3.3–4.1 MB on LOW_MOBILE. The GPU buffers are estimated at the same size, because Three keeps the CPU copy after upload. This GPU figure is an estimate and is NOT MEASURED.
- **GLB reuse is confirmed in code.** Each props job creates `InstancedMesh` objects that reference the library's shared part geometry and materials. Only the instance matrices (64 B per instance) are allocated per patch, so there is no duplicated geometry.
- **Textures.** The `renderer.info` texture count grows from 21–22 to 56–68 as GLB LODs first render, and then plateaus on revisit. It is bounded by the 46 library files, so it is not a leak. Texture bytes are NOT MEASURED.
- **Module caches** (relief, geography, flora) add about 4.2 MB of heap after cold init. The flora memo self-clears at 400k entries.
- **Unverified.** GPU memory and texture bytes; behaviour on memory-constrained mobile devices.

## Bottleneck ranking

| Rank | Bottleneck | Evidence | Main-thread impact | Memory | Frequency | Complexity | Expected benefit |
|---|---|---|---|---|---|---|---|
| **P0** | **Streaming throughput tied to the frame rate**: about 1–2 patches per rendered frame | Builds per view divided by frames ≈ 1.0. On SwiftShader DESKTOP_HIGH, frames take 0.35–0.47 s (median), so the 92-patch regional view takes 43–56 s and request→first frame peaks at 53–91 s. The main thread is 91–96 % idle. | Low | — | Every view change, worse on slow GPUs | Medium (worker scheduler, OPT.2) | Very high on slow GPUs: throughput no longer depends on frame rate |
| **P1** | **Synchronous shader compilation** when scenery first renders | Long tasks of 752–1,229 ms (DESKTOP_HIGH) and 200–240 ms (LOW_MOBILE); `getProgramInfoLog` and `getShaderInfoLog` lead the CPU profile | High: one visible freeze | — | Once per session | Low (`renderer.compileAsync` warm-up during library load) | High perceived smoothness |
| **P1** | **Relief sampling cost** | 68–83 % of each build; 6.7–7.3 µs per sample on natural worlds against 4.2–5.0 on legacy; `noise` is the hottest function | Medium: 2–12 ms per build | — | Every patch | Medium: move to workers (OPT.2); noise optimisation later | High, combined with P0 |
| **P1** | **Sibling-coverage wait** before insertion | Build→insert median 1.0–14.6 s on DESKTOP_HIGH and 0.18–3.3 s on LOW_MOBILE | None, but adds latency | — | Every refinement | Low (prioritise blocking siblings) | Medium to high latency reduction |
| **P2** | **Cold `flora.within`** per props job | 7.3–8.5 ms median, 26 ms max (LOW_MOBILE cold), 0.1–0.2 ms warm | Medium, comparable to a build | Memo up to 400k entries | First visits | Low to medium (move to the worker in OPT.2) | Medium |
| **P2** | **`select()` overshoots its budget** | Median 10–12 ms with an 8 ms budget; max 26–46 ms | Medium on fast GPUs (would cost frames at 60 fps) | — | Every streaming frame | Low | Medium |
| **P2** | **Cache churn on revisit** | 49–71 rebuilds on the browser revisit; about 177 rebuilds per headless cycle | Low per frame, adds total work | Bounded | Repeated travel | Low (size the cache to the working set; per-profile budget) | Medium |
| **P2** | **LOD depth does not scale with radius** (quality) | Vertex spacing 0.17 → 2.7 m (high tier) from R = 32 to 512 | — | — | Every R > 32 world | Medium (depth from radius, combined with LOD budgets) | Quality at large radii |
| **P3** | **Unattributed startup stall** | One 0.5–1.6 s event-loop lag in the first view, with no long-task entry and V8 idle | One startup hitch | — | Once | Unknown | Needs investigation |
| **P3** | **Allocation churn and buffer oversizing** | 5–7 % backing overhead; per-vertex objects; GC ≤ 0.3 % | Low | Low | Every patch | Low | Low |
| **P3** | **Water and material passes** | 5–11 % and 7–12 % of a build | Low | — | Every patch | Low | Low |

## Reproduction

```bash
export PATH=$HOME/.nvm/versions/node/v24.24.0/bin:$PATH   # Node 24

# 1. Headless CPU matrix (about 7 min) and dispose cycles
node --expose-gc scripts/bench-terrain.mjs --runs 5 --out docs/performance/data/headless-matrix.json
node --expose-gc scripts/bench-terrain.mjs --runs 3 --radii 32 --lods low,high --out docs/performance/data/headless-cycles.json

# 2. Browser matrix (about 30 min on SwiftShader). Needs Python Playwright with Chromium.
npm run build && npx vite preview --port 4173 --strictPort &
RUNS=3 CONVERGE_S=150 OUT=perf-out python scripts/profile-terrain-browser.py

# 3. CPU profile with readable function names (dev server)
npx vite --port 5174 --strictPort &
PREVIEW_URL=http://localhost:5174/ CPU_PROFILE=1 RUNS=1 \
  SCENARIOS=natural:32:DESKTOP_HIGH,natural:32:LOW_MOBILE python scripts/profile-terrain-browser.py

# 4. Interactive profiling
#    open /?PHASE_12A1R_REALISTIC_PLANET_DEMO&profile=terrain&world=natural&quality=DESKTOP_HIGH
#    then in the console: __origins.profile(), __origins.profileReset()
```

The OPT.1 brief names no npm script for these tools, so none was added. The commands above are the reproduction path.

## Remaining limitations

- **No physical GPU, browser diversity or device runs.** Every browser number comes from SwiftShader on a laptop CPU. GPU timings, GPU memory and texture bytes are NOT MEASURED. Android, iPhone and LAN runs are not done.
- **The CPU profile is a single run** per quality, on the dev server (unbundled). Absolute times differ from the production build, but the ranking agrees with the per-stage profiler.
- **The headless benchmark has no WebGL and no props.** It measures the CPU stages only. The props measurements come from the browser runs.
- **The cause of the startup stall is not attributed.**
- **The browser matrix covers a representative subset**: 6 scenarios, not every combination of world, radius, quality and view. Legacy at R > 32 and the MID_MOBILE and DESKTOP_INTEGRATED profiles were not run in the browser. They share the two terrain tiers that were measured.
- **Laptop frequency scaling was active.** Run-to-run variation is visible in the min–max ranges.
- **Instrumentation caveat.** The interval of the first frame after a pause or a key-skipped frame is included in `frame.interval`. The 100 ms cap of `frameDelta` was found and avoided: the first browser matrix used the capped value and was discarded and re-run.
