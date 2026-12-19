# Phase 12A.1R.2-OPT.3: Seamless Terrain LOD and Geomorphing

**Status: implemented; measured headless (deterministic) and on SwiftShader.**

- The acceptance criteria are reported one by one [below](#acceptance-criteria).
- Nothing was measured on a physical GPU: **PHYSICAL GPU: NOT TESTED**.
- The Phase 12A.1R.2 gate stays open. OPT.4 and Phase 12A.2 have not started.

**Scope.** OPT.3 makes terrain LOD changes continuous:

- geomorphing (refine and coarsen);
- split/merge hysteresis on a screen-space measure;
- seam continuity at same-level, mixed-level and cube-face boundaries;
- smooth exploration from space to the ground in one scene.

All of it is **render geometry**. Terrain authority (relief, flora, collision proxies, physical heights), the patch builder's arrays, NPC behaviour, resources, geography and checkpoint schemas are unchanged.

## Summary

Headless numbers come from `scripts/lod-transitions.mjs`. It runs the real quadtree on four camera paths, with a deterministic 16 ms clock and one patch build per frame, and evaluates the rendered surface exactly as the vertex shader draws it. **Off** is the same build with `geomorph: false, mergeFactor: 1`: the pre-OPT.3 selection and instant swaps on identical arrays.

| Measure (natural world, DESKTOP_HIGH tier: res 24, depth 4) | Off (pre-OPT.3) | OPT.3 |
|---|---|---|
| Largest rendered-surface jump between two frames, descent and ascent 10 s, R32 / R128 / R512 | 2.23 / 2.07 / 2.20 m (54 / 13 / 3.4 px) | **0.09 / 0.19 / 0.18 m (2.7 / 2.0 / 0.6 px)** |
| Same, low flight across the E/N cube-face edge, R32 / R128 / R512 | 2.42 / 0.64 / 0.28 m (57 / 14 / 1.4 px) | **0.11 / 0.02 / 0.01 m (2.6 / 0.5 / 0.1 px)** |
| Same, rapid zoom (orbit to ground in 1 s, ×3) | 2.2 m (55 px) | 0.25 m (29 px)¹ |
| Shown-set changes while the altitude oscillates ±8 % (5 s) | 20 | **0–1** |
| Steady-state gap at LOD borders (hover), R32 / R512 | 0.95 / 0.91 m | **0.055 / 0.006 m** |
| Same-level seam shading-normal mismatch (max over shared vertices) | 124° | **0.0000°** |
| Mixed-level edge gap (stitched side to coarser edge) | 0.35 m | **1.4 µm** |
| Browser: shown-set changes over 20 zoom jitters (±4 %), R32 / R512 | 15 / 14 (OPT.2R build) | **5 / 5** |
| Shown patches, converged ground views (browser, R32) | 96–114 | 111–144 (+3–38 %, 2:1 balance and hysteresis) |

¹ At rapid-zoom speed the change is continuous morph motion (several levels collapse within a second), not swaps: swap-only jumps are ≤ 0.074 m. See [transitions](#lod-transitions).

**Cost** (headless, per res-24 patch):

- worker build time: +0.79 ms (+17 %);
- transferred bytes: +28.8 KB (+34 %);
- uploaded and retained geometry: +28 B per vertex.

Browser performance is compared in [Performance](#performance).

## LOD audit (before OPT.3)

Findings on the OPT.2R code (`a22b51c`). Each number was measured, not estimated.

| # | Finding | Effect | Measured |
|---|---|---|---|
| A1 | A single split threshold (`d < edge·1.9`), no merge band | Split/merge oscillation near the threshold | 19–20 shown-set changes in 5 s of ±8 % altitude oscillation; 59 of 60 jittered frames at a threshold (test) |
| A2 | Children replace the parent atomically, with no transition | Height pops on refine and coarsen | Up to 2.2 m (R32: 54 px) in one frame on a descent; 3.7–4.4 m at res 16 |
| A3 | Refinement can skip levels (grandparent → grandchildren) when a level never became a leaf | Larger pops; impossible to morph from the shown shape | Seen in the transition traces |
| A4 | No 2:1 balance: neighbours can differ by 2+ levels | T-junction cracks that skirts (0.6 m or 8 % of the edge) must hide | Border gaps 0.9–2.8 m (hover / descent) |
| A5 | Per-patch normals from the patch's own triangles only | Visible shading seams between same-level patches (each patch sees half of a border vertex's ring) | Up to 124° between the two sides of a shared vertex |
| A6 | The builder's alternating diagonal does not nest between levels | A child cannot reproduce its parent's surface, even with exact parent-height targets: the crossed child cells fold across the parent diagonal | 0.34 m residual at morph 1 (measured during implementation) |
| A7 | Material colour and splat use the slope of each level's own grid | A straight material boundary along LOD borders (e.g. grass/rock) | Visible in the continental view, before and after OPT.3. **Not fixed** (see limitations) |
| A8 | Patch positions are absolute float32 in planet units | Precision | ULP ≈ 1.2·10⁻⁷ units: 0.06 mm at R512, 24-bit depth step ≈ 0.4 mm at 51 m. **Not a problem** |
| A9 | Hierarchy depth fixed at 4 (3 on low profiles) for every radius | R512 ground cells are about 2.7 m (R32: 0.17 m) | Known since OPT.1; out of scope |

## Architecture

```
terrain worker (OPT.2 pool)                       main thread
 buildPatch(input)  ─ unchanged arrays ─┐
 buildMorph(relief, input, arrays)      │ transferred
   shadeNormal  (seam-continuous)       ├──────────► apply(): position, normal ← shadeNormal,
   morph xyz+w  (parent target, sides)  │            color, splat, morph, morphNormal,
   morphNormal                          ┘            index ← nestedIndex(res) (shared array)
                                                    select(): mark (hysteresis, SSE)
                                                              → balance (2:1)
                                                              → cover (stepped refine, geomorphed coarsen)
                                                              → morphStep (factors, sides, materials, props)
 vertex shader: f = max(uMorph, uSide[side of odd border vertex])
                position = mix(position, morph.xyz, f); normal = normalize(mix(normal, morphNormal, f))
```

### Geomorphing

- **Parent correspondence (`src/biosphere/patch-morph.ts`).** For each child vertex:
  - even vertices are parent vertices;
  - odd vertices lie on a parent edge (the average of the two neighbouring even vertices) or on the parent cell's diagonal.

  The parent's triangulation is the nested-phase index below. A test asserts every child vertex lies on its parent's rendered triangles (≤ 1 mm, float rounding) and that even vertices equal the parent's vertices.
- **Nested index.** The renderer draws the opposite diagonal phase to the builder: `(i + j)` even → a–d. With that phase, every parent diagonal runs along the diagonals of the child cells it crosses. A child at morph 1 is therefore exactly the parent's surface at every level.

  The builder's own index is unchanged: it is still in the byte gate and is what `geomorph: false` draws. The change of diagonal moves the rendered surface inside a cell by at most the cell's fold; the authoritative surface is the relief, which is unaffected.
- **Morph factor.**
  - **Per patch (`uMorph`).** It is time-based: `morphMs` 350, advanced by `select()` from a clock (`now`, injectable for tests).
  - **Refine.** Children are inserted at 1 (their parent's shape) and settle to 0.
  - **Coarsen.** Shown children rise to 1, then their parent replaces them at 0 (identical surface).
  - **Several levels.** When several levels collapse (fast zoom-out), each group moves faster (rate × levels still to collapse), so the whole collapse takes about `morphMs · ln(levels)`.
  - **Separate materials.** Patches in a non-zero state use their own `MeshStandardMaterial`. A shared one only uploads uniforms on a material switch. All of them share one GL program (`customProgramCacheKey`), so there is no extra shader compile and the warm-up still covers it.
- **Stepped refinement.** Children replace a parent only when that parent is what is shown, has finished its own morph and is no longer stitched to a neighbour. A skipped level is built first as a P1 job (`mergeNeeds`), and a waiting parent settles 3× faster.
- **Geomorphed coarsening.** Finer shown patches under a now-wanted leaf stay shown and morph to 1, level by level.
  - Missing intermediate parents are requested (P1) and protected from eviction while the collapse uses them.
  - If the finer patches stop covering the leaf (for example after eviction), the leaf shows at once: no hole, but a pop.
- **Async arrival.** Morph data is built in the same worker job as the patch, and transferred. Stale-result rejection, epochs, sibling completion, P0–P3 priorities, prediction, fallback and eviction are unchanged. Insertions, whenever they arrive, start from the shape on screen.
- **Props and NPCs.** Props and NPC placement use the authoritative heights.
  - **Refine.** A refining patch shows its props once its morph is ≤ 0.5.
  - **Coarsen.** A merging patch keeps its props until its parent replaces it. The parent's props are requested ahead (`mergeTargets`), so vegetation has no gap.
  - **NPCs.** They are never moved by rendering; the ground under them can differ from the authoritative surface by the remaining morph for ≤ 350 ms after a refine.

### LOD hysteresis and screen-space error

- **Split rule.** A patch splits when its edge would span more than `splitPx` pixels. The default is the old `d < edge · 1.9` at the reference view (800 px tall, 42° fov), about 548 px. A split patch merges only when it spans less than `splitPx / mergeFactor` (1.25).
- **Viewport.** `setView({height, fov})` scales split distances to the viewport, clamped to 0.75–1.5× the reference. `render.ts` calls it on resize; the evidence viewport (1200 × 800, 42°) equals the reference.
- **2:1 balance (`balance()`).** A wanted leaf whose neighbour (via face coordinates, also across cube faces) is two or more levels finer is split, until stable.
  - It adds 10–20 % shown patches in ground views (headless descent: same maximum, 108–117).
  - It is what makes every coarser-neighbour side stitchable exactly.
- **Rapid movement.** The atomic sibling cover, the bounded cache, the P3 cap (≤ 16) and the 2:1 rule bound the patch set. Maximum shown patches:
  - **rapid zoom:** 84–117 headless and 132–138 in the browser, against 81–102 and 96–114 for OPT.2R;
  - **cube-face crossing:** 150–159 in the browser, against 129–138.

### Seams

- **Same level.** Border positions were already shared exactly (0 m gap, also across cube faces).
  - **The fix.** Shading normals on the border are recomputed in the worker by central differences over one extra row of relief samples outside the patch. Beyond a cube-face edge, those samples are taken on the neighbouring face's own grid. Interior normals stay the builder's.
  - **Result.** The two sides of every shared vertex now get identical normals: 0.0000° on 142 shared vertices, inside faces and on all cube-face edges, against 124° before.
  - **Cube corners.** Where three faces meet, the four-neighbour stencil does not exist, so the builder's normal is kept. A regression test covers this. The first OPT.3 build drew black cells there (NaN shading), which was found by scanning screenshots for pure-black pixels and fixed before the evidence below.
- **Mixed level (one level, guaranteed by 2:1).** The odd vertices of a side facing a coarser neighbour use factor 1 (`uSide`), so they lie on the neighbour's edge. Verified inside faces and across every cube-face edge: 1.4 µm against 0.35 m.
  - A same-level neighbour that is still morphing shares its factor: both sides use `max(own, neighbour)`.
  - Side factors ease over time, so they do not step when a neighbour is swapped.
- **Skirts** are unchanged (0.6 m or 8 % of the edge) and no larger. They now only cover short transients: the headless border gap is ≤ 0.055 m at steady state, with p95 0.13–0.25 m and a maximum of 0.6–1.3 m in fast motion.
- **Not continuous:** material colour and splat across LOD borders (A7). Water meshes are not morphed: water is flat at the authoritative level.

### Camera transitions and precision

- **One scene.** Space → orbit → continent → region → ground → NPC view is one camera easing (`orbit()`/`stand()` hooks) over one globe. No flat scene is created. The browser scenarios exercise it at R32, R128 and R512.
- **Precision.** Float32 planet-unit positions with a 0.0008-unit near plane at ground level give 0.06 mm vertex precision and sub-millimetre depth steps at 51 m, even at R512 (A8). No floating origin was needed. The R512 near plane is 0.41 m, which can clip grass closer than that.
- **R512 is still experimental.** The fixed depth gives about 2.7 m cells at the ground, and its landmark views (pass, forest) are flat and sparse in both OPT.2R and OPT.3.

## LOD transitions

`node scripts/lod-transitions.mjs` (data: `opt3/data/lod-transitions-{high,low}.json`). The run predates the last two fixes: the cube-corner normal fallback and the props hand-over. Neither changes positions or selection, and the pop and crack metrics are computed from positions only.

**Paths.** Each scenario starts converged.

- **descentAscent:** 3R → ground → 3R over 2 × 10 s;
- **rapidZoom:** 1 s each way, 3 times;
- **faceCrossing:** a 40 m flight across the E/N edge and back;
- **hover:** ±8 % altitude oscillation.

**Metrics.**

- **pop:** the largest rendered-surface radius change between consecutive frames at the same probe directions, in metres and in pixels at the reference view;
- **crack:** the largest gap along borders of shown neighbours;
- **chg:** shown-set changes.

DESKTOP_HIGH tier (res 24, depth 4):

| R | Scenario | Off: pop m (px) | OPT.3: pop m (px) | Off: crack max | OPT.3: crack max (p95) | Off / OPT.3 chg | Off / OPT.3 max shown |
|---|---|---|---|---|---|---|---|
| 32 | descentAscent | 2.233 (54.4) | **0.088 (2.7)** | 1.394 | 0.905 (0.137) | 67 / 65 | 108 / 108 |
| 32 | rapidZoom | 2.233 (55.2) | 0.246 (28.8) | 1.584 | 0.628 (0.466) | 123 / 100 | 81 / 84 |
| 32 | faceCrossing | 2.417 (56.9) | **0.109 (2.6)** | 1.948 | 0.138 (0.138) | 2 / 2 | 18 / 21 |
| 32 | hover | 0.012 (1.3) | **0.001 (0.1)** | 0.948 | **0.055** | 20 / **1** | 108 / 108 |
| 128 | descentAscent | 2.065 (13.1) | **0.185 (2.0)** | 1.762 | 0.883 (0.129) | 71 / 69 | 117 / 117 |
| 128 | rapidZoom | 2.065 (13.4) | 0.230 (10.2) | 1.762 | 0.934 (0.845) | 132 / 116 | 93 / 114 |
| 128 | faceCrossing | 0.643 (14.0) | **0.021 (0.5)** | 0.988 | **0.018** | 18 / 6 | 84 / 99 |
| 128 | hover | 0.013 (0.3) | **0.009 (0.2)** | 0.910 | **0.014** | 20 / **0** | 108 / 111 |
| 512 | descentAscent | 2.204 (3.4) | **0.176 (0.6)** | 1.719 | 0.772 (0.125) | 72 / 65 | 117 / 117 |
| 512 | rapidZoom | 2.204 (3.4) | 0.232 (3.0) | 1.719 | 1.099 (0.855) | 135 / 103 | 102 / 117 |
| 512 | faceCrossing | 0.275 (1.4) | **0.013 (0.1)** | 0.839 | **0.008** | 14 / 5 | 120 / 135 |
| 512 | hover | 0.031 (0.1) | **0.009 (0.1)** | 0.910 | **0.006** | 20 / **0** | 108 / 117 |

LOW tier (res 16, depth 3):

- **pop**, descent at R32/R128/R512: 3.67/3.68/4.36 m (97/26/6.6 px) → **0.13/0.13/0.15 m (2.2/0.9/0.4 px)**;
- **face crossing** at R32: 2.78 m (69 px) → **0.12 m (2.9 px)**;
- **hover churn:** 10 → 0–1.

**Remaining change sources.** Classified per frame:

- In the descent and the face crossing every remaining change is continuous morph motion; there are no swaps.
- In the rapid zoom, swap-only jumps are ≤ 0.074 m. The rest is morphing at up to 4× speed, which is what lets a 1-second orbit-to-ground zoom keep up.
- "Pixels over 1 per frame" is higher with OPT.3 (for example 178 against 45 frames in the R32 descent), because a change is spread over 20+ frames instead of 1.

Remaining border gaps (p95 0.13 m, max ≤ 1.3 m in fast motion) come from neighbours that morph at different moments. The skirts cover them.

## Performance

### Browser (SwiftShader)

`scripts/profile-terrain-browser.py`, `RUNS=3 COMPLETE=1`, natural world, seed 73. The same machine and Chromium ran three builds, one after the other:

- **OPT.2R** at `a22b51c` (worktree, port 4174);
- **OPT.3**;
- **OPT.3 with `?geomorph=0`**: the same code with morphs off and `mergeFactor` 1.

27 runs, **0 page errors, 0 long tasks over 50 ms** in any measured view. The table gives medians over the 3 runs. "Complete" means every visible patch's props have been committed. Data: `opt3/data/browser-*.json.gz`, summarised in `browser-summary.txt` (`summarise-browser.py`).

| Scenario / view | Measure | OPT.2R | OPT.3 | OPT.3 `geomorph=0` |
|---|---|---|---|---|
| R32 DESKTOP_HIGH, startup | ready / first frame | 1.21 s / 1177 ms | 1.24 s / 1203 ms | 1.24 s / 1203 ms |
| regional | converged / complete | 5.18 / 7.14 s | **4.47 / 6.56 s** | 5.20 / 6.75 s |
| regional | draw calls / triangles | 135 / 94.0 k | 155 / 120.9 k | 135 / 94.0 k |
| ground | converged / complete | 2.79 / 6.28 s | 3.78 / 7.13 s | 4.62 / 7.04 s |
| ground | shown / draw calls / triangles | 96 / 112 / 67.4 k | 114 / 112 / 71.4 k | 96 / 109 / 64.7 k |
| ground revisit | converged / complete | 6.22 / 7.72 s | 7.29 / 8.92 s | 5.98 / 7.13 s |
| ground revisit | frame interval p50 / p95 | 533 / 933 ms | 483 / 1117 ms | 483 / – ms |
| all R32 high views | `frame.select` max | 7.7–12.7 ms | **15.5–21.5 ms** | 5.1–11.8 ms |
| R32 LOW_MOBILE, regional | converged / complete | 0.83 / 1.62 s | 1.06 / 2.20 s | 0.72 / 1.49 s |
| ground | converged / complete | 0.44 / 1.11 s | 0.45 / 1.20 s | 0.43 / 0.88 s |
| ground revisit | converged / complete | 1.40 / 1.79 s | 1.43 / 2.09 s | 1.45 / 1.76 s |
| ground revisit | shown / triangles | 72 / 78.9 k | 87 / 80.8 k | 72 / 78.9 k |
| R512 DESKTOP_HIGH, regional | converged / complete | 4.09 / 5.33 s | **3.76 / 5.41 s** | 4.19 / 6.22 s |
| ground | converged / complete | 3.11 / 4.20 s | 3.68 / 5.51 s | 3.11 / 4.20 s |
| ground | shown / draw calls / triangles | 114 / 70 / 52.2 k | 138 / 110 / 81.0 k | 114 / 70 / 52.2 k |
| ground revisit | converged / complete | 4.43 / 6.20 s | 5.90 / 8.77 s | 4.36 / 6.40 s |
| R32 high, ground revisit | JS heap / worker heaps / live terrain bytes | 23.4 / 14.9 / 15.9 MB | 23.4 / 15.9 / 24.3 MB | 23.4 / 17.9 / 19.4 MB |
| R512 high, ground revisit | live terrain bytes | 17.6 MB | 26.8 MB | 22.0 MB |
| R32 high, all views | GL programs | 15 | 15 | 15 |
| R32 high, ground | worker build p50 / queue wait p50–p95 | 8.7 / 48–126 ms | 10.2 / 53–168 ms | 10.6 / 47–167 ms |

**Reading the numbers.**

- **Frame intervals are SwiftShader's.** Software rasterisation of about 1 M fragments makes them 100–1000 ms, so they mostly measure CPU rasterisation, not the engine. They are **not** a hardware frame rate and say nothing about GPU cost.
- **Convergence.** OPT.3 is faster on regional descents (−0.3 to −0.7 s) and slower on ground descents (+0.6 to +1.0 s) and revisits (+1.1 to +1.5 s, complete +1.2 to +2.6 s).
  - The geomorph=0 column shows the slowdown comes from stepped refinement, morph completion and 2:1 balance, not from the extra worker work.
  - Stepped refinement also explains `latency.requestToFirstFrame`, which rises from about 0.5–0.7 s to 0.8–1.5 s.
- **Detail.** At ground level OPT.3 shows more patches and triangles. This is the 2:1 balance, which is what removes T-junctions:
  - **R32 ground:** +19 % patches, +6 % triangles;
  - **R512 ground:** +21 % patches, +55 % triangles and +57 % draw calls (70 → 110), because the balance spreads finer patches over the horizon there.
- **Draw calls.** One mesh per shown patch plus props, as before; `own` materials do not add GL programs (15 in all three columns).
- **Main thread.** `frame.select` peaks are about 2× OPT.2R (up to 21.5 ms on SwiftShader).
  - Headless, without rasterisation contention, the same code measured over a 600-frame descent and ascent (R32, res 24): `select.total` p50 0.81 ms, `lod.balance` p50 0.31 / max 0.61 ms, `lod.morph` p50 0.35 / max 0.86 ms, `select.plan` max 0.78 ms. `build.morph` is p50 0.77 ms per patch in the worker.
  - The browser peaks are therefore mostly SwiftShader CPU contention, but the extra per-frame work (balance, `locate()` per visible patch side, uniform updates) is real. Reducing it is an OPT.4 candidate.
- **Memory.**
  - Live terrain bytes (geometry and props attributes) rise by +35 % at R32 and +52 % at R512, from the extra attributes (`morph` vec4 + `morphNormal`, about 28 B per vertex) and more shown patches.
  - The JS heap median is unchanged; worker heaps are within run noise.
  - GPU memory is not measurable on SwiftShader.
- **Startup.** Ready time, first frame and shader warm-up are unchanged: one GL program, no new compiles after warm-up.

### Worker cost (headless, measured)

The measurement covers 96 res-24 patches at depth 2 on all six faces (natural world, R32), on one thread after warm-up, run once the machine was idle.

| | OPT.2R arrays (`buildPatch`) | + OPT.3 (`buildMorph`) |
|---|---|---|
| Build per patch, p50 | 4.49 ms | +0.79 ms (+17 %) |
| Transferred per patch | 84,672 B in 11 buffers | +28,840 B in 3 buffers (+34 %) |
| Uploaded and retained per vertex | 60 B (position, normal, color, splatA, splatB) | +28 B (`morph` 16 B, `morphNormal` 12 B); `shadeNormal` replaces `normal` |

The worker pool, P0–P3 scheduling, cancellation, epoch and stale rejection, sibling commits and bounded caches are unchanged. The worker/inline equivalence tests pass with geomorph on.

## Visual evidence

SwiftShader Chromium, 1200 × 800 (3D canvas 840 × 800), natural world, seed 73, DESKTOP_HIGH. The contact sheets crop unmodified screenshots to the canvas and scale them down (`opt3/data/make-sheets.py`). Raw PNGs are not committed.

**Repeatable views, OPT.2R against OPT.3.** `scripts/check-terrain-visual.py` with `CONVERGE=1`, 22 views each: [views A](opt3/visual/views-before-after-a.webp) and [views B](opt3/visual/views-before-after-b.webp).
- Same geography, GLB props, NPC and water in both builds.
- 0 page errors.
- Shown patches in the ground views: 96–114 → 111–144, from 2:1 balance and hysteresis. Triangles are +5–32 % in terrain views.

**Ten OPT.3 scenarios.** `scripts/check-lod-transitions.py`, one page and one globe each. The OPT.3 sheets are [R32](opt3/visual/scenarios-after-r32.webp), [R128](opt3/visual/scenarios-after-r128.webp) and [R512](opt3/visual/scenarios-after-r512.webp); the OPT.2R reference sheets are [R32](opt3/visual/scenarios-before-r32.webp) and [R512](opt3/visual/scenarios-before-r512.webp). Timelines (terrain stats about 5 times a second) are in `opt3/data/timeline-*.json.gz`.

| Scenario | What is checked | OPT.3 (R32 / R128 / R512) | OPT.2R (R32 / R512) |
|---|---|---|---|
| s01 planet | Space view, 6 roots | ✓ | ✓ |
| s02 orbital descent | 41 zoom steps in 6 s, filmstrip | ✓ max morphing 16–24 patches | ✓ |
| s03 continental | Converged | 3.5 / 3.3 / 4.1 s | 0 / 0 s² |
| s04 mountain, s05 forest | Flight from orbit to a landmark, filmstrip | ✓ | ✓ |
| s06 ground walk | 21 steps on the ground | ✓ | ✓ |
| s07 NPC follow | Simulation running 4 s; camera on Nova | ✓ NPC on the ground, moving (`move`) | ✓ |
| s08 rapid zoom | 3 × (1 s in, 1 s out) | ✓ max shown 132 / 138 / 138, morphing ≤ 72 | ✓ max shown 96 / 114 |
| s09 cube-face crossing | 25 steps across the E/N edge | ✓ max shown 150 / 156 / 159 | ✓ 129 / 138 |
| s10 repeated refinement | 20 zoom jitters ±4 % | **5 / 7 / 5** shown-set changes | 15 / 14 |

² OPT.2R has no morph to wait for; OPT.3 convergence includes the last morphs and the stepped refinement.

**Checks on all 249 screenshots** (145 OPT.3, 104 OPT.2R):

- 0 page errors.
- **0 pure-black canvas pixels** (`opt3/data/scan-black.py`; NaN shading or holes would show as such).
- No hole or crack is visible at the shown scale.
- GLB props stand on the ground; the NPC stands on the ground and moves.

**Not shown by still images:** popping is temporal. It is measured numerically in [LOD transitions](#lod-transitions), not by eye.

**Pre-existing, still visible:**

- the straight material boundary at LOD borders (A7);
- flat, sparse landmark views at R512;
- mottled coast colours at orbit.

These are SwiftShader images; rendering on a physical GPU was not checked.

## Determinism and authority

- **Byte gates: 0 failures, fixtures not regenerated.**
  - `terrain-reference`: 5,628 mesh patches and 5,628 pure-builder patches.
  - `props-reference`: 4,221 + 4,221 prop sets, 67,484 instances.
  - The reference scripts now pass `geomorph: false, mergeFactor: 1` to `terrainTiles()`, which is the unmorphed geometry and pre-OPT.3 selection the fixtures were recorded with. The pure-builder half compares `buildPatch`/`buildProps` directly, as before.
- **Builder arrays are unchanged with geomorph on.**
  - OPT.3 adds arrays and never writes the builder's.
  - The uploaded `position`, `color`, `splatA` and `splatB` are the builder's arrays.
  - `normal` is the seam-corrected copy (interior identical), and the index is the nested-phase copy.
  - A test compares shown position bytes with geomorph on and off along a camera path, and asserts that physical heights and relief samples are unchanged.
- **Worker = main thread.** The worker/props equivalence tests now replay the same camera path inline (hysteresis makes the shown set depend on camera history), with a stepping clock so morphs complete deterministically. With geomorph off, the world-switch check compares uploaded normals byte for byte with the reference.

## Regression tests

All on the final code, on an idle machine (Node 24.24.0, Linux x86_64). Exact output is in `opt3/after/summary.txt`.

| Command | Result |
|---|---|
| `npm run typecheck` | **PASS** (3 s) |
| `npm test` | **PASS**: 25 files, **219/219** tests (19 s). New: `tests/terrain-geomorph.test.ts`, 10 tests. Updated: worker/props equivalence (replayed path, step clock), embodiment and LOD (step clock) |
| `npm run build` | **PASS** (6 s) |
| `npm run test:host-cli` | **PASS** (default tick 2, ecology tick 3) |
| `npm run assets:validate` | **PASS**: 16 assets, 48 files |
| `npm run test:host` | **PASS**: 13 PASS lines, 0 FAIL (TLS, election, partition, stale writer, insecure LAN refused) |
| `npm run test:ecology-host` | **PASS**: 12 PASS lines, 0 FAIL |
| `npm run eval:terrain` | **PASS**: output identical to `docs/phase-12a1r2/authority/eval-terrain.log` |
| `npm run check:world -- runs/host-8790/transfer.json` | **PASS**: the legacy checkpoint loads (tick 768) |
| `node scripts/terrain-reference.mjs --check …` | **PASS**: 5,628 + 5,628 patches, 0 failures |
| `node scripts/props-reference.mjs --check …` | **PASS**: 4,221 + 4,221 sets, 67,484 instances, 0 failures |
| `scripts/check-terrain-visual.py` (OPT.3, R32 high) | **PASS**: 22 views, 0 page errors |
| `scripts/check-lod-transitions.py` (R32 / R128 / R512) | **PASS**: 10 scenarios each, 0 page errors, exit 0 |
| `scripts/profile-terrain-browser.py` (3 configurations × 3 scenarios × 3 runs) | **PASS**: 27 runs, 0 errors |
| Physical GPU / Android / iPhone / LAN device | **NOT RUN** |

The baseline at `a22b51c` is in `opt3/baseline/summary.txt`: typecheck, 209 tests, build, host-cli and assets all PASS.

## Acceptance criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Geomorphing works | **MET** | Refine and coarsen morph on the GPU. Per-frame pop goes from 2.2–2.4 m to 0.09–0.18 m on descents and face crossings; child at morph 1 = parent ≤ 1 mm (tests) |
| 2 | LOD transitions are smooth | **MET, with limits** | No swap pops in descent or crossing; rapid zoom ≤ 0.074 m swaps but fast morph motion (limitation 4) |
| 3 | Split/merge oscillation controlled | **MET** | Hover churn 20 → 0–1 (headless); browser jitter 15/14 → 5/5/7; churn test 59 → 0 |
| 4 | Patch seams continuous | **MET for geometry and normals** | 0 m same-level gap, 0.0000° normal mismatch, mixed-level 1.4 µm. Material seam A7 **not fixed** (limitation 2) |
| 5 | Cube-face boundaries correct | **MET** | Seam normals and stitching tested across all cube-face edges and a corner; face-crossing pop 0.01–0.11 m; corner NaN found and fixed |
| 6 | No terrain holes | **MET (evidence-limited)** | Hole-free cover kept; 0 pure-black pixels in 249 screenshots; transient gaps covered by unchanged skirts (limitation 3) |
| 7 | Worker streaming works | **MET** | Worker = inline equivalence tests; 14-buffer transfer test; 27 browser runs with workers, 0 errors |
| 8 | Props streaming works | **MET** | Props byte gate 0 failures; props equivalence test; browser props complete in every run |
| 9 | Camera movement stable | **MET (SwiftShader)** | Ten scenarios at R32/128/512; precision analysis (A8). R512 still experimental |
| 10 | NPC positioning correct | **MET** | Authoritative heights untouched (test); NPC on the ground in s07; embodiment tests pass |
| 11 | Authoritative physics unchanged | **MET** | Builder arrays unchanged (test), terrain byte gate 0 failures, eval:terrain identical, host suites PASS |
| 12 | Checkpoint compatibility | **MET** | No schema change; `check:world` on the tick-768 checkpoint PASS |
| 13 | Performance benchmarked | **MET (SwiftShader only)** | 27 browser runs plus headless; costs and regressions reported, not hidden. **PHYSICAL GPU: NOT TESTED** |
| 14 | Browser visual tests pass | **MET (SwiftShader)** | `check-terrain-visual`, the ten scenarios, black-pixel scan |
| 15 | Regression tests pass | **MET** | All PASS (table above) |
| 16 | Documentation complete | **MET** | This report, `ARCHITECTURE.md`, `TEST_PLAN.md`, `CHANGELOG.md`, `README.md` |

**Overall.** OPT.3's goals are met on SwiftShader and headless evidence. Not verified:

- hardware GPU frame rates and visuals;
- the material seam (A7);
- the higher main-thread selection cost and refinement latency, which are reported regressions for OPT.4 to weigh.

The Phase 12A.1R.2 gate stays open.

## Remaining limitations

1. **PHYSICAL GPU: NOT TESTED.** No hardware GPU, Android, iPhone, LAN, Firefox or Safari. Frame rates are SwiftShader figures.
2. **Material seams across LOD levels (A7, pre-existing).** Colour and splat depend on each level's grid slope, so a straight grass/rock boundary can follow a patch border between levels. Geometry and normals are continuous there; the material is not. Fixing it needs a level-independent material slope, or morphed material attributes computed from the real parent.
3. **Transient border gaps.** Neighbours that morph at different moments leave gaps of up to 0.6–1.3 m (p95 0.13–0.25 m) in fast motion. The unchanged skirts cover them; there is no crack at steady state (≤ 0.055 m).
4. **Rapid zoom.** Multi-level collapses and refinements morph at up to 4× speed: up to 0.25 m (29 px at R32) per frame of continuous motion. A teleport-like jump is gradual over about `morphMs · ln(levels)`, during which finer geometry than needed stays shown.
5. **Refinement latency.** Stepped refinement (each level shown and settled before the next) and 2:1 balance make refinement wait for intermediate builds and morphs.
   - Browser ground descents and revisits converge 0.6–1.5 s later than OPT.2R, and props complete 0.9–2.6 s later.
   - Request-to-frame latency rises from about 0.5–0.7 s to 0.8–1.5 s on SwiftShader.
   - Regional descents converge faster.
6. **More patches, triangles and memory.**
   - **Ground views:** about +3–38 % shown patches and +5–55 % triangles; at R512 ground, draw calls go from 70 to 110.
   - **Per res-24 patch:** +28.8 KB transferred, +28 B per vertex retained, +17 % worker build time.
   - **Live terrain bytes:** +35–52 %.
7. **Main-thread selection cost.** `frame.select` peaks are about 2× OPT.2R on SwiftShader (up to 21.5 ms); headless p50 is 0.8 ms. Balance and `locate()` are not yet incremental. This is an OPT.4 candidate.
8. **Not morphed:**
   - **water** (flat at the authoritative level), so the shoreline can shift slightly during a morph;
   - **shadow maps:** shadows use the default depth material on the unmorphed positions;
   - **props and NPCs** sit on authoritative heights, so the ground under them can differ by the remaining morph for ≤ 350 ms.
9. **Corner normals.** At the 8 cube corners the builder's normal is kept: a three-face corner has no four-neighbour stencil.
10. **R512 remains experimental.** The fixed hierarchy depth gives about 2.7 m ground cells, and the near plane is 0.41 m. Its landmark views are flat and sparse in both builds.
11. **Evidence limits.** Popping is measured headless on the real quadtree with an exact shader model, not by GPU frame capture. Browser evidence is still images and terrain-stat timelines.

## Reproduction

```bash
export PATH=$HOME/.nvm/versions/node/v24.24.0/bin:$PATH
npm run typecheck && npm test && npm run build
node scripts/terrain-reference.mjs --check tests/fixtures/terrain-reference.json.gz   # ≈ 45 s
node scripts/props-reference.mjs --check tests/fixtures/props-reference.json.gz       # ≈ 35 s
# Headless LOD transitions (deterministic): pop / crack / churn, OPT.3 vs geomorph off
node scripts/lod-transitions.mjs --radii 32,128,512 --out high.json
node scripts/lod-transitions.mjs --radii 32,128,512 --res 16 --depth 3 --out low.json
# Browser: OPT.2R (a22b51c) in a worktree on 4174, OPT.3 on 4173 (npm run build && npx vite preview --port N)
WORLD=natural QUALITY=DESKTOP_HIGH CONVERGE=1 SETTLE_MS=3000 SCREENSHOT_DIR=vis python scripts/check-terrain-visual.py
PREVIEW_URL=http://localhost:4173/ RADIUS=32 OUT=lod-r32 python scripts/check-lod-transitions.py   # also 128, 512
SC=natural:32:LOW_MOBILE,natural:32:DESKTOP_HIGH,natural:512:DESKTOP_HIGH
RUNS=3 COMPLETE=1 CONVERGE_S=150 PREVIEW_URL=http://localhost:4174/ SCENARIOS=$SC OUT=opt2r python scripts/profile-terrain-browser.py
RUNS=3 COMPLETE=1 CONVERGE_S=150 PREVIEW_URL=http://localhost:4173/ SCENARIOS=$SC OUT=opt3 python scripts/profile-terrain-browser.py
RUNS=3 COMPLETE=1 CONVERGE_S=150 PREVIEW_URL=http://localhost:4173/ SCENARIOS=$SC EXTRA_QUERY='&geomorph=0' OUT=off python scripts/profile-terrain-browser.py
# Evidence post-processing (repository root)
python3 docs/performance/opt3/data/scan-black.py <screenshot dirs>
python3 docs/performance/opt3/data/make-sheets.py
```
