# Phase 12A.1R.2-OPT.4: Planetary Scale, Geography and LOD Refinement

**Status: implemented. Measured headless (deterministic) and on SwiftShader. Partially accepted: see [acceptance criteria](#acceptance-criteria).**

- Nothing was measured on a physical GPU or mobile device: **PHYSICAL GPU: NOT TESTED**.
- The Phase 12A.1R.2 gate stays open. OPT.5 and Phase 12A.2 have not started.

**Scope.** OPT.4 has four workstreams:

- **A.** LOD selection performance.
- **B.** Level-independent terrain materials.
- **C.** Scale-aware terrain for R = 32/128/512.
- **D.** Natural geography with versioned, reversible checkpoint migration.

Workstreams A and B are render-only. Workstreams C and D add **new** authoritative rule ids (`continents-2`, `relief-2`, `trunks-2`, preset `natural2`). Every existing world keeps its exact rules: legacy, compatible and natural worlds produce byte-identical terrain and props, and the legacy fixtures pass unregenerated.

All headless numbers use seed 73 and the high tier (res 24) on one machine, Node 24. Commands are in [reproduction](#reproduction).

## Summary

| Measure | OPT.3 | OPT.4 |
|---|---|---|
| `select()` p50 / p95 / max, natural, depth 4, R32 | 0.73 / 1.05 / 4.4 ms | **0.26 / 0.36 / 0.86 ms** |
| Same, R128 | 0.85 / 1.29 / 5.3 ms | **0.21 / 0.29 / 0.92 ms** |
| Same, R512 | 0.84 / 1.04 / 3.8 ms | **0.19 / 0.22 / 0.77 ms** |
| 2:1 balance p50 / max, R128 | 0.31 / 4.5 ms | **0 / 0.17 ms** |
| Morph step p50, R32–R512 | 0.31–0.39 ms | **0.055–0.058 ms** |
| Orbit → ground convergence, frames (3 builds/frame), R32 / R128 / R512 | 105 / 109 / 109 | **103 / 105 / 105** |
| Shown geometry at the ground, R32 | 7.72 MB | **6.79 MB (−12 %)** |
| Material difference at the same point, shared boundaries (natural R32) | colour ≤ 0.111, splat ≤ 1.0 | **0 / 0** |
| Largest per-frame colour change while descending, R32 / R128 / R512 | 0.27 / 0.26 / 0.31 | **0.015 / 0.019 / 0.022** |
| Largest per-frame surface pop while descending, depth 4 (unchanged) | 0.088 / 0.185 / 0.176 m | 0.088 / 0.185 / 0.176 m |
| Patch build cost, worker (res 24) | build 3.6–5.1 ms + morph 0.6–0.9 ms | **+ material 6.9–8.5 ms** (regression, see below) |

The two **regressions** are:

1. Material build cost, about 2× the builder's own time per patch. It comes from the two extra relief samples per vertex that a level-independent slope needs. It runs in the terrain workers. In the main-thread fallback (`?terrainWorkers=0`, and in the headless transition runs, which build inside `select()`), it shows up as `select()` time: descent mean 1.08 → 1.49 ms at R32.
2. Larger per-frame pops in `natural2` worlds: R128 0.52 m / 5.3 px against 0.19 m / 2.0 px for natural. These are identical at depth 4 and at the auto depth, so they come from `relief-2`'s taller relief, not from the deeper hierarchy. The fixed morph duration does not yet scale with relief amplitude.

## A. LOD performance

Changes in `src/biosphere/mesh.ts`:

- **Incremental 2:1 balance.**
  - Each node records its last distance-only decision (`nat`). `mark`/`unmark` set a dirty flag only when a decision crosses a split threshold.
  - While nothing is dirty, `balance()` replays the recorded forced splits instead of re-searching every leaf's four neighbours.
  - When dirty, the worklist uses cached probe face coordinates per node (`probe`) and a `descend()` walk from the root. The previous code called `locate()` with `fromFace`/`faceCoordinates` per probe per frame.
  - Forced splits are recorded in deterministic order, so the result is identical to the full search (all LOD, geomorph and worker tests unchanged).
- **Cached lookups.** Shown neighbours per side (`nb`) are cached and invalidated by a generation counter that bumps on any shown-set change. Stitch uniforms and materials are written only when they change.
- **Refinement latency.**
  - Every unbuilt intermediate level below a shown patch is requested at once (`prefetchLevels`).
  - The next level to show is P0 and deeper ones P1. Leaves two or more levels below what is shown drop to P2.
  - Multi-level settles run at up to 4× the morph rate (capped at the tested anti-pop bound).
  - Built leaves that wait for a settling parent get their props early, so vegetation is ready at insertion.
  - Convergence improved by 2–4 frames, and ground revisits are unchanged (88 frames). The rest of the latency is the stepped, morph-gated refinement that guarantees no popping. This is inherent to the OPT.3 design.
- **Bounded cache.** Unchanged in behaviour. Because fewer throwaway builds happen, the terrain-lod cache test needed a longer dwell per spot (3 → 8 frames) to produce hidden patches. Its assertions are unchanged.

Per-stage numbers come from `node scripts/lod-bench.mjs --world natural --depth 4`, run on both builds in one session:

| R | `select` p50 / p95 / max (OPT.3 → OPT.4) | balance p50 / p95 | morph p50 / p95 | plan p50 / p95 |
|---|---|---|---|---|
| 32 | 0.732/1.049/4.445 → 0.255/0.359/0.859 | 0.243/0.374 → 0/0.016 | 0.311/0.459 → 0.055/0.085 | 0.339/0.493 → 0.107/0.145 |
| 128 | 0.846/1.291/5.270 → 0.211/0.294/0.923 | 0.312/0.699 → 0/0.001 | 0.391/0.439 → 0.058/0.071 | 0.395/0.785 → 0.089/0.100 |
| 512 | 0.839/1.035/3.792 → 0.192/0.217/0.766 | 0.312/0.341 → 0/0 | 0.391/0.425 → 0.057/0.063 | 0.389/0.421 → 0.079/0.085 |

Streaming latency in frames, with 3 builds per frame, 16 ms per frame and cache 64:

| R | orbit → ground (builds) | ground → orbit | ground revisit (builds) | walk: frames pending | shown / triangles at the ground |
|---|---|---|---|---|---|
| 32 | 105 (132) → 103 (132) | 40 → 40 | 88 (68) → 88 (68) | 29 → 29 | 108 / 211,684 |
| 128 | 109 (144) → 105 (144) | 40 → 40 | 88 (80) → 88 (80) | 9 → 9 | 117 / 229,656 |
| 512 | 109 (144) → 105 (144) | 40 → 40 | 88 (80) → 88 (80) | 3 → 3 | 117 / 229,656 |

No new popping (`node scripts/lod-transitions.mjs --depth 4`, natural): geometry pops, cracks and churn are identical to OPT.3 on descent/ascent, cube-face crossing and hover. Rapid zoom at R512 changed from 0.23 m / 2.97 px to 0.31 m / 2.30 px.

## B. Material seams

**Cause.** In the OPT.3 builder, vertex colour and splat weights depend on the patch grid:

- slope from the grid's own triangles, so coarser grids smooth it;
- a hash of the float32 vertex position as noise, which differs between levels.

Two patches drawing the same point therefore disagree, which produced straight material lines along LOD borders.

**Fix.** `src/biosphere/patch-material.ts` makes the material a pure function of the surface point:

- slope from the headless relief by forward differences at a fixed 1.5 m step;
- continuous gradient noise in metres;
- the former hard switches (wet sand, dark rock, ice) become smooth blends.

Parent targets are the average of each vertex's two parent-pair vertices (`parentPairs` in `patch-morph.ts`, the same ones the geometry uses). They morph with the same per-vertex factor, including the side factors at stitched borders, in the single terrain program.

Colour is packed as normalised Uint16 and splats as Uint8: 24 B per vertex for own values plus targets, against 36 B for the builder's float colour and splats alone. Geomorph worker replies no longer carry the builder's float normal, colour or splats. The builder's arrays are unchanged and remain what the byte gates check.

Shared-boundary differences (`node scripts/material-seams.mjs <world> <R>`; res 16; max over shared points):

| Boundary (points) | natural R32, OPT.3 colour / splat | natural2 R128, OPT.3 | natural2 R512, OPT.3 | OPT.4 (all) |
|---|---|---|---|---|
| Same level (17) | 0.111 / 1.0 | 0.081 / 1.0 | 0.020 / 0.17 | **0 / 0** |
| Mixed level 2:1 (9) | 0.097 / 1.0 | 0 / 0 | 0 / 0 | **0 / 0** |
| Cube-face edge E/F (13) | 0.023 / 0 | 0.009 / 0.62 | 0.007 / 0 | **0 / 0** |
| Three-face corner E/F/N (27 pairs) | 0.007 / 0 | 0.012 / 0 | 0.009 / 0 | **0 / 0** |

A finer patch's odd border vertices morph to within 1/510 (half a Uint8 step) of the coarser side's interpolation.

Per-frame colour change at the camera probes (`lod-transitions`, natural, depth 4, max over frames):

| Scenario | R32 OPT.3 → OPT.4 | R128 | R512 |
|---|---|---|---|
| Descent and ascent | 0.265 → 0.015 | 0.257 → 0.019 | 0.307 → 0.022 |
| Rapid zoom | 0.265 → 0.034 | 0.266 → 0.039 | 0.307 → 0.048 |
| Cube-face crossing | 0.240 → 0.021 | 0.169 → 0.012 | 0.023 → 0.007 |
| Hover at a threshold | 0.028 → 0.001 | 0 → 0.001 | 0 → 0.001 |

**Cost** (`node scripts/patch-cost.mjs`, median of 3 rounds over 12 patches, main thread):

| World, R | buildPatch | buildMorph | buildMaterial |
|---|---|---|---|
| natural 32 | 3.55–5.14 ms | 0.59–0.90 ms | 7.14–8.50 ms |
| natural2 128 | 3.49–5.59 ms | 0.58–0.95 ms | 6.29–7.76 ms |
| natural2 512 | 3.50–5.70 ms | 0.57–0.98 ms | 6.33–7.83 ms |

A first version with central differences (four samples) cost about 2.4×. Forward differences halved the extra samples. Further reduction, by sharing slope samples between neighbouring patches or adding a height-only relief path, is left open.

## C. Scale-aware terrain (R32 / R128 / R512)

**Parameters.**

| | R32 (legacy preset) | R128 (primary candidate) | R512 (experimental) |
|---|---|---|---|
| Cell edge (πR/2/33) | 1.52 m | 6.09 m | 24.4 m |
| `relief-2` height scale (R/32)^0.6 | 1 | 2.30 | 5.28 |
| Metric detail weight | 0 | 1 | 1 |
| Channel width scale (32/R)^0.25 | 1 | 0.71 | 0.50 |
| Deep/ocean bed scale (fords unchanged) | 1 | 2.30 | 3 (capped) |
| `trunks-2` candidates per cell axis | 1× | 3× | 8× |
| LOD depth, high / low tier (`lodDepth`) | 4 / 3 | 5 / 4 | 7 / 5 |
| Ground vertex spacing, high tier, res 24 | 0.13 m | 0.26 m | 0.26 m |
| (fixed depth 4, before) | 0.13 m | 0.52 m | 2.1 m |
| Terrain cache, high tier | 64 | 80 | 112 |
| Near plane at the ground | 2.6 cm | 10 cm | 10 cm (was 41 cm) |

`relief-2` equals `relief-1` exactly at R32 (tested). Resource spacing (patches 2 m and 3 m from the site) and the 4.5 m clearings are metric, so they are the same at every radius.

**Measured at equivalent views** (`lod-bench --world natural2 --depth auto`: same camera path in planet units, ground at 1.7 m):

| | R32 (d4) | R128 (d5) | R512 (d7) |
|---|---|---|---|
| Shown patches / triangles at the ground | 114 / 245,178 | 153 / 310,032 | 216 / 403,470 |
| Shown geometry bytes | 7.17 MB | 9.62 MB | 13.58 MB |
| Orbit → ground convergence, frames (builds) | 105 (140) | 143 (192) | 201 (276) |
| Ground revisit, frames (builds) | 88 (76) | 123 (128) | 181 (212) |
| Walking 60 m: max shown, frames pending | 147, 30 | 171, 23 | 258, 32 |
| `select()` p50 / p95 / max | 0.26 / 0.42 / 1.26 ms | 0.32 / 0.49 / 1.89 ms | 0.46 / 0.79 / 1.67 ms |
| Largest descent pop (m / px), depth auto | 0.11 / 2.7 | 0.52 / 5.3 | 0.66 / 1.9 |

Patch counts stay bounded: the R512 maximum is 258 shown during the walk. Convergence takes longer, in proportion to the extra levels: R512 needs about twice R32's builds. Draw calls equal shown patches plus water and prop groups.

**Recommendation.** R128 is the primary candidate: it keeps sub-0.3 m ground detail at about 1.4× the R32 cost. **R512 stays experimental.** Its streaming cost is about 2× R32 and its relief pops are larger, and no hardware GPU measurement exists. It is not promoted to production-ready.

## D. Natural geography and migration

**`continents-2`** (`src/biosphere/geography.ts`). The face-centre machinery of `continents-1` is not applied: no home lift, land floor, founders' valleys or dry homes. What it adds:

- sea level at the 60 % quantile;
- an extra very-low-frequency continentality field and a sixth fBm octave;
- a fallback island on a face with under 5 % land.

Measured on seeds 73 and 1–9:

- land is 37.4–38.2 % of cells, against 45.2–46.2 % for continents-1;
- land per face ranges 16–66 %;
- 33 of 60 face centres are ocean (continents-1: 0 of 60), and others are ice;
- the island fallback never triggered.

Each region's resource site is a deterministic open-land cell: the cell nearest the face centre, with a 3-cell open ring free of rock cells, falling back to smaller rings. Sites lie 1.9–29 m (at R32) from the face centres.

**Separation of concerns.**

| Concern | Owner |
|---|---|
| Geography | the rule id |
| Resource identity | (region, index, kind) |
| Resource placement | `Geography.site` + the fixed metric offsets |
| Legacy fixture coordinates | `site = face centre` for fixture-1 and continents-1, bit for bit |

Founders, Nova's heading, Nova's first exploration target, emigrant journeys, `trunks-2` clearings and landmark search all start from the site.

**Migration** (`world:migrate`, `src/planet/world-migration.ts`):

- **Legacy detection and validation.** The input is restored with integrity and schema checks. A no-op migration is refused.
- **Backup.** `<input>.backup-<sha12>.json`, mode 0600, compared byte for byte.
- **Determinism.** The migration runs twice and both results must be identical.
- **Re-anchoring.** Patches are moved to the target model's canonical anchors whenever the radius or the site rule changes. Every move is reported; kinds and stock are kept.
- **Unchanged state.** NPC identity, memory, brain, vitals, genes, journeys, life, events, owners, epochs and ticks are copied unchanged.
- **Invalid positions.** These follow an explicit policy and are never silently deleted or teleported:
  - `hold` keeps the actor and reports it as stranded;
  - `nearest` searches within 6 m;
  - `anchor` (new) moves the actor to the nearest standable point around the region's site, out to 40 m, and reports it.
- **Output.** The result is restored for verification, then written to `.partial` and atomically renamed; the report is written last. Existing outputs are never overwritten. Stale `.partial` files from an interrupted run are discarded.
- **Rollback.** `--rollback <backup> --out <new>` checks the hash in the name and the checkpoint integrity, and writes a byte-identical copy to a new path.

A real on-disk legacy checkpoint (a **copy** of `runs/host-8790/transfer.json`, v1, tick 768; the original's hash is unchanged) migrated as follows:

| Policy | Result |
|---|---|
| `natural2` R128, `anchor` | 12 patches re-anchored, 4 actors relocated 58–122 m (from ocean, water 1.5–5 m and an obstacle), 0 stranded, 0 invalid patches |
| `natural2` R32, `anchor` | relocations of 15–30 m |
| `hold` | the same 4 reported as stranded, none moved |

### Migration tests

| # | Test | Result | Where |
|---|---|---|---|
| 1 | Legacy restoration | PASS | `check-world-migration.mjs`; vitest `authority-migration` (v1 restore); real tick-768 checkpoint |
| 2 | New world | PASS | vitest: natural2 created valid at R32/128/512, NPCs never in deep water or proxies over 60 ticks; `sim:host --world natural2` in `check-host` |
| 3 | Legacy → new | PASS | vitest (deterministic, source untouched, advances); CLI end to end; a fresh host adopts it with `fork --import` |
| 4 | Rollback | PASS | CLI: verified byte-identical restore to a new path; forged name and existing path refused |
| 5 | Invalid rejection | PASS | Tampered hash, unknown model, overwrite; forged checkpoints with a correct hash rejected (legacy anchors under natural2, natural2 anchors under continents-1, `continents-3`) |
| 6 | Coordinator/replica | PASS | `check-host.mjs --world natural2 --radius 128`: rules, radius and anchors agree on every replica |
| 7 | Multi-region | PASS | All six regions validated against their own sites on every restore; the ecology run hands off at tick 127 with births and journeys intact |
| 8 | Authority transfer | PASS | Planned and live transfer (epochs +1), manual import, crash recovery, quorum loss, partition and stale-writer refusal on natural2 (normal and `--ecology`) |
| 9 | Resource identity | PASS | Same kinds and stock per region; only reported anchors move |
| 10 | NPC state | PASS | ids, memory, brain, vitals, policy, age, contacts, life and events are equal |
| 11 | Deterministic geography across processes | PASS | `geography-digest.mjs`: two child processes and the test process agree |
| 12 | Interrupted migration recovery | PASS | Stale `.partial` removed; 7 SIGKILLs at 0.15–2.6 s never left an unverified final file (5 had already finished); reruns are byte-identical |

**Split-brain and stale checkpoints.**

- A host only accepts a checkpoint whose world rules it knows and whose regions validate against the rules' own sites. Divergent geography between replicas is therefore rejected at restore, not merged.
- Epoch fencing, quorum and the stale-writer refusal are the existing mechanisms, re-run unchanged on natural2.
- Browser peer sessions (`src/planet/link.ts`) still validate regions with the legacy model only. They run legacy worlds, and joining a natural2 host from a browser peer is not supported.

## Browser results

All browser figures are Chromium + **SwiftShader** (software WebGL) on the development machine: 2 runs per scenario, medians, DESKTOP_HIGH. Frame rates are 2–16 fps and are **not** hardware GPU figures.

The profiles come from `scripts/profile-terrain-browser.py` (`COMPLETE=1`), with OPT.3 (main `fc04ea7`, worktree) and OPT.4 builds served side by side; raw data is in `opt4/data/browser-*.json.gz`. OPT.4 uses its radius-aware depth, so natural R128/R512 run at depth 5/7 against OPT.3's 4. That makes it a comparison of the shipped behaviour, not of equal depth.

| Scenario (natural) | OPT.3 → OPT.4 |
|---|---|
| R32 ground: terrain converged / scene complete | 5.71 / 8.49 s → **4.88 / 7.27 s** |
| R32 ground revisit: complete | 7.88 s → 8.95 s (regression) |
| R32 ground: live terrain bytes | 17.4 MB → **15.8 MB** |
| R32 ground: `select()` max / morph-stage max | 12.0 / 5.25 ms → **9.0 / 0.95 ms** |
| R128 ground: complete, shown patches | 7.12 s, 138 → 7.66 s, 180 (depth 5) |
| R512 ground: complete, shown patches, live MB | 5.87 s, 138, 21.9 → 8.57 s, 264, 32.9 (depth 7: regression in time and memory, gain in detail) |
| Worker build p50, all scenarios | 10–17 ms → **23–25 ms** (regression: material slope) |
| Long tasks over 50 ms during views | 0 → 0 |
| Shader programs | 15 → 15 (no new variant) |
| First frame | 1.2–1.3 s → 1.2–1.4 s |

`natural2` (OPT.4 only):

| | R32 | R128 | R512 |
|---|---|---|---|
| Ground: terrain / complete | 9.3 / 13.4 s | 7.2 / 12.1 s | 7.0 / 10.5 s |
| Ground: shown patches, triangles, draw calls | 159, 143k, 267 | 192, 270k, 273 | 275, 252k, 223 |
| Ground: live terrain MB, worker heap MB | 24.1, 8.8 | 27.8, 17.1 | 36.0, 23.1 |
| Revisit: complete | 11.3 s | 12.0 s | 13.5 s |

natural2 ground views take longer to complete than natural ones, from denser trunks-2 vegetation (R128 ground: 7,060 instances against 542) and taller relief.

### Visual evidence

Contact sheets in `opt4/visual/` are built by `opt4/data/make-sheets.py` from unmodified screenshots cropped to the canvas. Raw PNGs are not committed.

| # | Scenario | Evidence | Assessment |
|---|---|---|---|
| 1 | Planet from space | `natural2-128.webp` 01 | Natural continents with irregular coasts; coarse root patches still look faceted at full-disc distance |
| 2 | Natural continents | 01, 03 | Uneven continents, inland lakes, islands |
| 3 | Ocean-centred face | 02 (face E; its centre is ocean for seed 73) | Shown |
| 4 | Coastline | 05 | Readable beach and water depth. **Defect:** the beach shows a steep sandy step at R128, because relief-2 scales the shore profile. |
| 5 | Mountain range | 06, 10 | Shown at R128. At R512 the pass viewpoint looks down a steep slope and does not show the pass (viewpoint finder limit) |
| 6 | R128 ground | 11, 16 | Dense forest, logs, rocks, NPC and deer on a clear site |
| 7 | R512 experimental | `natural2-512.webp` | Sparser trees, gentle hills; experimental |
| 8 | Forest | 09, 11 | Shown |
| 9 | River valley | 07, 08 | Shown at R128 |
| 10 | NPC-scale landscape | 11, 11b (running) | Shown |
| 11 | Mixed-level material seam | 15, 15b; `materials-opt3-vs-opt4-natural-r32.webp` | No straight material lines visible in OPT.4. In still screenshots the OPT.3/OPT.4 difference is subtle: the fix is shown chiefly by the measured boundary and colour-pop numbers above |
| 12 | Rapid LOD transition | `lod-transitions-natural2-r128.webp` (check-lod-transitions s01–s08, natural2 R128) | 36 frames, 0 with pure-black pixels (`scan-black.py`); up to 92 patches morphing during rapid zoom. The run then hit a Playwright screenshot timeout (30 s, SwiftShader) in s09 after 2 frames, so s10 (zoom jitter) was **not run** |
| 13 | Cube-face crossing | 14 (natural2 R128); s09 (2 frames before the timeout) | **Weak:** the E/F edge point of seed 73 is open sea, so the view shows water and an island across the edge. Land material continuity at a face edge is shown only by `material-seams` (0 difference) |
| 14 | Repeated ground revisit | 16, descent/ascent cycles (`descent-ascent-natural2-r128.webp`) | Same view restored after two descent/ascent cycles; no page errors |

## Acceptance criteria

<a id="acceptance-table"></a>

| # | Criterion | Status | Evidence / gap |
|---|---|---|---|
| 1 | Incremental 2:1 balance with cached adjacency | PASS | Balance p50 → 0; tests unchanged |
| 2 | Faster `locate()`/lookups, deterministic, no stale references | PASS | Cached probes and neighbours (generation-invalidated); all LOD and worker tests pass |
| 3 | Lower refinement latency without new popping | PARTIAL | −2 to −4 frames headless; pops identical; the stepped morph latency remains |
| 4 | Measured `select()`/balance/lookup/morph against OPT.3 at R32/128/512 | PASS | §A |
| 5 | Level-independent material sampling | PASS | `patch-material.ts`; tests |
| 6 | Material morphing with parent-child consistency, no extra shader variants | PASS | Morph targets within 1/510; 15 programs before and after |
| 7 | Boundary validation: same-level, mixed, face edge, corner; measured | PASS | §B table (0 difference) |
| 8 | No visible straight material seams | PARTIAL | Measured 0; screenshots show none; not checked on hardware GPU |
| 9 | Scale-aware generation parameters (not one multiplier) | PASS | §C parameter table |
| 10 | Scale-aware LOD depth, budgets, cache, clipping, vegetation | PASS | `lodDepth`, cache, near plane, trunks-2 |
| 11 | Bounded patch counts; R32/128/512 measured at equivalent views | PASS | Max 258 (headless) / 294 (browser) shown at R512 |
| 12 | R512 not promoted without evidence | PASS | Kept experimental |
| 13 | No forced land at face centres; oceans, islands, ocean-centred faces | PASS | continents-2; 33/60 ocean centres |
| 14 | Versioned, deterministic geography; legacy worlds unchanged | PASS | New ids; legacy fixtures 0 failures; cross-process digest |
| 15 | Explicit migration: backup, validation, report, rollback, policies | PASS | Tests 1–5, 9, 10, 12 |
| 16 | Distributed validation (coordinator, replica, transfer, fencing) | PASS | Tests 6–8 on natural2, normal and ecology |
| 17 | Separate fixtures per world version | PASS | `*-natural2.json.gz` |
| 18 | Full regression suite passes | PASS | See below |
| 19 | Visual scenarios 1–14 with reproducible seeds | PARTIAL | All captured (seed 73), but the browser LOD run stopped at s09 on a screenshot timeout; #13 is weak (sea at the edge point), #4 shows a beach step, #5 at R512 is a poor viewpoint |
| 20 | OPT.3 vs OPT.4 performance, no hidden regressions | PARTIAL | Measured headless and on SwiftShader with regressions listed; **no physical GPU** |

### Regression suite (final commit)

| Command | Result |
|---|---|
| `npm run typecheck` / `npm run build` | PASS / PASS |
| `npm test` | PASS: 231 tests in 27 files |
| `npm run test:host-cli`, `assets:validate`, `test:host`, `test:ecology-host`, `eval:terrain` | PASS |
| `npm run check:world -- runs/host-8790/transfer.json` (legacy, tick 768) and its natural2 migration | PASS |
| Legacy terrain / props byte references | PASS: 5,628 + 5,628 / 4,221 + 4,221 compared, 0 failures |
| natural2 terrain / props byte references | PASS |
| `node scripts/check-world-migration.mjs` | PASS |
| `node scripts/check-host.mjs --world natural2 --radius 128` (also `--ecology`) | PASS |

## Remaining limitations

- **Physical GPU and mobile: NOT TESTED.** All browser numbers are SwiftShader.
- Material slope costs about 2× the patch build (worker build p50 23–25 ms). Sharing slope samples or adding a height-only relief path is the next optimisation.
- In natural2, pops grow with relief (R128 descent max 0.52 m / 5.3 px). The morph duration does not scale with relief amplitude.
- relief-2 makes a steep beach step at R128 coasts. The shore profile should scale separately from inland relief, which needs a new rule id (`relief-3`).
- R512: depth 7 means more patches, memory (36 MB live terrain) and convergence time (+46 % against OPT.3 depth 4). It stays experimental.
- Ground revisits complete 1–2 s later than OPT.3 on SwiftShader (worker build cost).
- Browser peer sessions (`link.ts`) still validate regions with the legacy model only.
- The cube-face-crossing screenshot did not land on land for seed 73.
- Orbital views keep faceted coarse root patches. No texture maps.

## Reproduction

```sh
node scripts/lod-bench.mjs --world natural --depth 4 --out bench.json   # A (run on both builds)
node scripts/lod-transitions.mjs --world natural --depth 4 --modes opt3  # pops, colour pops
node scripts/lod-transitions.mjs --world natural2 --depth auto
node scripts/patch-cost.mjs natural2 128
node scripts/material-seams.mjs natural 32
node scripts/check-world-migration.mjs
node scripts/check-host.mjs --world natural2 --radius 128 [--ecology]
node scripts/geography-digest.mjs 73 natural2 128
node scripts/terrain-reference.mjs --worlds natural2 --check tests/fixtures/terrain-reference-natural2.json.gz
node scripts/props-reference.mjs --worlds natural2 --check tests/fixtures/props-reference-natural2.json.gz
OPT4=1 WORLD=natural2 RADIUS=128 CONVERGE=1 python scripts/check-terrain-visual.py
```

Raw benchmark JSON is in `docs/performance/opt4/data/`.
