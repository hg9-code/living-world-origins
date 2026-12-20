# Phase 12A.1R.2-OPT.4R.4-M1: Wildlife and Continental Populations

**Status: implemented, tested headless (deterministic) and in Chromium with SwiftShader. PHYSICAL GPU: NOT TESTED.**

- Vehicles, M2, OPT.5 and Phase 12A.2 have not started. No RL algorithm or training was added.
- The Phase 12A.1R.2 gate stays open (no physical GPU or mobile measurements).
- Every older world keeps its exact behaviour: legacy, natural, natural2, natural3 and natural4 replay digests equal `main` (33e4ea8), and all eight terrain and props byte fixtures pass unregenerated.

All headless numbers: seed 73, Node 24.24.0, one thread on this development machine, wall clock. Raw data is in [`opt4r4/data/`](opt4r4/data/).

## Summary

| Part | Result |
|---|---|
| A. Wildlife performance (natural4, R 128, 120 ticks) | engine tick p50 **30.1 → 11.1 ms (−63 %)**, p95 **68.3 → 19.3 ms (−72 %)**, worst **107.8 → 26.3 ms (−76 %)**; wildlife-only tick p50 **5.81 → 3.82 ms (−34 %)**; identical replay |
| B. Continental populations | `founders-1`: 2 founders on each of CONTINENT_A, B, C (configurable 1–3), each group in its own region; all 10 seeds pass at R 128; R 512 passes; R 32 refused |
| C. B plateaus | `continents-5`: CONTINENT_B plateau share **0.53 % → 3.33 %** of B's land (seed 73), plateau groups 2 → 11; split, layout, A and C unchanged |
| C. Alpine vegetation | 5 new GLBs × 3 LODs (`trunks-4`), 3 323 placements at R 128, all grounded and dry |
| C. Wildlife visuals | hare, deer, ibex and bird GLBs refined; same rigs (12 / 14 joints), names and clips |
| D. Compatibility | natural4 ⇄ natural5 migration, legacy → natural5; host replicas agree; no duplicates, no lost memories |
| E. Tests | typecheck, 270 / 270 unit tests, build, host CLI, assets, host, ecology host, natural4 / natural5 host, all migration targets: **PASS** |

## Baseline (before any change)

Branch `feature/phase-12a1r2-opt4r4-m1` from `origin/main` 33e4ea8 (PR #30 merged), Node 24.24.0.

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | **FAIL 1 / 262**: `tests/embodiment.test.ts` "hierarchical detail releases its geometry when leaving the surface" timed out at 5000 ms under load; it passes alone and in the final run |
| `npm run build` | PASS |
| `npm run test:host-cli` | PASS |
| `npm run assets:validate` | PASS (20 assets, 60 files) |
| `npm run test:host` | PASS |
| `npm run test:ecology-host` | PASS |
| `node scripts/wildlife-bench.mjs 128 120` | natural3 3.21 / 7.67 ms (p50 / p95), natural4 31.13 / 73.24 ms, 29 wildlife |

## A. Wildlife performance

### Profile first

`scripts/wildlife-profile.mjs` (new) runs the engine (tick p50 / p95 / max) and then `stepWildlife` alone with counters on `relief.sample` and the flora queries, per species and per state. An inclusive CPU profile of the engine tick on `main` showed:

| Path | Share of the tick |
|---|---|
| bird floor (`floorAt → trees → base3 → sample`) | 18 % |
| walker `blocked → obstacles → within → base3` | ≈ 15 % |
| `blocked → sample` | 7 % |
| `floorAt → groundAt` | 6 % |
| `updraft` | 5 % |
| `validateRegion` / `validateWorld` / `migrate` | ≈ 6 % |

The dominant cost was **cold placement generation**: as animals and birds enter new cells, `obstacles` asks for a rectangle `radius + 3 m` wider than needed, and every candidate in it pays a relief sample, two slope samples and four support samples before most are rejected by their habitat probability. Warm (memoised) ticks were already 3× cheaper.

### Changes (all semantics-preserving)

1. **Numeric memo keys** (face, layer, i, j packed into one number) instead of string keys for the three placement memos (bounded at 400 000 entries each, as before).
2. **Habitat choice before slope** in `base3`: `choose` does not read the slope and the slope draws no random numbers, so every kept placement is identical; the 90° rock layer skips the slope entirely.
3. **Cell-level probability bounds** (`Layer3.bound`): from the cell kind, landform and treeline alone, an upper bound of the probability `choose` compares its first draw with. The first draw is peeked from the same deterministic generator; if it exceeds the bound, the candidate is rejected exactly as `choose` would have rejected it, without any relief sample (trees, wood, alpine).
4. **Exact-disc queries.** `flora.trees(v, m)` (bird floors, canopies) and `flora.solids(v, m)` (`blocked`, `standable`) visit only the grid cells that can hold a base within `m` of `v` (a candidate lies inside its own cell) and run spacing only for bases inside the disc. `solids` returns proxies in `obstacles` order (landmarks, then layers, rows), and `blocked` asks for `radius + 2 m` (the largest proxy reach: a 1.67 m cliff block or a log end 1 m from its base), so the **first touching proxy is identical**. `tests/m1.test.ts` checks this for 480 point/radius pairs.
5. **One relief sample per `blocked` step**: the step's sample is reused for the water depth and current.

Rejected: changing the bird updraft or `groundAt` sampling (it would change trajectories); caching wildlife decisions (non-semantic only if keyed on the full state).

### Before and after

`node scripts/wildlife-bench.mjs 128 120` and `node scripts/wildlife-profile.mjs natural4 128 120`, `main` worktree vs this branch, run one after another on an idle machine ([wildlife-bench.json](opt4r4/data/wildlife-bench.json), [wildlife-profile.json](opt4r4/data/wildlife-profile.json)):

| natural4, R 128, 120 ticks | main 33e4ea8 | M1 | Change |
|---|---|---|---|
| Engine tick p50 (profile run) | 30.14 ms | 11.08 ms | −63 % |
| Engine tick p95 | 68.28 ms | 19.25 ms | −72 % |
| Engine tick worst | 107.83 ms | 26.33 ms | −76 % |
| Engine tick p50 / p95 (bench run, ecology) | 30.51 / 71.50 ms | 10.89 / 18.20 ms | −64 % / −75 % |
| Wildlife-only tick p50 / p95 / max (warm) | 5.81 / 10.43 / 12.99 ms | 3.82 / 5.96 / 9.14 ms | −34 % / −43 % / −30 % |
| Relief samples per tick (wildlife) | 181 | 154 | −15 % |
| Flora queries per tick | 36 | 36 | same queries |
| Placements returned per tick | 195 | 28 | −86 % |
| ms per tick: hare / ibex | 2.17 / 1.04 | 0.81 / 0.46 | −63 % / −56 % |
| ms per tick: finch / chough / gull | 1.28 / 0.58 / 0.65 | 1.12 / 0.60 / 0.75 | −12 % / ≈ / ≈ (noise) |
| Region crossings | 94 | 94 | same |
| Below-ground entities | 0 | 0 | same |
| Snapshot | 19 517 B | 19 517 B | byte-identical world |
| natural3 tick p50 / p95 (no wildlife; NPC collision) | 3.15 / 6.16 ms | 2.41 / 4.01 ms | −23 % / −35 % |
| Heap growth during the wildlife-only run | 26.3 MB | 41.5 MB | **+15 MB** (larger warm memos; bounded) |
| Process RSS at the end | 404 MB | 328 MB | −19 % |

The ≥ 30 % target is met for the tick (p50, p95 and worst) and for wildlife alone. Soaring birds barely change: their cost is the updraft and floor sampling of their own path (8 samples per step), which was left alone to keep trajectories identical. The heap growth regression is the memo working set (now warm across more cells); the memos keep their 400 000-entry caps.

natural5 (founders, alpine layer) costs 12.5 / 19.6 ms (p50 / p95) in the same bench: +1.6 ms over natural4 for six more pinned NPCs with minds.

### Determinism

`node scripts/wildlife-replay.mjs <world> <R> 120` digests the whole restored planet (without the session id), the wildlife and the fauna record at ticks 0, 30, 60 and 120. They are **identical to `main`** for natural4 R 128, natural3 R 128, natural2 R 128, natural R 32 and legacy R 32, and two natural5 runs are identical ([replay-digests.json](opt4r4/data/replay-digests.json)). Bird flight safety, landing, identities, species limits and region ownership are therefore unchanged, and the existing bird collision tests in `tests/highlands.test.ts` pass.

## B. Continental populations (`founders-1`)

A new versioned rule in a new preset: **natural5** = `continents-5` + `relief-3` + `trunks-4` + `ecosystems-2` + `species-2` + `wildlife-1` + `founders-1`. natural4 is untouched; natural4 worlds become natural5 only through `world:migrate --model natural5`.

- **Sizes.** `foundersConfig.founders` (default 2 per continent, 1–3: a region holds at most 8 actors and an ecology world 20 living actors). No coordinates are hard-coded: everything follows from the seed, radius and rules.
- **Identity.** Founder ids `Kin-A1`, `Kin-A2`, `Kin-B1`… are new and never reuse an existing id. Founders are `pinned` NPCs with their own minds (memory, observations, physiology). Existing NPCs (Nova, Fern-E/F, Deer-E/F) keep their ids, memories and learned policies.
- **No omniscience.** The founder site search is host-side world generation, like the region sites before it. Founders receive no atlas, map, route, climbing or new RL; they act through the existing pinned policy and brain.
- **No teleport.** Placement happens once, at creation or explicit migration. `tests/m1.test.ts` checks that no founder moves faster than walking over 30 ticks.

### Site selection

For each continent, face by face (non-shared faces first; E and F hold Nova, Fern and Deer and are used only when needed), up to 8 spawn regions from `spawnRegions` restricted to that face (and, for the highland continent B, to plateau cells), best suitability first. Inside a region, `spawnPoint` tries points until one passes every check:

| Check | Rule |
|---|---|
| continent and habitat | `habitatAt`: this continent, its main landmass, a food biome, no hazard |
| standable, dry | `standable(v, 0.4 m)` and `depth(v) = 0` (relief-3 water included) |
| slope | ≤ 20° over 1 m in four directions (no cliffs) |
| resource patches | plant (+2 m) and water (−3 m) points standable and reachable by `blocked` |
| founders | each founder on a ring at 1.6–3.6 m, standable, reachable from the site, ≥ 1.2 m from patches and each other (no collision overlap) |
| reachable local area | ≥ 60 % of a 6 m disc reachable from the site by 1 m grid moves checked by `blocked` (slope, step, water, trunks, rocks, logs): no isolated summit or enclosed pocket |

A depth-first assignment then gives every continent its own region. The region's resource site moves to the founder site, so the founders forage the region's own two patches exactly like Fern-E/F (plant food only).

### Results (seed 73, R 128)

| Continent | Region | Landform / biome | Slope | Reachable | Founders |
|---|---|---|---|---|---|
| CONTINENT_A | W | hills / highland forest | 17.3° | 86 % | Kin-A1, Kin-A2 |
| CONTINENT_B | B | **plateau / plateau grassland** | 1.9° | 69 % | Kin-B1, Kin-B2 |
| CONTINENT_C | E (shared with Nova, Fern-E, Deer-E) | plains / forest | 15.0° | 90 % | Kin-C1, Kin-C2 |

C uses face E because its land on S and B has no safe site (dense forest, cliffs and cold ground; measured with the same checks). Across seeds 73 and 1–9 at R 128, every seed places all three continents on distinct faces, and B is on a plateau on every seed; R 512 (seed 73) passes; **R 32 is refused** with an explicit error, because its relief is too steep (436 of 885 candidate points fail the slope check and none passes all checks for C). Full table: [founder-sites.json](opt4r4/data/founder-sites.json). Site search costs 0.5–1.3 s per world (cached; geography generation included).

`Planet.populations` (the existing record) now lists the founders per continent, e.g. seed 73: A `Deer-F, Fern-F, Kin-A1, Kin-A2`; B `Kin-B1, Kin-B2`; C `Deer-E, Fern-E, Kin-C1, Kin-C2, Nova`.

## C. Highland ecosystems

### B grassland plateaus (`continents-5`)

`continents5Config` changes only CONTINENT_B's highland profile: plateau threshold 0.02 → −0.14 and a `plateauSpread` of 0.05 (broader tables), plateau lift 1.15 → 1.2, mesas 9 → 12 with radius 0.45–1.3 → 0.6–1.5 cells, and a `rampBias` of 0.1 (more gentle access ramps through the scarps). Plateaus still need the hill zone and avoid the rugged ranges, so they stay inside the mountain/hill class. `node scripts/highlands-report.mjs 73,1,2,3,4 continents-5` ([plateaus-continents4-vs-5.json](opt4r4/data/plateaus-continents4-vs-5.json)):

| Seed | B plateau share | B plateau groups | B mesas | B grassland plateau cells | Split ocean / mountains / plains | A, C highlands |
|---|---|---|---|---|---|---|
| 73 | 0.53 % → 3.33 % | 2 → 11 | 9 → 12 | 5 → 39 | 60.0 / 20.0 / 20.0 (same) | identical |
| 1 | 1.05 % → 5.87 % | 5 → 14 | 8 → 9 | 10 → 66 | same | identical |
| 2 | 0.79 % → 6.26 % | 3 → 12 | 6 → 9 | 13 → 68 | same | identical |
| 3 | 2.16 % → 5.79 % | 6 → 14 | 7 → 10 | 23 → 62 | same | identical |
| 4 | 4.67 % → 8.92 % | 11 → 16 | 6 → 9 | 52 → 99 | same | identical |

No river link runs uphill on any seed. The trade-off: B's highland valley share drops (valleys are not carved through plateaus).

### Alpine vegetation (`trunks-4`)

Five new Blender-generated GLBs (`scripts/assets/generate.py --only …`, CC0, three LODs, PBR materials; all earlier GLBs byte-identical, checked by SHA-256):

| Asset | Size (m) | Triangles high / medium / low | Materials |
|---|---|---|---|
| flower-01 (yellow) | 0.46 × 0.28 × 0.31 | 480 / 370 / 338 | Leaves, Grass, PetalWarm, Pollen |
| flower-02 (violet) | 0.43 × 0.28 × 0.34 | 480 / 370 / 338 | Leaves, Grass, PetalCool, Pollen |
| alpine-shrub-01 | 0.91 × 0.40 × 0.93 | 480 / 300 / 228 | Bark, Needles |
| cushion-01 | 0.56 × 0.14 × 0.47 | 360 / 180 / 116 | Moss, Grass, PetalWarm, PetalCool |
| tussock-01 | 0.62 × 0.56 × 0.63 | 216 / 128 / 56 | DryGrass, Grass |

The `alpine` layer places them on meadows and above the treeline (p 0.55), plateau and mesa grass (0.32), scree (0.22), valleys (0.20), ridges and passes (0.14) and grassy hills (0.06); never on ice, cold ground, cliffs or water. Placement uses the trunks-3 pipeline: slope ≤ 38°, four support samples within 0.14 m of each other, base at the lowest support point (never floating) and the model axis following the ground normal. Seed 73, R 128: **3 323 placements** (tussock 743, flower-01 796, flower-02 616, shrub 598, cushion 570; A 1 112, B 865, C 1 346), all dry and grounded (`tests/m1.test.ts`); [alpine-placements.json](opt4r4/data/alpine-placements.json). They are decorative (no collision proxy) and drawn with the shrub layer.

### Wildlife visuals

`generate-fauna.mjs` keeps every joint, joint name, rig root, clip name and clip structure; only the meshes change:

| Asset | Change | Triangles (high) |
|---|---|---|
| hare-01 | rounder body, long swept-back ears, long flat hind feet on the ground, round scut (it read as a small deer before) | 1 706 → 1 790 |
| deer-01 | slimmer legs, heavier neck base, larger ears | 1 890 → 1 890 |
| ibex-01 | stockier body and legs, beard, ridged horns | 1 874 → 1 916 |
| bird-01 | primary feathers fanning from the hand (wing_*3), folding with the wing | 1 066 → 1 258 |

`npm run assets:validate` (25 assets, 75 files) and `node scripts/assets/creature-pose-check.mjs` pass: feet on the ground in IDLE / WALK / GRAZE, nothing sinks below the ground (hare REST hips drop reduced so the long feet stay above it), REST lies down, GRAZE lowers the head, the bird folds and flaps.

## D. Compatibility

- **Migration.** `world:migrate --model natural5` (backup, report, deterministic rerun, refusal to overwrite, verified rollback to a new path, interruption recovery) and `migrateWorld`:
  - natural4 → natural5: every NPC keeps id, memory, brain, vitals, age and meals; every wildlife entity keeps its id; 6 founders are added (fresh minds; founder genomes with ecology) and listed with their sites; patches re-anchored and listed; births and deaths unchanged.
  - natural5 → natural4: founders listed as removed (the backup keeps them). For an ecology world this is refused, because life counts would change; restore the verified backup instead.
  - legacy (v1, ecology) → natural5 at R 128: as for natural4, plus founders and genomes.
  - legacy, natural, natural2, natural3 and natural4 checkpoints still restore and migrate as before (`check-world-migration.mjs natural2 | natural3 | natural4`: 8 / 8 PASS each).
- **Known effect.** On seed 73 the C founder site is on face E, so migrating a natural4 world moves region E's two patches to that site (reported). Nova, Fern-E and Deer-E keep their positions; Fern-E's food is then 83 m away (measured: the E site moves 83.4 m, W 159.4 m, B 7.6 m, N 6.1 m, S and F 0 m, the last four from the continents-5 site cells). With `--stranded anchor` only actors that cannot stand are moved.
- **Distributed hosts.** `check-host.mjs --world natural5 --radius 128`: 12 / 12 PASS. Replicas agree on rules, continents, fauna, populations and founders (each founder exactly once, the same set everywhere), through mirror, pause / restart, planned and crash recovery, quorum loss, coordinator recovery, interrupted hand-off rollback and live partition with stale-writer refusal. `--world natural4` also passes.
- **Security.** No CLI strictness, integrity check, test or browser security was relaxed. Backups keep mode 0600. No secrets are committed.

## E. Tests

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | PASS, 30 files, **270 / 270** (262 earlier + 8 in `tests/m1.test.ts`; the embodiment timeout did not recur) |
| `npm run build` | PASS |
| `npm run test:host-cli` | PASS |
| `npm run assets:validate` | PASS (25 assets, 75 files) |
| `node scripts/assets/creature-pose-check.mjs` | PASS |
| `npm run test:host` | PASS |
| `npm run test:ecology-host` | PASS |
| `node scripts/check-host.mjs --world natural5 --radius 128` | PASS (12) |
| `node scripts/check-host.mjs --world natural4 --radius 128` | PASS |
| `node scripts/check-world-migration.mjs natural2 / natural3 / natural4 / natural5` | PASS (8 / 8 / 8 / 9) |
| terrain and props references (legacy+natural, natural2, natural3, natural4) `--check` | PASS, 0 failures each |
| natural5 terrain and props references | written once (`*-natural5.json.gz`) |
| `node scripts/wildlife-replay.mjs` (5 worlds vs main; natural5 twice) | IDENTICAL |
| `node scripts/wildlife-bench.mjs 128 120 natural3,natural4,natural5` | see A |
| `python scripts/check-m1-visual.py` | 12 / 12 views captured (SwiftShader); 4 weak, see [Visual evidence](#visual-evidence) |

Wildlife determinism, bird collision, population initialisation, three-continent spawn, highland standability, terrain / props references, migration and host transfer are covered by the rows above (`tests/m1.test.ts`, `tests/highlands.test.ts`, the reference scripts, `check-world-migration.mjs` and `check-host.mjs`).

## Visual evidence

All screenshots are real Chromium renders of `?PHASE_12A1R_REALISTIC_PLANET_DEMO&world=natural5&radius=128&quality=DESKTOP_HIGH` (seed 73) with **SwiftShader** (software WebGL), taken by `scripts/check-m1-visual.py` after the terrain and props queues were empty for 1 s. Cameras are placed with the page's `stand` hook from authoritative positions (founder sites, actors, wildlife records, alpine placements); nothing is staged or drawn into the scene. Each tile is a crop of the 3D canvas, labelled with the authoritative habitat at the subject. Raw PNGs are not committed; per-view metrics are in [visual-metrics.json](opt4r4/data/visual-metrics.json) and the founder sites and highland viewpoints in [visual-m1.json](opt4r4/data/visual-m1.json).

**Populations (m01–m04).** A: Kin-A1 and Kin-A2 in dense highland forest on hills (seen through foliage at close range; every bearing at 3.5–15 m is blocked by trunks). B: Kin-B1 and Kin-B2 on the grassland plateau. C: Kin-C1, Kin-C2 with Nova and Deer-E in forest on the plains (region E). m04: Kin-B1 on the plateau.

![Founder populations](opt4r4/visual/populations.webp)

**Plateau and alpine plants (m05–m06).** m05: a CONTINENT_B grassland plateau slope rising to a mesa (continents-5). m06: the densest alpine cluster (dwarf shrub, tussock) on a B mesa summit; flowers are present in that cluster but small at this distance. The assets themselves are in the viewer sheet below.

![B plateau and alpine plants](opt4r4/visual/plateau-and-alpine.webp)

**Wildlife (m07–m12)** after 60 simulated ticks: m07 Deer-F at the edge of a highland forest valley (only part of the deer is in frame; Deer-E is fully visible in m03); m08 Ibex-3 resting on a rocky summit; m09 Hare-8 walking on grassland; m10 Bird-20 soaring over a range (the lowest soaring bird over mountains, seen from the ground); m11 Bird-16 perched in a floodplain tree (inside the canopy: the bird is hidden by foliage from every bearing tried); m12 Hare-9 in the foreground and Kin-B1 29 m away on the same plateau grassland.

![Wildlife](opt4r4/visual/wildlife.webp)

**Assets** in the asset viewer (`?3D_ASSET_VIEWER`, high LOD, studio light): the five alpine plants and the refined hare, deer, ibex and bird.

![Alpine and fauna assets](opt4r4/visual/assets.webp)

| View | SwiftShader fps | Triangles | Terrain converged (s) |
|---|---|---|---|
| m01-population-A | 5 | 457 641 | 65 |
| m02-population-B | 1 | 165 201 | 120 |
| m03-population-C | 7 | 401 209 | 123 |
| m04-npc-on-plateau | 10 | 230 507 | 79 |
| m05-b-grassland-plateau | 19 | 161 277 | 85 |
| m06-alpine-flowers-shrubs | 11 | 424 137 | 151 |
| m07-deer | 12 | 427 953 | 88 |
| m08-ibex-on-slope | 15 | 172 385 | 126 |
| m09-hare-on-grassland | 3 | 267 922 | 137 |
| m10-birds-over-mountains | 13 | 88 289 | 18 |
| m11-bird-landing-on-tree | 4 | 575 457 | 114 |
| m12-npc-and-wildlife | 19 | 209 977 | 152 |

SwiftShader frame rates (1–19 fps) measure the CPU rasteriser, not a GPU. Heap in the page stayed at 54 MB. **PHYSICAL GPU: NOT TESTED.**

Weak views, stated rather than staged: m01 (dense forest at A's founder site), m07 (deer partly out of frame), m10 (the bird is small against the sky), m11 (a perched bird hidden by canopy). The sky fades to "space" between 2 and 26 m of camera altitude (`src/planet/render.ts`), so birds soaring above about 26 m cannot be shown against a blue sky from their own height; that renderer behaviour predates M1 and was not changed.

## Changed files

- `src/biosphere/flora.ts`: numeric memo keys, choice before slope, `Layer3.bound`, `trees`, `solids`, the `alpine` layer, `trunks-4`, `floraRuleOf`, alpine asset ids.
- `src/biosphere/authority.ts`: `solids` in `blocked` / `standable`, one sample per step, `natural5Model`, `populationRules`, `trunks-4`, `validModel`.
- `src/biosphere/wildlife.ts`: bird floors use `flora.trees`.
- `src/biosphere/founders.ts` (new): `founders-1`.
- `src/biosphere/continents3.ts`, `geography.ts`: `continents-5`.
- `src/biosphere/ecosystems.ts`: `spawnRegions` centre filter (unchanged without it), cached suitability.
- `src/planet/simulation.ts`, `state.ts`, `world-migration.ts`, `src/biosphere/check.ts`: founders in `initial` / `siteFrame`, validation, life counts, migration.
- `src/biosphere/mesh.ts`, `terrain-runtime.ts`, `prop-build.ts`, `library.ts`, `src/assets/viewer.ts`, `embodied-demo.ts`: trunks-4 rendering, alpine GLBs, natural5 page hooks.
- `scripts/assets/generate.py`, `generate-fauna.mjs`, `public/assets/origins/*`: new and refined GLBs.
- `scripts/host/main.mjs`, `world-migrate.mjs`, `check-host.mjs`, `check-world-migration.mjs`, `props-reference.mjs`, `wildlife-bench.mjs`, `highlands-report.mjs`; new `wildlife-profile.mjs`, `wildlife-replay.mjs`, `check-m1-visual.py`.
- `tests/m1.test.ts`, `tests/fixtures/*-natural5.json.gz`.

## Open items

- **PHYSICAL GPU: NOT TESTED.** Browser numbers are SwiftShader (software) frame rates and say nothing about GPU performance. No LAN, Android or iPhone device was tested.
- R 32 cannot host natural5 (relief too steep for safe founder sites); R 128 and R 512 can.
- On seed 73 CONTINENT_C's founders share region E with Nova, Fern-E and Deer-E (no safe site elsewhere on C); a natural4 → natural5 migration moves E's patches to that site, leaving Fern-E's food 83 m away.
- Founders use the existing pinned policy; they do not yet explore, migrate or form settlements (not in scope; no new RL).
- Alpine plants are decorative: they have no collision and are not food.
- Heap growth during the wildlife-only profile rose by 15 MB (bounded memos).
- B's highland valley share fell where plateaus grew.
- The wildlife views depend on where the simulation put the animals; the report states the authoritative habitat at each subject rather than staging animals. m01, m07, m10 and m11 are weak (see Visual evidence).
- The sky turns to space above about 26 m camera altitude at R 128 (pre-existing renderer behaviour), which limits views of high-soaring birds.

## Reproduction

```sh
export PATH=$HOME/.nvm/versions/node/v24.24.0/bin:$PATH
npm run typecheck && npm test && npm run build
node scripts/wildlife-bench.mjs 128 120 natural3,natural4,natural5
node scripts/wildlife-profile.mjs natural4 128 120
node scripts/wildlife-replay.mjs natural4 128 120
node scripts/highlands-report.mjs 73,1,2,3,4 continents-5
node scripts/check-world-migration.mjs natural5
node scripts/check-host.mjs --world natural5 --radius 128
npm run preview -- --port 4182 --strictPort &
PREVIEW_URL=http://localhost:4182/ SCREENSHOT_DIR=out python scripts/check-m1-visual.py
python docs/performance/opt4r4/data/capture-viewer.py http://localhost:4182 viewer-shots flower-01,flower-02,alpine-shrub-01,cushion-01,tussock-01,hare-01,deer-01,ibex-01,bird-01
SRC=out VIEWER=viewer-shots python3 docs/performance/opt4r4/data/make-m1-sheets.py
```
