# Terrain profiling: architecture, patch lifecycle and instrumentation

Phase 12A.1R.2-OPT.1. This document describes the terrain code at commit `bb9a98a` plus the OPT.1 instrumentation. Measurements are in [TERRAIN_BENCHMARKS.md](TERRAIN_BENCHMARKS.md).

## Module map

| Responsibility | Module | Runs on | Three.js? |
|---|---|---|---|
| Planet generation and ecological cells (legacy fixture) | `src/biosphere/terrain.ts` | anywhere | no |
| Natural geography (`continents-1`), rivers, coast field | `src/biosphere/geography.ts` | anywhere | no |
| Continuous heightfield (`relief(seed, geo).sample(v)`) | `src/biosphere/relief.ts`, `relief-noise.ts` | anywhere | no |
| Authority (kind, depth, collision) | `src/biosphere/authority.ts` | host and browser | no |
| Cube-sphere mapping (`fromFace`, `faceCoordinates`) | `src/biosphere/flora.ts` | anywhere | no |
| Vegetation and rock placement (`flora().within`) | `src/biosphere/flora.ts` | anywhere | no |
| Terrain LOD quadtree, patch build, streaming queue, cache, disposal | `src/biosphere/mesh.ts` `terrainTiles()` | **browser main thread** | yes |
| Terrain and water materials (shaders) | `src/biosphere/mesh.ts` `terrainMaterial` / `waterMaterial` | main thread / GPU | yes |
| GLB loading and part cache | `src/biosphere/library.ts` `loadLibrary()` | main thread (async fetch and parse) | yes |
| GLB instancing per patch | `src/biosphere/mesh.ts` `buildProps()` | main thread | yes |
| Render loop, `select()` call and GPU upload | `src/planet/render.ts` `draw()` | main thread | yes |

**About `src/biosphere/detail.ts`.** The OPT.1 brief names this file, but it no longer exists: it was deleted in `bf00de3` (Phase 12A.1R.2). Its primitive scenery was replaced by `flora.ts` (placement), `library.ts` (GLB) and `buildProps()` in `mesh.ts` (instancing).

## Patch lifecycle

All steps below run on the **browser main thread**. No terrain code uses workers today.

| Stage | Where | What happens | Profiler stage |
|---|---|---|---|
| **Request** | `select()` → `mark()` | A quadtree node is split while `distance < edge × 1.9`, up to the depth limit (3 low, 4 otherwise). A wanted leaf without geometry becomes a `mesh` job. Shown leaves whose props key changed become `props` jobs. | `select.plan`, `queue.jobs`, `queue.pending` |
| **Queue** | `select()` | Jobs are sorted by distance. A job is skipped once more than `budget` ms (5 or 8) have elapsed since the start of this `select()` call, but at least one job always runs. A pending patch keeps its first request time; a patch that is no longer wanted is counted as cancelled. | `select.jobsDone`, `latency.requestToBuild` |
| **Generation: sampling** | `build()` | The patch is a (res + 1)² grid: 17² for res 16, 25² for res 24. For each vertex: `fromFace` → `relief.sample(v)`, which runs geography and continuous fields plus fBm, ridged and warp noise. The result is stored in a per-vertex `samples[]` object array. | `build.sample`, counter `samples` |
| **Index generation** | `build()` | 2 triangles per cell with alternating diagonals, pushed into a `number[]` | `build.index` |
| **Skirts** | `build()` | Border vertices are copied and lowered by `skirtDepth` | `build.skirt` |
| **Geometry construction** | `build()` | `BufferGeometry` with position and index | `build.geometry` |
| **Normals** | `computeVertexNormals()`, then the skirt index is added | Three's normal accumulation | `build.normals`, `build.skirtIndex` |
| **Material preparation** | `build()` | Per-vertex colour (biome, slope, hash) and splat weights (grass, soil, rock, sand, snow, wet) | `build.material` |
| **Attributes** | `build()` | Colour and splat attributes are set, the bounding sphere is computed, and the old geometry is disposed | `build.attributes` |
| **Water mesh** | `build()` | Quads whose ground lies under 0.6 m get a water mesh at the sea or river level with depth, ford and current info, plus its own `computeVertexNormals()` | `build.water` |
| **Props (GLB placement)** | `buildProps()` | `flora.within(bounds, layers)` → group by asset → one `InstancedMesh` per GLB part, with matrices computed per instance. Part geometry and materials are shared from the library and never copied. | `props.query`, `props.instance` |
| **Scene insertion** | end of `select()` | `cover()` shows a node only when **all four siblings** are built; otherwise the parent stays displayed (hole-free coverage). Built patches can therefore wait for their siblings. | `latency.buildToInsert` |
| **GPU upload** | first `renderer.render()` that draws the geometry | WebGL buffers are created and uploaded synchronously inside `render()`. New materials compile and link their shader programs there too. | `frame.renderWithNewGeometry`, `frame.renderWithNewProgram`, counters `frame.newGeometries` and `frame.newPrograms` (CPU time of `render()`, **not GPU time**) |
| **First visible frame** | after `render()` | The first rendered frame after insertion | `latency.requestToFirstFrame` |
| **Disposal** | `release()` / `releaseProps()` | Props are released for every hidden patch; geometry is evicted for the oldest hidden patches beyond `cache` (24 or 64). `geometry.dispose()` lets the renderer free the GL buffers. Roots and the refinement path are never evicted. | `dispose` |

**Library loading** (`loadLibrary`, recorded as `glb.load`) runs once at startup: 46 GLB files (15 environment assets × 3 LODs, plus one humanoid LOD; `library.files`) are fetched and parsed with `GLTFLoader`. It is asynchronous, but the parsing runs on the main thread.

## Instrumentation

`src/biosphere/terrain-profiler.ts` is a development-only module.

- **Off by default.** Every hook is guarded by `terrainProfiler.enabled`, or uses `timed()`, which calls the function directly when profiling is disabled. With profiling off, no timing is recorded, nothing extra is allocated per patch, and the code paths are the same. The test `tests/terrain-profiler.test.ts` proves byte-identical geometry and LOD decisions with profiling on and off.
- **Enabling it.**
  - Add `?profile=terrain` to the realistic-planet demo URL.
  - Or call `terrainProfiler.enable()` from code, for example a Node benchmark.
- **Reading results.**
  - `window.__origins.profile()` returns the stage summaries (count, total, median, min, max, and p95 when n ≥ 20), the counters, the live and peak terrain buffer bytes, and the renderer info (geometries, textures, programs, GL renderer string, timer-query support).
  - `window.__origins.profileReset()` clears the timings.
- **Timing method.** CPU timings use `performance.now()`. Render timings are the CPU time of `renderer.render()`, which includes synchronous driver work. They are labelled as CPU time and never as GPU time.
- **GPU timings were not measured.** On this machine `EXT_disjoint_timer_query_webgl2` reports as available under SwiftShader, but timer queries on a software rasteriser measure CPU emulation, not a GPU. OPT.1 does not use them; the GPU stage is reported as **NOT MEASURED**.

## Tools

| Tool | What it measures |
|---|---|
| `node --expose-gc scripts/bench-terrain.mjs` | Headless CPU benchmark of the real `mesh.ts` code (no WebGL). One fresh process per cold run. Measures init, per-stage build times, per-frame `select()` blocking, warm caches, load/unload cycles and memory. |
| `python scripts/profile-terrain-browser.py` | Chromium (SwiftShader by default). Measures in-page profiler stages, long tasks, event-loop lag, Event Timing input delay, renderer info and heap, for orbital, regional, ground and ground-revisit views. With `CPU_PROFILE=1` it also records a V8 sampling profile of the ground view. |
| `scripts/check-terrain-visual.py` | The existing screenshot and metrics tool. It is the source of the earlier 59–81 s figure. |
