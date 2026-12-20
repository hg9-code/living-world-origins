# Test and acceptance plan

## Commands
`npm run typecheck`, `npm run test`, `npm run build`. Run the dedicated process and browser checks separately. The acceptance criteria below include open research and device tests.

## Mandatory AI tests
- Hidden food relocation beyond sight must not change observation.
- A blocked line of sight hides a nearby object.
- Policy interface rejects raw world state by architecture and dynamic tests.
- Animal food consumption and intentional harmful action always denied in target simulator.
- Observational learning only uses events within senses; private memories unchanged.
- Held-out biome and seeds show learning trend compared with untrained baseline; report confidence and repetitions.
- Model candidates violating policy are rejected and rollback tested.

## Distributed tests
- Invalid schema, oversized message, stale model/version, duplicate messages, tampered checksum, corrupted snapshots, peer dropout, leader conflict, offline reconnection.
- Comparison of no-training, local-training and peer-assisted-training on same workload controlling compute and bandwidth.

## Device tests
- iOS Safari and Android Chromium, desktop browsers, Intel/AMD integrated graphics baseline; functional and measured benchmarks, no unsupported compatibility claims.

## Phase 02 regression checks
Run `npm run typecheck`, `npm run test`, `npm run build` and `npm run headless`.
tests/perception.test.ts changes hidden plants and private metadata while
comparing sensory bytes, brain memory and proposals. It also checks imports,
occlusion, audio bins and physical feedback. tests/episode.test.ts replays
100 steps twice for each of 12 seeds and checks 50 continuation steps after
a 103-step checkpoint. It covers safety, bounded buffers and invalid inputs.
See subsequent sections for evaluation and distributed coverage.

## Phase 03
Run `npm run typecheck`, `npm run test` and `npm run build`.
tests/learning.test.ts covers encoding, memory isolation, legal choices,
reward, buffer ordering, episode boundaries, safety, deterministic evaluation,
seed separation, corruption, promotion and rollback. A 40-episode CI run
compares uninterrupted training against a restart after 17 episodes.
Full training remains manual. See [commands](TRAINING_PIPELINE.md).
For browser regression, open the Pages base path, enter Xem NPC, switch
policies, replay, advance the scene, and return to keyboard or touch exploration.

## Phase 04
Run `npm run typecheck`, `npm run test`, `npm run build` and the
[standalone social study](SOCIAL_EVALUATION.md). tests/social.test.ts
covers sensory isolation, simultaneous safety, finite stock, contact,
replay, exchange choices, wildlife, five matched training conditions
and frozen demo parity. Browser checks should switch NPCs, follow,
pause and replay ?ecosystem and verify the glade and ?npc separately.

## Phase 05
Run `npm run test:workers` for real Node threads, deterministic continuation,
transfer ownership, replay bounds, lifecycle faults, privacy, safety,
rollback fixtures and scheduler guards. The complete CI suite includes
these tests. Run [benchmarks](PERFORMANCE_BENCHMARKS.md) separately.

Optional browser check after build and preview with Python Playwright and
Chromium installed, using a fresh disposable context for the corruption test.

```sh
CHROMIUM=/usr/bin/chromium PREVIEW_URL=http://localhost:4173/ python scripts/check-browser.py
```

Include the repository subpath and trailing slash when previewing a Pages build.

## Phase 06
The full suite includes peer validation and timeout tests. Run the
[real two-browser procedure](P2P_TEST_PLAN.md) separately, then
[LAN validation](LOCAL_NETWORK_TESTING.md) with two physical devices
when available. Record failures separately from single-machine results.

## Phase 07

Run `npm run test:planet` for coordinate, replay, Q memory migration, epoch, malformed input, snapshot, quota, timeout and interrupted commit cases. Run `npm run test` for all earlier safety and transport tests. The [browser exercise](PHASE_07_LOCAL_TESTING.md) adds real WebRTC, IndexedDB and Three.js coverage. Complete the physical LAN and cross-engine cases separately before broader deployment.

## Phase 08

Run [the full local procedure](PHASE_08_LOCAL_DEPLOYMENT.md). tests/scaling.test.ts covers six faces, memory, strict checks, observed routes, survey return, ICE settings and animation. tests/election.test.ts runs the actual service with a temporary ledger, restarts it and checks minority and stale-writer rejection. The Chromium suite exercises direct WebRTC and voting across isolated contexts. Physical-device cases remain in the [test matrix](CROSS_DEVICE_COMPATIBILITY.md).

## Phase 09 validation record
Before changes 114 tests passed. Focused stages 1–7 passed with 1, 2, 3, 4, 5, 6 and 9 cumulative cases. Stage 8 includes real sensing, feedback, quota failure, migration, remote replay and prolonged safety regression. The long test caught a distant cue attribution bug. Require a near cue before a cognitive intake proposal.

|Validation|Result|
|---|---|
|npm run typecheck|PASS|
|npm run test|PASS · 128 tests, 13 suites|
|npm run build and GitHub Pages base build|PASS|
|npm run eval:cognition|PASS · [measurements](COGNITIVE_EVALUATION.md)|
|Chromium check-cognition.py|PASS · 151.0.7922.34, IndexedDB, file recovery, worker lease and narrow screen|
|Chromium check-browser, check-profiles, check-planet, check-peers, check-scaling|PASS|
|Physical Android, iPhone Safari and integrated GPU measurements|NOT EXECUTED|
|Live multi-hop cognitive migration with a network partition|NOT EXECUTED · separate controlled migration, worker delegation and failure tests|

See [instructions](PHASE_09_LOCAL_TESTING.md). For regression, verify checksum rejection, role isolation and identical timed trajectories for an unchanged seed. Timing fields may vary.

## Phase 10 validation

[CI](../.github/workflows/ci.yml) runs typecheck, unit tests and build on Node 20.19.2 and 22. A separate Node 24 job runs the host process tests. The browser smoke and benchmark require separate runs.

Reviewed main at `de7eb2b` on Linux with Node 24.22.3. See [process and browser reproduction](HOST_RECOVERY_TESTING.md). Measurements below are individual runs. Earlier samples in the host guide are independent.

|Check|Observed result|
|---|---|
|`npm ci --prefer-offline`, `npm run typecheck`|PASS. TypeScript coverage excludes Node .mjs entry points.|
|`npm run test`|PASS, 130 tests across 14 files in 13.68 s.|
|`npm run build`|PASS, production build in 2.37 s.|
|`npm run headless`|PASS, finite episode runner exited successfully.|
|[Process checks](../scripts/check-host.mjs) via `npm run test:host`|PASS, no-client tick 0 to 19, duplicate and copied directory refusal, redundant recovery, manual and live transfers, quorum loss, cancellation, partition and stale writer refusal. Crash recovery observed at tick 41 after tick 40 in 2.51 s.|
|[Security checks](../scripts/check-host-security.mjs) in the same command|PASS, TLS commits, rejection of untrusted certificates, insecure LAN configuration, unauthorized controls and invalid exports. Direct restore, receipt and independent forks passed.|
|`npm run benchmark:host`|PASS, 10,000 in-memory ticks in 17.50 s wall and 17.87 s CPU. Largest snapshot 10,269 bytes, sampled peak RSS 163,483,648 bytes. Excludes persistence, transport and rendering.|
|[Chromium smoke](../scripts/check-host-browser.py) against production preview|PASS, tick 46 to 66 while closed. Viewer reconnected after host restart at tick 86.|
|Additional manual migration check using the CLI and Chromium on loopback|PASS, A paused at tick 28 term 2. After manual export, A shutdown, local file copy and B import, the same viewer showed B paused at tick 28 term 4. Same session and equal six region records including brains and stocks after excluding owner and verifying each epoch advanced by one. Reload after resume showed B at tick 40.|

The [historical failures](PHASE_10_REVIEW_REPORT.md) for cloned directories and direct restore did not recur. No failing command in this run. Physical two-PC file transfer, browser trust across the LAN, Windows/macOS, hardware power loss, whole-disk failure and mobile performance were **NOT EXECUTED**. Follow the [acceptance checklist](HOST_RECOVERY_TESTING.md#physical-acceptance-checklist) before signing off deployment.

## Phase 11 validation

- Stage 1 at d0fe573 passed typecheck, 130 legacy tests, production build, headless startup and process recovery. Physical deployment gates remain open.
- Stages 2–5 exercised depleted stock, suitability, heredity, neutral draws and mortality. Stages 6–10 exercised limits, seams, hazards, flooding and private detours. The initial integrated recruitment test failed when repeated satiated eating exhausted the patch. A need threshold fixed that scenario. A separate stationary-contact correction removed false blocked feedback. Results in the [study](CULTURAL_VS_GENETIC_EVOLUTION.md) use the corrected code.
- Stage 11 passed legacy host security tests, new checkpoint validation, transfer of private state and a two-cycle [soak](PHASE_11_BENCHMARKS.md). An early ecology process run timed out at coordinator recovery during active edits. The cause was not isolated. Two subsequent runs on unchanged simulation code passed recovery, including handoffs at ticks 129 and 128 after recruitment. Keep this failure under observation.
- Stages 12–13 passed TypeScript, 149 tests in 15 files, production build, both headless evaluations and Chromium local reload, navigation and narrow layout. A live local ecology viewer showed tick 44 and the exported checkpoint passed CLI validation at tick 54. See [commands](PHASE_11_LOCAL_TESTING.md) and [route results](PLANET_NAVIGATION_EVALUATION.md).
- NOT EXECUTED on physical LAN, independent remote ecology workers, native Windows/macOS and mobile hardware. A narrow Chromium viewport does not establish phone compatibility.

## Phase 12A.1R

The embodiment suite exercises patch allocation, repeat coarsening, geometry disposal, polar ground motion and water rejection. The [Chromium script](../scripts/check-planet-exploration.py) checks free translation and the return to orbital coverage.

## Phase 12A.1R.2

- **Relief.** `tests/relief.test.ts` checks:
  - determinism;
  - that all 6,534 cell centres keep their land/water class and bed depth;
  - continuity across face seams, by shrinking the step;
  - walkable slopes on grass and forest;
  - mountain and pass shape.
- **Flora.** `tests/flora.test.ts` checks:
  - that placement doesn't depend on patch splits;
  - that water never holds vegetation;
  - the rock-cell boulder and the bridge deck;
  - trunk proxies.
- **LOD.** `tests/terrain-lod.test.ts` checks:
  - full face coverage at one build per frame;
  - bounded eviction and cancellation;
  - skirt depth against coarse/fine edge mismatch;
  - that `physicalTerrain` is unchanged by LOD activity.
- **Browser evidence.** `scripts/check-terrain-visual.py` records repeatable orbit, ground and NPC views, two descent/ascent cycles and per-view metrics.
- Results at this change are recorded in [the phase report](PHASE_12A1R2_TERRAIN.md#validation): 169 tests, host, ecology host, identical `eval:terrain` routes, and restoration of a legacy checkpoint at tick 768. All browser runs used SwiftShader. No GPU or mobile device was tested.

### Authority migration

- **Rules and migration.** `tests/authority-migration.test.ts` checks:
  - that legacy rules equal the fixture;
  - `continents-1` determinism and shape;
  - that relief agrees with the cells at every centre;
  - relief, depth and trunk blocking, with stable obstacle ids;
  - `authorize` under each model;
  - version 1 and version 2 creation, and the radius presets;
  - that migration is deterministic, preserves identity, memory and history, and reports every change;
  - radius migration;
  - restoration of a local legacy checkpoint;
  - a 160-tick natural-world invariant with no NPC inside a proxy or in deep water.
- **Collision table.** `tests/flora.test.ts` checks the collision table against `catalog.json`.
- **Manual runs:**
  - `npm run world:migrate` on `runs/host-8790/transfer.json`, then `sim:host fork --import` and `restore`;
  - `sim:host start --world natural --radius 128 --model ecology`, plus the refusal cases;
  - `scripts/check-terrain-visual.py` with `WORLD=legacy|natural` and `RADIUS=32|128`.
- **Results:** see [authority migration](PHASE_12A1R2_AUTHORITY_MIGRATION.md#validation).

### Terrain performance profiling (OPT.1)

- `tests/terrain-profiler.test.ts` checks that profiling on and off yields byte-identical legacy and natural geometry with the same LOD and build counts. It also checks that live byte accounting returns to 0 after dispose, and that p95 is reported only for n ≥ 20.
- Benchmarks are manual and not part of `npm test`: `node --expose-gc scripts/bench-terrain.mjs` and `scripts/profile-terrain-browser.py`. See [the report](performance/PHASE_12A_OPT1_REPORT.md#reproduction).

### Worker terrain streaming (OPT.2)

- **Byte gate.** `tests/fixtures/terrain-reference.json.gz` holds SHA-256 digests of every geometry array of 5,628 patches. It was written from the unmodified OPT.1 builder (commit `e7a27f5`) and must never be regenerated to hide a mismatch. `node scripts/terrain-reference.mjs --check tests/fixtures/terrain-reference.json.gz` rebuilds all of them through `terrainTiles()` and the pure builder.
- **`tests/terrain-workers.test.ts` (13 tests):**
  - the pure builder against a sample of the reference (every world, radius, resolution, face and depth); palette and patch edge against Three.js; exact buffer sizes;
  - the scheduler with fake ports: priority, distance and arrival ordering; one job per worker; dispatch on completion without a frame; no duplicate requests; priority updates; aging against starvation; queue bound; stale rejection after camera moves and world switches; crash, restart, retry and main-thread fallback; reply validation;
  - zero-copy transfer (sender buffers detach); real Node worker threads (`scripts/terrain-port.mjs`): reference bytes with transferred buffers; hole-free coverage every frame through camera moves; worker and main-thread output equal; no main-thread patch build after the roots; a world switch; bounded cache; live bytes back to 0.
- **Manual:** `scripts/bench-terrain.mjs --workers N --frame-ms F`, `scripts/profile-terrain-browser.py` with `WORKERS=...`, and `scripts/check-terrain-visual.py` with `CONVERGE=1` and `EXTRA_QUERY=&terrainWorkers=N`. See [the OPT.2 report](performance/PHASE_12A_OPT2_REPORT.md#reproduction).

### Worker prop streaming and shader warm-up (OPT.2R)

- **Byte gate.** `tests/fixtures/props-reference.json.gz` holds 4,221 patch prop sets (67,484 instance slots) recorded through `terrainTiles()` with a stand-in GLB library:
  - asset/LOD/part order, instance counts and the SHA-256 of every `instanceMatrix`;
  - bounding spheres and shadow flags;
  - legacy and natural worlds, R 32/128/512, dense and sparse profiles, every face plus a seam and a corner, at ground level and 60 m.

  It was written from the unmodified OPT.2 code (commit `21a7f9d`) and must never be regenerated to hide a mismatch. `node scripts/props-reference.mjs --check tests/fixtures/props-reference.json.gz` rebuilds all of them through `terrainTiles()` and the pure prop builder.
- **`tests/prop-workers.test.ts` (11 tests):**
  - **pure builder:** against a reference sample; exact matrix buffer size;
  - **protocol:** request and reply validation, including malformed groups, counts, LODs and non-finite matrices; zero-copy matrix transfer;
  - **scheduler:**
    - main-thread fallback through the same builder, building queued terrain before props (the OPT.2 order);
    - refinement terrain dispatched before props;
    - stale props rejected after camera moves and epoch changes;
    - crash, restart and retry, then fallback after repeated crashes;
  - **real Node worker threads:**
    - reference bytes;
    - `terrainTiles()` with props through camera moves and eviction, with no placement query on the main thread, output equal to the main-thread path and no duplicate prop groups;
    - live bytes back to 0;
    - a world switch checked against the reference.
- **Manual:**
  - `scripts/bench-terrain.mjs --props 1`;
  - `scripts/profile-terrain-browser.py` with `COMPLETE=1`, `WARMUP=off,async,sync` and `EXTRA_QUERY=&terrainPredict=0` (start-up long tasks, first frame, full-scene completion, worker heaps);
  - `scripts/check-terrain-visual.py` with `CONVERGE=1`, which also waits for props.

  See [the OPT.2R report](performance/PHASE_12A_OPT2R_REPORT.md#reproduction).

### Seamless terrain LOD and geomorphing (OPT.3)

- **Byte gates kept.** Both reference fixtures stay unregenerated and pass with 0 failures.
  - The two reference scripts drive `terrainTiles()` with `geomorph: false, mergeFactor: 1`, which is the unmorphed geometry and the pre-OPT.3 selection the fixtures were recorded with.
  - The pure builders are compared as before. OPT.3 adds arrays and never changes the builder's own arrays.
- **`tests/terrain-geomorph.test.ts` (10 tests; the suite is 219 tests in 25 files):**
  - **render-only data:** builder arrays unchanged; interior shading normals equal the builder's;
  - **parent correspondence:** every child vertex lies on its parent's rendered triangles (≤ 1 mm), and even vertices are the parent's vertices;
  - **unit normals:** shading and morph normals are unit length on every face, including the three-face cube corners, where the builder normal is kept (regression for black NaN cells found in the first OPT.3 screenshots);
  - **side bits** and sunk skirts;
  - **seams:**
    - same-level neighbours inside a face and across all cube-face edges share border positions exactly, and their shading normals agree (max 0.0000° against 124° for builder normals);
    - a stitched side lies on the coarser neighbour's edge, inside a face and across every cube-face edge (1.4 µm against 0.35 m unstitched);
  - **hysteresis:** 0 shown-set changes over 60 jittered frames at a split threshold (59 without);
  - **timed morph:** refine and coarsen with no holes on any face; first insertion at the parent shape; bounded per-frame morph steps; settles back to the 6 roots;
  - **stitching and bounds:** stitching across cube faces near a corner; a patch count bounded under rapid zoom;
  - **authority:** physical heights, relief samples and shown position bytes are identical with geomorph on and off.
- **Adjusted:** worker/props equivalence tests replay the same camera path inline, because hysteresis makes the shown set depend on camera history. Teleport tests step a test clock until the geomorphed collapse completes. Transfer counts include the 3 new arrays.
- **Manual:**
  - `node scripts/lod-transitions.mjs` (headless, deterministic): rendered-surface pop per frame (m and px), border cracks and shown-set churn on four camera paths, at R 32/128/512, for OPT.3 and for `geomorph: false`;
  - `scripts/check-lod-transitions.py`: the ten browser viewing scenarios with filmstrips and a terrain-stats timeline;
  - `docs/performance/opt3/data/scan-black.py`: counts pure-black canvas pixels in screenshots (NaN shading or holes);
  - `scripts/profile-terrain-browser.py` with `EXTRA_QUERY=&geomorph=0` to compare against the morph-free selection in the same build.

  See [the OPT.3 report](performance/PHASE_12A_OPT3_REPORT.md#reproduction).

### Planetary scale, materials, geography and migration (OPT.4)

- **Byte gates.**
  - The legacy fixtures (`terrain-reference.json.gz`, `props-reference.json.gz`; legacy + natural, R 32/128/512) are unchanged and still pass with 0 failures.
  - natural2 has its own fixtures (`terrain-reference-natural2.json.gz`, `props-reference-natural2.json.gz`), checked with `--worlds natural2`.
  - Intentional differences between world versions live only in separate fixtures. None is regenerated to hide a mismatch.
- **`tests/terrain-material.test.ts`.**
  - At same-level, 2:1 mixed-level, cube-face edge and three-face corner boundaries (natural R 32 and natural2 R 128), the same surface point gets the same colour (≤ 1/65535) and splats (≤ 1/255) from every patch.
  - Odd border morph targets equal the coarser side's interpolation.
  - The builder arrays are unchanged, the output is deterministic, and the OPT.3 arrays are measured disagreeing at the same boundaries.
- **`tests/opt4-world.test.ts`.**
  - continents-1 is unchanged (forced land at face centres).
  - continents-2 is deterministic, has ocean face centres and uneven land, and every region gets an open-land site on its own face.
  - relief-2 equals relief-1 at R 32 and scales with the radius.
  - trunks-2 density and site clearings hold.
  - natural2 worlds start valid at R 32/128/512.
  - natural2 NPCs never end a tick in deep water or inside a trunk proxy.
  - legacy → natural2 migration (R 128, `anchor`) is deterministic and leaves the source untouched. It re-anchors exactly the 12 resource patches, keeps NPC identity, memory, brain, vitals, life and events, strands nobody, and its result advances.
  - Forged checkpoints are rejected even with a correct hash: legacy anchors under natural2 rules, natural2 anchors under continents-1 rules, and unknown rule ids.
  - Geography and relief digests agree across separate processes.
- **`node scripts/check-world-migration.mjs` (CLI end to end).**
  - Migration with a 0600 backup and a report; the source stays untouched.
  - Overwriting, tampered input and unknown models are refused, and nothing is written.
  - Verified rollback to a new path; a forged backup name and an existing path are refused.
  - Interrupted runs: a stale `.partial` file is removed, and SIGKILLs at 0.15–2.6 s never leave an unverified final file. Reruns are identical.
  - A fresh host adopts the migrated checkpoint with `sim:host fork --import`.
- **`node scripts/check-host.mjs --world natural2 --radius 128`**, also with `--ecology`, runs the full coordinator/replica sequence on a natural2 world: planned and live authority transfer, manual import, crash recovery, quorum loss, coordinator recovery, interrupted handoff rollback and TCP partition with stale-writer refusal. The world rules, radius and resource anchors must agree on every replica.
- **Adjusted tests.**
  - `terrain-lod`: the cache test dwells 8 instead of 3 frames per spot. OPT.4's next-level-first scheduling builds almost nothing that is later hidden in 3 frames; the bounded-cache and eviction assertions are unchanged.
  - `terrain-profiler`: a stepping clock instead of wall time, because geomorph progress made the profiler-on and profiler-off runs depend on frame duration.
  - Worker protocol tests cover the `render`/`terrain`/`collision` request fields and packed material replies (20 transfers).
- **Benchmarks (manual).**
  - `node scripts/lod-bench.mjs`: `select()` stages, and streaming latency at a fixed number of builds per frame.
  - `node scripts/lod-transitions.mjs --depth auto`: also reports colour pop.
  - `node scripts/patch-cost.mjs`: build, morph and material cost per patch.
  - `node scripts/material-seams.mjs`.
  - `OPT4=1 python scripts/check-terrain-visual.py`: face-edge, seam close-up and revisit views.

  See [the OPT.4 report](performance/PHASE_12A_OPT4_REPORT.md#reproduction).

### Three continents and ecosystems (OPT.4R)

- **`tests/continents3.test.ts`** (seeds 73 and 1–9 unless noted):
  - Exactly three major landmasses (≥ 5 % of land), one per continent id, with land shares within 2 % of 40/35/25 %. Minor islands stay under 2 % of land, and no landmass mixes two continents.
  - Area-weighted planet shares: ocean (including lakes), mountains/hills and plains each within 0.5 % of 60/20/20 %. Every continent has both mountains and plains.
  - Separation:
    - no land of two continents within two cells;
    - on the continuous field, every great circle between two continent centres passes through ocean before the continent changes.
  - Continent ids are deterministic. They agree between cells and the continuous field. The geography, relief and atlas digest agrees across processes.
  - Rivers:
    - downstream chains stay on one continent and end in its sea or lake;
    - each continent has at least 3 basins, main rivers, headwaters and mouths;
    - over 80 % of river sources are in or next to mountains/hills;
    - rapids and waterfalls are deep river reaches.
  - Continental ecosystems differ through their configuration, measured on every seed:
    - mountain share C > B and A > B;
    - forest A, C > B;
    - grassland B > A, C;
    - rapids and waterfalls per area C > B;
    - rockfall hazard C > B.
  - Species-1:
    - unique ids and valid continents;
    - only plant food;
    - humanoids on every continent;
    - referenced GLBs exist, and the missing animal models (deer, ibex, hare) are reported;
    - every present species/continent pair has suitable cells;
    - `speciesAt` never lists a species outside its continents.
  - Each continent has a suitable spawn region on its main landmass, without hazard, with a standable point at R 32/128/512.
  - Cross-face continuity:
    - elevation, coastline and continent agree across cube-face edges;
    - every continent spans at least two faces;
    - coastlines are not concentrated on face edges;
    - region shares sum to 1, and some regions hold two continents.
  - natural3 worlds start valid at R 32/128/512 and record their continents. NPC memories equal those of a natural2 world and never name a continent.
  - natural3 NPCs never end a tick in deep water or inside a trunk proxy.
  - Restore rejects checkpoints whose continent record is relabelled, moved or missing, a natural2 world carrying continents, and continents-3 rules without ecosystem and species rules.
  - legacy → natural3 and natural2 → natural3 migrations:
    - deterministic; the source is untouched;
    - identity and memory are kept, and every actor is accounted for;
    - a position changes only if the report lists the actor;
    - the record is added, and the result advances.
  - natural3 → natural2 removes the record, with a report note.
- **`node scripts/check-world-migration.mjs natural3`**: the end-to-end CLI checks of OPT.4 (backup, refusals, rollback, interrupted runs, host adoption) with natural3 as the target.
- **`node scripts/check-host.mjs --world natural3 --radius 128`** (also with `--ecology`): the coordinator/replica sequence, asserting identical rules, radius and continent records on every replica.
- **Byte gates.** natural3 has its own fixtures (`terrain-reference-natural3.json.gz`, `props-reference-natural3.json.gz`, `--worlds natural3`). The legacy and natural2 fixtures are unchanged.
- **Manual.**
  - `node scripts/continents-report.mjs`: statistics per seed.
  - `python scripts/check-continents-visual.py`: orbit, overlay and per-continent ground views.

### Highlands, water surfaces and wildlife (OPT.4R, natural4)

- **`tests/highlands.test.ts`** (17 tests; seeds 73, 1, 2, 5 unless noted):
  - continents-4 keeps the continents-3 continents, land shares and the 60/20/20 split exactly. Plateaus, mesas, valleys and meadows count as mountains/hills.
  - Highland identities, checked per seed:
    - A has forested plateaus and valleys;
    - B has at least 3 mesas;
    - C has rocky plateaus and tarns, and more meadow than B;
    - the highland landforms stay a minority of each continent's mountain class.
  - Rivers:
    - every river link runs level or downhill (`level`);
    - every river reaches the sea or a tarn;
    - waterfalls and rapids sit at level steps;
    - tarns hold one level water surface.
  - relief-3 water surfaces: the surface follows the river and lake levels, and banks keep water off dry ground.
  - Authoritative water: deep or fast water blocks walkers; fords do not.
  - trunks-3: no tree, rock or log floats or is buried; trees and logs never stand on cliffs or in water.
  - species-2 / ecosystems-2:
    - every highland biome exists;
    - every fauna species has a locomotion;
    - diets are plants only (grass, berry, shrub);
    - spawn regions are never on cliffs or ridges;
    - creature GLBs exist.
  - Wildlife founders: every species is on its continents, on standable ground (walkers) or a valid perch, deterministically.
  - Birds:
    - 3D paths never enter terrain, water or a canopy;
    - at least 80 % of landing attempts succeed (perch tree, open ground, cliff).
  - Ibex and hare move only within their slope, step and wading limits.
  - natural4 worlds:
    - valid and deterministic;
    - wildlife stays inside its region;
    - region views validate;
    - snapshots stay ≤ 64 000 bytes after 80 ticks;
    - region crossings happen.
  - Fencing rejects teleported, duplicated or wrongly aged wildlife.
  - Migration:
    - natural3 → natural4 adds wildlife and keeps NPC identity and memory;
    - the way back lists every removed entity.
  - Restore refuses natural3 worlds carrying wildlife and mixed rules.
  - The geography, relief and water digest agrees across processes.
  - Wildlife step cost is bounded.
- **`node scripts/assets/creature-pose-check.mjs`**: three.js CPU skinning of every creature clip at 16 phases.
  - Quadruped feet stay on the ground in IDLE, WALK and GRAZE; no pose sinks below it; REST lies on the ground; GRAZE lowers the head.
  - Bird: PERCH and PECK keep the feet on the perch with the wings folded; FLAP moves the wing tips.
- **`npm run assets:validate`**: the strict creature branch (rig, joints, weights, clips, source, licence).
- **`node scripts/check-world-migration.mjs natural4`** and **`node scripts/check-host.mjs --world natural4 --radius 128`**: as for natural3, plus identical fauna and population records on every replica.
- **Byte gates.** natural4 has its own fixtures (`*-natural4.json.gz`). The legacy, natural2 and natural3 fixtures are unchanged.
- **Manual.**
  - `node scripts/highlands-report.mjs`: highland and hydrology statistics per seed.
  - `node scripts/wildlife-bench.mjs`: host cost of natural4 against natural3.
  - `python scripts/check-highlands-visual.py`: the 20 browser evidence views.

### Maritime vehicles and cargo, natural6 (OPT.4R.4-M2)

- **`tests/m2.test.ts`** (10 tests, seed 73):
  1. catalog limits;
  2. pure capacity checks (seats, pen sizes, cargo, payload, heel);
  3. natural6 rules exist as a whole;
  4. sailboat A → B → C → A (arrivals, fence, conservation, region ownership, landing, mid-voyage restore replays to the same digest);
  5. fencing (non-owner, stale epoch);
  6. coastal boat with a hare (identity kept, ocean refused);
  7. river raft at R 512 (sea refused, arrival, exhaustion drift);
  8. tampered checkpoints refused;
  9. natural5 ⇄ natural6 migration;
  10. GLB anchors equal the catalog profiles.
- **`npm run test:m2-host`**: real host from a mid-voyage checkpoint, SIGKILL, recovery, continuation; one vessel, same crew and cargo, no teleport.
- **`node scripts/check-world-migration.mjs natural6`** and **`node scripts/check-host.mjs --ecology --world natural6 --radius 128`**.
- **Manual.**
  - `npm run m2:scenarios -- m2-evidence/checkpoints`: scenario checkpoints and benchmarks.
  - `python scripts/check-m2-visual.py`: the 13 browser views.

### Planner runtime and LAN 3D demo (OPT.4R.4-M2R.1)

- **`tests/m2r1.test.ts`** (5 tests): route digest and ready tick; the same acceptance tick and digest with results available 0, 3 ticks or exactly at the ready tick; a result late by 5 ticks is accepted on arrival and logged; a pre-M2R.1 request (no schedule) is accepted at `due`, an unknown schedule is refused; browser worker executor with a fake Worker (same digest as inline, cancel/ignore, crash retry, fallback after repeated crashes, hang timeout, no-Worker fallback, full queue).
- **`npm run test:m2r1-host`**: the bundle has no imports and no Vite; digest equality TS inline = bundle in-process = bundled worker; per-process memory of bundled vs Vite workers (2 fresh processes each); two hosts (worker vs inline executor) forked from the same pending-plan checkpoint make identical decisions to the same tick.
- **`npm run test:lan-demo`**: strict CLI (public bind, wildcard, bad port refused before any host starts), startup and printed URL, Host-header spoof 421, traversal and dotfiles, read-only endpoints, host port loopback-only, two viewers with identical frame bytes, telemetry limits, reconnect with Last-Event-ID, second launcher reuses the host, second host on the same directory refused, shutdown and resume of the same world.
- **Manual.**
  - `python scripts/check-m2r1-browser.py` (BASE = a localhost preview): Web Worker vs main-thread planning in the page: long tasks, rAF gaps, acceptance tick and digest.
  - `python scripts/check-lan-demo-visual.py` (LAN_URL = a running `demo:lan`): three browser viewers (desktop MEDIUM, phone MOBILE_LOW, desktop HIGH), sync delay, independent cameras, reconnect, read-only, insecure-origin behaviour, PHASE_12A_LAN_3D_DEMO views.
  - Physical devices (second computer, Android, iPhone, GPU): not automated; record device, browser and results by hand.

### Asynchronous maritime planning and reservations, natural7 (OPT.4R.4-M2R)

- **`tests/m2r.test.ts`** (9 tests, seed 73):
  1. natural7 rules (`vessels-2`), natural6 unchanged;
  2. a voyage files a request with every field; the order appears only at the due tick; berth pending → held;
  3. stale results (epoch, payload, hull moved, too many attempts), worker failure and timeout: no order, berth released;
  4. hull-aware routes: deterministic, slice-independent, pass the sweep, the physics outline floats at every waypoint;
  5. natural7 sailboat A → B → C → A: 3 arrivals, 0 held moves, conservation, landing reservation, mid-voyage restore = uninterrupted;
  6. a checkpoint with a pending plan: a new engine re-submits it and reaches the same world; stop cancels it;
  7. reservations: refused shared landing, berth clash, tampered records refused;
  8. river raft on the hull-scaled grid;
  9. natural6 ⇄ natural7 migration (refused with a pending plan).
- **`npm run test:m2r-host`**: worker route = inline route; worker crash (retry, then failed), hang (timeout, thread terminated), cancellation; `fork --import` of a pending-plan world (epoch bump → stale → replanned); SIGKILL mid-search; recovery re-submits and accepts; same vessel, crew and cargo; no teleport.
- **`node scripts/check-world-migration.mjs natural7`** (legacy → natural7, natural6 ⇄ natural7 through the CLI, pending plan refused) and **`node scripts/check-host.mjs --ecology --world natural7 --radius 128`**.
- **Manual.**
  - `npm run m2r:scenarios -- m2r-evidence/checkpoints`: natural7 scenarios, natural6 comparison, host tick blocking (inline vs worker), hull check cost.
  - `python scripts/check-m2r-visual.py`: the 12 browser views.

### Wildlife performance, continental populations and natural5 (OPT.4R.4-M1)

- **`tests/m1.test.ts`** (8 tests, seed 73, R 128):
  - `flora.solids` gives the same touching proxies, in the same order, as `obstacles` for 160 land points × 3 body radii; `flora.trees` equals the in-disc obstacle trees.
  - continents-5: same continents, classes and 60/20/20 split as continents-4; CONTINENT_B plateau share > 2.5×, more plateau groups and grassland plateau cells; plateaus inside the mountain class; A and C highlands identical (seeds 73, 1).
  - trunks-4: the five alpine GLBs are in the catalog with three LODs, CC0 and no collision; every alpine placement is grounded (base ≤ ground), dry (`depth` 0), never on ice, cold ground or cliffs; trunks-3 has none.
  - founders-1: one site per continent on three distinct faces, each standable, dry, on its continent, slope and reachability within the limits; every founder standable and reachable from the site; B on a plateau; R32 refused.
  - natural5 worlds: founders with minds, populations listing them, deterministic 30-tick replay, no founder moves faster than walking, checkpoint round trip ≤ 64 000 bytes.
  - natural5 rules exist only as a whole; natural4 unchanged.
  - natural4 → natural5 migration: NPC memory, brain and vitals and wildlife identities kept; founders and genomes added; deterministic; the migrated world advances; dropping founders from an ecology world refused.
- **`node scripts/check-world-migration.mjs natural5`**: the natural4 CLI checks plus natural4 → natural5 → natural4 (NPCs and wildlife kept, founders added then listed as removed).
- **`node scripts/check-host.mjs --world natural5 --radius 128`**: replicas agree on rules, continents, fauna, populations and founders (unique, identical).
- **Byte gates.** legacy/natural, natural2, natural3 and natural4 terrain and props fixtures pass unregenerated; natural5 has its own (`*-natural5.json.gz`, written once).
- **Determinism.** `node scripts/wildlife-replay.mjs <world> <R> 120` digests equal `main` for legacy, natural, natural2, natural3 and natural4.
- **Manual.** `node scripts/wildlife-profile.mjs natural4 128 120` (tick p50/p95/max, per-species cost, query counts, memory), `node scripts/wildlife-bench.mjs 128 120 natural3,natural4,natural5`, `node scripts/highlands-report.mjs 73,1,2,3,4 continents-5`, `python scripts/check-m1-visual.py` (12 browser views).
