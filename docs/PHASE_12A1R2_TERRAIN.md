# Phase 12A.1R.2: continuous terrain and GLB integration

**Status: partially implemented. The phase gate has not passed; do not start 12A.2.** The open items are listed under [Gate assessment](#gate-assessment).

Run `npm run dev` and open `?PHASE_12A1R_REALISTIC_PLANET_DEMO`. The camera modes and landmarks are the same as in [12A.1R](PHASE_12A1R_TESTING.md). The page now loads the GLB library before it shows the planet. If loading fails, the page shows an error instead of drawing primitives.

## Architecture

Simulation truth still comes from the ecological cells in `src/biosphere/terrain.ts`: 33×33 cells per face, `terrain()` / `surface()` / `evaluate()`. NPC navigation (`navigation.ts`, `hitsSolid`), the host engine, checkpoints and schemas are unchanged. `npm run eval:terrain` produces identical output on `main` and on this branch.

| Module | Layer | Role |
|---|---|---|
| `src/biosphere/relief.ts` (new) | Headless, deterministic | Continuous elevation in metres relative to the water surface |
| `src/biosphere/flora.ts` (new) | Headless, deterministic | Seeded placement of catalog assets; collision proxies |
| `src/biosphere/library.ts` (new) | Browser | GLTFLoader, flattened static parts, material reuse, skinned humanoid, disposal |
| `src/biosphere/mesh.ts` (rewritten) | Presentation | Cube-sphere quadtree, streaming queue, bounded cache, water, instanced props |
| `src/biosphere/detail.ts` | Removed | Replaced by the flora + library + mesh props |
| `src/biosphere/body.ts` | Presentation / camera physics | `physicalTerrain().height` is now the relief; traversal stays on cell profiles |
| `src/biosphere/explorer-camera.ts` | Ground observer | Also rejects slopes over `walker.slope` and trunk, log and rock contact |
| `src/planet/render.ts` | Presentation | Skinned GLB NPCs, altitude sky and haze, camera-following shadows, diagnostics |

### Continuous elevation (`relief.ts`)

1. **Per-cell anchors.**
   - Each cell gets a land/water sign, a land height (for example grass 0.32 m, forest 0.45 m, pass 1.05 m, ridge 2.5 m, cliff 3.6 m) and an authoritative water bed: ford −0.32 m, river and bridge −2 m.
   - Ocean beds follow a continental shelf from −1.4 m to −10 m, deepening with distance from the coast. The fixture itself stores −10 m for every ocean cell.
   - Mountain, forest, moisture, cold and heat influence come from blurring over a 3×3 neighbourhood that continues across cube edges.
2. **Interpolation.**
   - Each cell has a radial basis of compact support, (1 − d²)³, sized by its own neighbour spacing on the sphere.
   - Each sample sums the bases from a 5×5 window. Every term is a fixed continuous function of the 3D direction, so the field is continuous across face seams. A test verifies this.
3. **Noise.**
   - The sample is domain-warped by about a third of a cell.
   - Seeded gradient fBm adds hills, damped where mountain influence is high.
   - Ridged multifractal noise adds crag detail on mountainous cells.
   - Low-amplitude fBm roughens the coastline.
4. **Shore and bank profiles.**
   - The shoreline is the zero isoline of the interpolated land field. On land, height blends from the beach slope into the interior height. Under water, it blends from a shallow shelf into the bed.
   - Every cell centre keeps its authoritative land/water class (tested over all 6,534 cells). River and ford centres keep their bed depth within 0.2 m. Ocean centres stay deeper than 1.2 m, which is more than the 0.5 m wade limit.

On a laptop CPU in Node, one sample costs about 6.3 µs and initialisation takes about 150 ms.

### Rendering, LOD and streaming (`mesh.ts`)

- **Patches.**
  - Six root patches, each split by a quadtree over continuous face coordinates in [−1, 1]².
  - A patch splits when the camera is closer than 1.9 patch edges. Maximum depth is 4 on desktop and 3 on mobile profiles.
  - Each patch is an N×N vertex grid sampled from the relief: 24 on desktop, 16 on mobile. Ecology cells are never drawn as polygons.
- **No cracks.** Each patch edge carries a skirt with depth max(0.6 m, 8 % of the edge). A test checks that, at every depth and resolution, the largest coarse/fine midpoint mismatch along a shared edge is smaller than the skirt.
- **No holes.** Coverage falls back to the nearest built ancestor while refining, and to built descendants while coarsening. A test with one build per frame checks that every face stays exactly tiled.
- **Streaming.**
  - A prioritised job queue is drained under a time budget per frame: 8 ms on desktop, 5 ms on mobile.
  - Jobs for patches that are no longer wanted are dropped and counted as `cancelled`.
  - Hidden patches go to an LRU cache (64 on desktop, 24 on mobile) and are disposed on eviction. Root patches and ancestors on the active refinement path are pinned as fallback cover.
  - Builds run on the main thread, not in a worker.
- **Water.** Each patch gets a separate transparent water surface at the authoritative water level (0 m). It covers the area where the ground is lower than 0.6 m, so the visible shoreline is the true terrain/water intersection at every LOD. Water colour darkens with depth.
- **Materials.**
  - Vertex colours come from continuous fields: dry and lush grass by moisture, forest floor and litter, sand and wet sand on beaches, rock by rendered slope and mountain height, snow and ice by cold, reddish soil near the heat cell, and a bed colour graded by depth.
  - A fragment shader adds a three-octave world-space albedo grain.
  - There are no texture maps yet.

### GLB placement (`flora.ts`, `library.ts`)

- **Asset use.** Fifteen environment assets are loaded at all three LODs, plus `humanoid-01` (high). That is 46 files and 4,411,744 bytes, loaded in 200–217 ms from a localhost preview. The catalog's `id`, `lod.*.file`, `dimensions` and collision metadata are read directly; nothing was regenerated.
- **Placement grid.**
  - Candidates sit on fixed jittered grids per face and layer: trees 1 per cell; rocks and shrubs 2 per cell; grass 3 per cell.
  - Acceptance depends only on the seed, the grid index and the relief/ecology fields at the point (class, land field, slope, moisture, mountain, cold).
  - A test shows that results don't depend on how a region is split into patches.
- **Species rules.**
  - Pines on high or cold ground, oaks and pines in the lowlands.
  - Cliff formations on `cliff` cells; talus and stones on `scree`; boulders and stones on the ridge and pass.
  - Pebbles on river and coast banks; logs and branches on the forest floor.
  - Shrubs, broadleaf and berry bushes by moisture; grass clumps on open ground.
- **Authored landmarks.**
  - The solid `rock` cell E(1,4) gets one boulder at its centre.
  - The `bridge` cell E(3,−6) gets a deck of three logs across the channel.
- **Detail by distance.** Props appear on the finest two LOD levels. The high or medium GLB is chosen by distance, and the low GLB is used one level up. Grass is drawn only near the camera.
- **Instancing.** Each GLB mesh is flattened into model-space parts and drawn with an `InstancedMesh` per part per patch. Geometries and materials are shared. The grass clumps' soil base plate is not instanced on the planet, because the terrain is the soil.
- **NPCs.** Humanoid NPCs use a `SkeletonUtils` clone of the skinned humanoid with its own `AnimationMixer`. Clips are chosen from the authoritative action:

  | Action | Clip |
  |---|---|
  | move | WALK |
  | retreat | RUN |
  | turn | WALK at 0.6× |
  | rest | REST |
  | consume, drink | CROUCH |
  | interact | LOOK_AROUND |
  | anything else | IDLE |

  Clips cross-fade over 0.25 s. NPCs stand along local gravity, with their feet on the relief and in water when wading.
- **Deer.** Deer stay primitive because the catalog has no deer model.

### Camera, sky and lighting

Orbit, region, follow, first-person, free-flight and ground views share one globe and one scene. The background and fog move from a space palette to sky blue with haze over 26 m to 2 m of altitude; the fog density rises from 0.065 to 1.6 per planet unit. The translucent atmosphere shell is hidden below 6 m, because from inside it read as a band across the view. On `DESKTOP_HIGH` the shadow camera follows the look target with a frustum of ±0.35 to ±1.1 units.

## Validation

Hardware: Intel Core i7-8650U, 15 GiB RAM, integrated UHD 620. Browsers ran as Playwright Chromium headless shell with **SwiftShader (CPU) WebGL**. FPS and frame times are therefore software-rendering figures, not GPU or mobile measurements. Node v24.24.0.

| Command | Baseline | After |
|---|---|---|
| `npm run typecheck` | PASS 2.9 s | PASS 2.8 s |
| `npm test` | PASS 157 tests in 17 files | PASS 169 tests in 20 files |
| `npm run build` | PASS | PASS, no warnings |
| `npm run test:host-cli` | PASS | PASS |
| `npm run assets:validate` | PASS | PASS (unchanged library) |
| `npm run test:host` | not run | PASS 31.8 s |
| `npm run test:ecology-host` | not run | PASS 34.4 s |
| `npm run eval:terrain` main vs branch | — | identical output |
| `npm run check:world -- runs/host-8790/transfer.json` | — | restored legacy checkpoint at tick 768 |
| `python scripts/check-planet-exploration.py` | PASS | PASS |
| `python scripts/check-terrain-visual.py` (LOW_MOBILE, DESKTOP_HIGH) | — | PASS, no page errors |

`npm run check:world` without a path argument fails on `main` and on this branch with the same error, because `scripts/ecology.mjs` requires the path.

The new tests are `tests/relief.test.ts`, `tests/flora.test.ts` and `tests/terrain-lod.test.ts`. They cover:

- determinism;
- cell-centre class and depth;
- seam continuity, by shrinking the step;
- walkable slopes;
- mountain and pass shape;
- patch-split invariance;
- vegetation never on water;
- trunk proxies and walkable bridge decks;
- hole-free streaming at one build per frame;
- bounded eviction and cancellation;
- skirt depth against coarse/fine edge mismatch;
- unchanged `physicalTerrain` traversal and height after any LOD activity.

The existing 12A.1R embodiment tests pass without changes.

### Before and after

Both sets come from the same script, seed 73 and `LOW_MOBILE` quality:

- [before/](phase-12a1r2/before/) holds the original PNGs from `main`, and [after/](phase-12a1r2/after/) the WebP results from this branch.
- Side-by-side sheets: [1: planet, region, ground, free](phase-12a1r2/before-after-1.webp) and [2: forest, river, coast, pass](phase-12a1r2/before-after-2.webp).
- Repeatable viewpoints: orbit, continent, low orbit, coastline, mountain pass, river bank, bridge, forest and rocks, ridge, NPC scale, NPC running. Sheets for [DESKTOP_HIGH](phase-12a1r2/views-desktop-high.webp) and [LOW_MOBILE](phase-12a1r2/views-low-mobile.webp).
- Continuous descent and ascent on the same globe: [DESKTOP_HIGH](phase-12a1r2/descent-ascent-desktop-high.webp) and [LOW_MOBILE](phase-12a1r2/descent-ascent-low-mobile.webp). The measurements are in [metrics-desktop-high.json](phase-12a1r2/after/metrics-desktop-high.json) and [metrics-low-mobile.json](phase-12a1r2/after/metrics-low-mobile.json).

What the screenshots show:

- Square cells, wall steps and flat blue strips are gone.
- The river has sloped banks and a water surface, and a log bridge crosses it.
- Coasts have sand rims and a shelf.
- Cliff and talus GLBs stand on raised continuous terrain.
- Forests are made of trunk-and-branch GLB trees, and grass, shrubs and stones cover the ground.
- The skinned humanoid stands on the ground and casts a shadow.

### Performance (SwiftShader, 1200×800)

The rows below come from the same `check-planet-exploration.py` views at `LOW_MOBILE`:

| View | Before draws / FPS | After draws / FPS / triangles |
|---|---|---|
| planet | 50 / 30 | 47 / 29 / 16k |
| region | 50 / 37 | 172 / 16 / 97k |
| ground | 7 / 54 | 216 / 12 / 176k |
| free | 10 / 38 | 125 / 10 / 235k |

The baseline did not report triangle counts.

Other measurements from the evidence runs:

- **Ground views.** Up to 540k triangles at `LOW_MOBILE` (river bank, 2.8k GLB instances, 184 draws) and 55k–147k triangles at `DESKTOP_HIGH`.
- **Patch builds.** Average 4.5–5.5 ms (mobile grid) and 8–9.5 ms (desktop grid); the worst single build took 30 ms.
- **Latency.** Request-to-ready time for a patch reached 15–47 s at the worst points, because SwiftShader frames take 0.2–1.4 s and each frame drains one budget. This needs measurement on a real GPU.
- **Memory.** Live geometries peaked at 248 on mobile and 317 on desktop, and fell back to 114 and 214 after returning to orbit; the queue ended with 0 pending. Chromium's `usedJSHeapSize` stayed at about 38 MB, but that API is coarse.
- **Streaming cycles.** Two descent/ascent cycles ran 350–369 builds, evicted 299–320 patches and cancelled 13–220 obsolete jobs.

## Gate assessment

> **Update (authority migration):** large-scale coastlines and host collision are now handled by versioned world rules. They apply to new `natural` worlds and to explicitly migrated checkpoints. See [authority migration](PHASE_12A1R2_AUTHORITY_MIGRATION.md#gate-assessment). The table below records the state before that change.

| Gate | Status |
|---|---|
| Continuous elevation, riverbanks and coastlines replace cells, blocks and flat bands | **Partial.** Local geometry is continuous. Large-scale coastlines still follow the authored fixture: straight bands such as E x ≥ 12 and W abs(x) > 8. The relief can only bend them within about half a cell. Natural continents need a versioned authoritative world model and a checkpoint migration. |
| Ground vertical slice with real GLB vegetation, rocks, materials and an NPC | **Met for the E-face slice**, with visual evidence. Terrain materials use vertex colours and procedural grain, without texture maps. |
| Seamless globe-to-ground and return in one scene | **Met**; see the descent and ascent sequences. |
| Crack-free, streamed, bounded LOD without changing authority | **Mostly met.** Skirts, hole-free cover, the bounded cache and cancellation are tested, and authority is unchanged. Builds run on the main thread, not in workers. Bank and colour transitions can still visibly jump at mid distance, because there is no geomorphing. |
| Browser runtime and critical tests pass, with visual and performance evidence | **Met for local SwiftShader.** No GPU, physical LAN, Android or iPhone measurement was made. |
| Physics integration (trunk, rock and log proxies; NPC placement) | **Partial.** The proxies are deterministic and block the ground observer. The host's NPC movement still uses cell collision only (`hitsSolid`), so a simulated NPC can pass through a decorative trunk. NPC feet follow the relief in the view, but the authoritative profile still reports cell elevations. |

## Known limitations

- The planet radius is 32 m and cells are about 2 m, a constraint of the existing authority. From a 1.65 m eye the horizon is about 10 m away. A realistic planet scale with floating origin is not part of this change.
- The host does not query `relief.ts` or `flora.ts`. Adopting them for authoritative elevation and trunk collision would change world rules, so it needs a versioned migration that records how routes near rocks and boundaries change.
- Ford flooding remains authoritative (tick-based traversal) but has no visual cue.
- Ground views at `LOW_MOBILE` reach several hundred thousand triangles. Density and LOD distances need calibration on real devices.
- Deer and the legacy `?PHASE_12A1_PLANET_DEMO` NPCs keep primitive bodies. That route renders the continuous terrain without props.
- Tree crowns use the catalog's low-poly leaf cards.
- There are no terrain texture maps, cloud volumes or atmospheric scattering.
