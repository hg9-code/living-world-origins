# Phase 12A.1R.2-OPT.2 · Worker-based terrain streaming: implementation plan

> **Status (OPT.2): implemented, with the deviations listed in [PHASE_12A_OPT2_REPORT.md](PHASE_12A_OPT2_REPORT.md#deviations-from-the-plan).** The text below is the original plan, kept unchanged as the OPT.1 record.
>
> **Original status: plan only. Nothing in this document is implemented.** It builds on the measurements in [TERRAIN_BENCHMARKS.md](TERRAIN_BENCHMARKS.md) and the bottleneck ranking in [PHASE_12A_OPT1_REPORT.md](PHASE_12A_OPT1_REPORT.md#bottleneck-ranking). OPT.2 needs its own approval.

## Goals and non-goals

**Goals**
- Move per-patch CPU generation off the main thread. Relief sampling accounts for 68–83 % of a patch build.
- Remove the coupling between patch throughput and frame rate. Today at most one or two patches are built per rendered frame.
- Remove the cold `flora.within` cost from the frame.
- Keep the output byte-identical to today's builds for the same seed, node and resolution.

**Non-goals**
- Geomorphing.
- Changing LOD depth with radius. This is recorded as a separate finding.
- New terrain algorithms.
- Authoritative terrain or physics changes.
- GPU-side generation.

Workers produce **presentation geometry only**. Host authority, collision and `authority()` never read worker output.

## Architecture

```
main thread                                    terrain worker (×N)
───────────                                    ───────────────────
select(camera)                                 init {seed, radius, geography, palette}
  mark / cover / prune  (unchanged)              → relief(seed, geo), flora(seed, R, geo)
  plan jobs → PatchScheduler                   build {id, face, a0..b1, res, skirt}
     priority queue (distance, depth, kind)      → sample grid, index, skirts, normals,
     in-flight ≤ workers × 1                        colours, splats, water
     drop stale results by request id            ← transfer typed arrays
  onResult → BufferGeometry from arrays        props {id, face, a0..b1, layers}
     (no recomputation)                          → flora.within → packed Float32 matrices
  insert when cover() is satisfied             ← transfer matrices + asset ids
render (unchanged)
```

### Worker entry points

- **New file `src/biosphere/terrain-worker.ts`.** This is a module worker that imports only headless modules:
  - `relief.ts` and `relief-noise.ts`;
  - `geography.ts` and `terrain.ts`;
  - `flora.ts`;
  - the new Three-free builder `patch-build.ts`.
- **New file `src/biosphere/patch-build.ts`.** This is `build()` from `mesh.ts` rewritten with plain typed arrays and no `T.Vector3`, `T.Color` or `BufferGeometry`.
  - `computeVertexNormals` is replaced by an equivalent area-weighted normal accumulation. Its output must match within 1e-6.
  - The main thread can import the same function for the fallback path, so there is exactly one implementation.
- **Messages:**
  - `init`: seed, radius, geography id, palette constants, protocol version.
  - `build`: request id, node key, face, a0, a1, b0, b1, resolution, skirt depth.
  - `props`: request id, node key, bounds, layers, LOD.
  - `ping`.

### Main-thread responsibilities

- **Quadtree selection and coverage.** `mark`, `cover`, `display`, `prune` and eviction stay unchanged. They are cheap: `select.plan` is about 0.1 ms.
- **Scheduling.** Run the priority queue, dispatch jobs, and drop stale results.
- **Scene integration.** Build `BufferGeometry` and `InstancedMesh` from the received arrays, then insert them into the scene. Inserting adopts the arrays and does not copy them.
- **GPU.** Upload, shader warm-up and disposal remain main-thread WebGL operations.

### Data transfer format

One `build` result per patch, with every array transferred (zero-copy):

| Array | Type | Size (res 24 + skirts) |
|---|---|---|
| position | Float32 ×3 | 721 × 12 B |
| normal | Float32 ×3 | 721 × 12 B |
| color | Float32 ×3 | 721 × 12 B |
| splatA, splatB | Float32 ×4, ×2 | 721 × 24 B |
| index | Uint16 | 3,840 × 2 B |
| water (optional) | position, color, info: Float32; index: Uint16 | ≤ 625 × 36 B + index |
| heights | Float32 | 625 × 4 B (for diagnostics) |

- This is about 85 KB per res-24 patch and 41 KB per res-16 patch, matching the measured `build.bytesUploaded`.
- Index arrays become `Uint16Array`. Today they are `number[]`, which Three converts to `Uint16Array` itself. At most 721 vertices per patch fit in 16 bits.
- Buffers are allocated exactly. Today `subarray` views keep the oversized backing buffer alive, which wastes about 5 %; see the memory findings.
- **Props results:** one `Float32Array` of 16-float instance matrices per (asset, LOD) group, plus asset ids. The main thread wraps them in `InstancedMesh` with `instanceMatrix = new InstancedBufferAttribute(array, 16)` and does no per-instance math.

### Request identifiers and stale results

- The node key is the stable string `face:depth:i:j`, derived from a0 and b0.
- The request id is a monotonically increasing integer.
- The scheduler keeps `inflight: Map<requestId, nodeKey>` and `wanted: Map<nodeKey, requestId>`. A result is applied only if `wanted.get(key) === requestId` and the node still exists. Otherwise it is dropped, and its arrays become garbage.

### Priority queue

- **Ordering:** `[kind rank, coverage-blocking, distance]`.
  - Kind rank puts the mesh before props.
  - Coverage-blocking means the missing sibling of a group that `cover()` waits for. OPT.1 measured a median 2.1 s from build to insertion caused by waiting on siblings.
  - Distance is the camera distance.
- **Re-planning:** `select()` re-plans each frame, as today.
- **Implementation:** a binary heap keyed by these tuples. Re-prioritising rebuilds the heap from the planned job list, which has fewer than 200 entries, so it costs about 0.1 ms.

### Cancellation

- **Queued jobs** are cancelled by removal from the main-thread queue. This happens today, and its cost is zero.
- **In-flight jobs are not interrupted.** A patch build takes 2–5 ms in a worker. The existing `WorkerManager.cancel()` kills and respawns the worker (`#fail('Cancelled')`, `src/workers/pool.ts`), which would cost far more than finishing the job. The result is instead dropped by request id.
- **In-flight depth** is one job per worker, so a stale result wastes at most one build per worker.

### Worker pool sizing

- `N = clamp(hardwareConcurrency − 2, 1, 4)`. On LOW_MOBILE and MID_MOBILE, N = 1 or 2, because each worker holds its own relief and flora caches; see the memory budgets below.
- Workers start lazily when terrain tiles are first created and are terminated in `tiles.dispose()`.
- Their initialisation cost is measured: `init.reliefFlora` (cold relief, geography and flora) takes 190–300 ms on this CPU. It is paid once per worker, off the main thread, and in parallel.

### Reuse of existing infrastructure

- **Reuse:** `WorkerManager` from `src/workers/pool.ts`, for its spawn and respawn-by-generation logic, its timeout and its transfer list.
- **Changes needed:**
  - `browserWorker` calls `requireWebCrypto()`, which is not needed for terrain. Add a terrain factory with the same shape that omits it, so terrain does not regress on insecure LAN origins.
  - Add `terrain` to `Role` and `Jobs` in `src/workers/protocol.ts`, and extend `transfers()` to collect patch arrays.
  - `WorkerManager` is FIFO with a queue limit of 1–64. Terrain uses it with at most one job in flight; priorities live in the new `PatchScheduler`.
- **No new generic pool.**

### Cache ownership

| Cache | Owner | Bound |
|---|---|---|
| relief / geography / flora | each worker (and the main thread for authority and fallback) | `flora` memo self-clears at 400k entries; relief grid fixed per seed |
| patch geometry (GPU + CPU arrays) | main thread `terrainTiles` | `cache` hidden patches (24 / 64), unchanged |
| in-flight results | transient | ≤ N |
| GLB parts | main thread `library` | fixed: 48 GLB files, shared by all instances |

Workers keep no patch cache. Revisits are served by the main-thread geometry cache, as today, and re-requested when they have been evicted.

### Memory budgets

| | LOW_MOBILE | DESKTOP_HIGH |
|---|---|---|
| terrain geometry (CPU copy) | 1.3 MB live / 7–8 MB peak (measured) | 6.1 MB live / 19–22 MB peak (measured) |
| per worker heap (relief + flora caches) | ≈ 4 MB measured main-thread `heapAfterInit − heapBefore`; budget 8 MB | same; budget 8 MB |
| workers | 1–2 | ≤ 4 |

- **Optional CPU-copy release.** Three keeps the CPU arrays after upload. OPT.2 may set `attribute.onUpload(() => array = null)` for terrain attributes, but only for patches that are never re-read on the CPU. Today `heightAt` reads relief and not the geometry, so this is safe. It must be measured before adoption.

### Error recovery

- **Worker error or timeout.** `WorkerManager` marks the worker failed and respawns it with a new generation. The scheduler re-queues that worker's in-flight request once.
- **Repeated failure.** After 3 consecutive failures for the same node, or failures in every worker, the scheduler switches to the main-thread fallback for the session and logs one warning.
- **Validation.** Results are checked before use: array lengths match the resolution, and every value is finite (a sampled scan). A bad result counts as a failure.

### Browser compatibility and fallback

- **Requirements:** module workers (`type: 'module'`) and transferable ArrayBuffers. Both are supported by current Chromium, Firefox and Safari 15+. No SharedArrayBuffer or COOP/COEP is needed.
- **Fallback.** Without `Worker`, under Node or tests, on initialisation failure, or with `?terrainWorkers=0`, the same `patch-build.ts` runs on the main thread under the existing time budget.
- **Node.** `bench-terrain.mjs` and the vitest suites keep exercising the synchronous path.

### Deterministic generation

- `patch-build.ts` is pure, depending only on seed, geography, radius, node bounds and resolution. Relief and flora are already deterministic and headless.
- **Required test:** for a fixed set of nodes, compare worker output arrays byte-for-byte against the synchronous path, and against today's `mesh.ts` `build()` output captured before the refactor (positions, normals within 1e-6, colours, splats and water).
- Floating-point differences between threads cannot occur, because the same V8 runs the same code.

## Files to modify

| File | Change |
|---|---|
| `src/biosphere/patch-build.ts` (new) | Three-free patch builder extracted from `mesh.ts` `build()` |
| `src/biosphere/terrain-worker.ts` (new) | worker entry: init, build, props |
| `src/biosphere/patch-scheduler.ts` (new) | priority queue, request ids, stale-result drop, fallback |
| `src/biosphere/mesh.ts` | `build()` / `buildProps()` consume arrays; jobs go to the scheduler |
| `src/workers/protocol.ts`, `src/workers/pool.ts` | `terrain` role and jobs; terrain factory without the Web Crypto requirement |
| `src/planet/render.ts` | worker count per profile; dispose workers |
| `src/biosphere/terrain-profiler.ts` | worker timings (queue, worker build, transfer, apply) |
| `tests/terrain-worker.test.ts` (new) | byte-equality, stale drop, cancellation, failure fallback |
| `scripts/bench-terrain.mjs`, `scripts/profile-terrain-browser.py` | compare sync and worker modes |

## Risks

1. **Output drift during the extraction from `mesh.ts`.** This is mitigated by byte-equality tests against captured fixtures before any behaviour change.
2. **Duplicate relief caches per worker** increase memory on mobile. This is mitigated by a worker count of 1–2 on mobile profiles and a measured per-worker heap.
3. **SwiftShader is not representative.** Workers compete with the software rasteriser for the same CPU cores, so the gain on SwiftShader may be small. A physical GPU device is needed to validate OPT.2.
4. **Sibling-wait latency** (median about 2 s) is a scheduling effect, not a CPU one. Workers alone will not fix it without the coverage-blocking priority.
5. **Shader-compile stalls** (long tasks of 0.2–0.24 s on LOW_MOBILE and 0.75–1.2 s on DESKTOP_HIGH) stay on the main thread. They need a separate warm-up step (`renderer.compile`), which is outside the worker scope.
6. **The Web Crypto requirement** must not leak into terrain workers. Otherwise insecure LAN origins would lose terrain.

## Acceptance for OPT.2 (proposed)

- Byte-identical patches between the worker and synchronous paths.
- No terrain build on the main thread when workers are available: `build.total` main-thread count is 0.
- Main-thread `frame.select` p95 below 2 ms during streaming.
- Ground-view convergence time is not worse than OPT.1 on the same machine and SwiftShader, and is measured on at least one physical GPU.
- All OPT.1 regression commands pass.
