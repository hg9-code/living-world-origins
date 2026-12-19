# Phase 12A.1R.2-OPT.4R: Three Continents and Independent Ecosystems

**Status: implemented and measured headless (deterministic) and on SwiftShader. Partially accepted: see [validation](#validation-115).**

- Nothing was measured on a physical GPU or mobile device: **PHYSICAL GPU: NOT TESTED**.
- The Phase 12A.1R.2 gate stays open. OPT.5 and Phase 12A.2 have not started.
- No new RL training algorithm was added.

**Scope.** A new world preset, `natural3`, with:

- exactly three major continents separated by ocean;
- a 60 / 20 / 20 % split of ocean, mountains/hills and plains;
- continent-specific terrain, hydrology and ecosystems;
- a species table;
- a continent-aware population architecture, prepared but not yet populated.

Existing worlds keep their exact rules: legacy, natural and natural2 terrain and props are byte-identical. Their fixtures pass unregenerated. `natural3` is reached only by creating a new world or by explicit migration.

All headless numbers use seed 73 and Node 24 on one machine, unless a seed range is given. The 10-seed ranges use seeds 73 and 1–9 (`node scripts/continents-report.mjs`, saved in [`opt4r/data/continents-report.json`](opt4r/data/continents-report.json)).

## Summary

| Measure | Target | Result (seeds 73, 1–9) |
|---|---|---|
| Major continents | exactly 3 | **3** on every seed (layout attempt 0 or 1 of 8) |
| Ocean share (true cell area, lakes included) | 60 % | **59.9–60.1 %** |
| Mountains and hills | 20 % | **19.9–20.0 %** |
| Plains | 20 % | **20.0–20.1 %** |
| Land share A / B / C | 40 / 35 / 25 % | **39.9–40.1 / 34.9–35.1 / 24.9–25.1 %** |
| Main body of each continent | one landmass | ≥ 95.6 % of its land (rest: minor islands of the same continent) |
| Land bridges between continents | none | **none**: every cell window and great circle checked (test 3) |
| Faces spanned per continent | several | 3–5 |
| Coast links on cube-face edges | not aligned with edges | 1.0–2.8 % of coast links vs a 3.03 % share of all links on edges |
| Geography generation (one process) | – | 0.37–0.76 s (natural2: about 0.2 s) |
| Ecosystem tables (habitats, species, spawn) | – | 0.23–0.42 s, host-side |

The coast row is a ratio: an unaligned coast is expected near the overall edge share; a coast following face edges would be far above it.

## 1. Three-continent generation (`continents-3`)

The source is `src/biosphere/continents3.ts`. Every parameter is in the frozen `continents3Config`.

1. **Plates.** The three continent seeds are three vertices of a regular tetrahedron, rotated by a seeded hash. The fourth vertex is dropped, so the seeds are about 109° apart on every seed. Each plate is an ellipse on the sphere (elongation 1.5 / 1.3 / 1.2) with a seeded orientation. The direction is domain-warped (0.3 × fBm) before measuring, so the outlines are irregular.
2. **Land field.** At any direction, `s₁` and `s₂` are the best and second-best plate scores. The field is
   `f = min(s₁ − offset + coast noise, s₁ − s₂ − strait)`.
   - The second term is negative on every plate bisector, within the strait width (0.2), whatever the noise does. Two plates can therefore never meet: **land bridges are impossible by construction**, not just tested away.
   - The coast noise (0.8 × 6-octave fBm, scale 2.1) gives bays, capes, straits and offshore islands.
3. **Calibration.** Each plate's offset is bisected (80 iterations) on true cell areas, until its land equals its target share of the 40 % land (A 40 %, B 35 %, C 25 % of land).
4. **Validity.** A layout is accepted only if:
   - each continent's largest component holds ≥ 85 % of its land;
   - every other component is < 2 % of land (classed as islands);
   - shares are within 0.02;
   - the 5 × 5 cell separation holds.

   Otherwise the next of 8 seeded attempts runs. Every tested seed passed at attempt 0 or 1. If all 8 failed, the last attempt is kept with `valid: false`. The tests require validity for every tested seed.
5. **Continuous queries.** `continentAt(v)` evaluates the same field at any direction, not just cell centres. The tests check that cells and the continuous field agree.

**Not cube-aligned.**
- The rotation is random and the field is evaluated on the sphere, so continents cross face edges freely: 3–5 faces each.
- Their coasts are not more frequent on face edges than elsewhere (summary table).
- Coastline topology is continuous across faces (test 10).

## 2. Terrain distribution

**Class split.** Each land cell gets a ruggedness from its continent profile, plus noise. The threshold is the area-weighted median over all land. The result is:

- mountains and hills: exactly half of land, so 20 % of the planet;
- plains: the other half, 20 %.

Mountains concentrate where a continent's profile is rugged, so **the split differs by continent** (10 seeds):

| | A (broad ranges) | B (rolling hills) | C (rugged highlands) |
|---|---|---|---|
| Mountains/hills, share of its land | 42–69 % | 13–37 % | 64–83 % |
| Forest | 28–46 % | 1–8 % | 22–48 % |
| Grassland | 9–20 % | 33–70 % | 0–0.3 % |
| Mean rainfall (0–1) | 0.66–0.69 | 0.49–0.52 | 0.80–0.85 |
| Mean temperature | 5–16 °C | 5–17 °C | −6 to 12 °C |
| Isolated inland valleys (≥ 3 plains cells, no coast) | 0–5 | 0–1 | 0–2 |
| Minor islands | 0–6 | 0–4 | 0–7 |

**Kinds inside the mountain class** come from ruggedness quantiles: scree, ridge, cliff. Passes are cut where a pass-noise field is low, so ranges have crossings. Cold kinds keep the OPT.4 rule (|latitude| > 0.86). Terrain heights still come from `relief-2`; OPT.4R changes only the cell classes and channels that relief reads.

## 3. Hydrology

Each continent drains on its own. The priority-flood drainage (`drainage()`) and the channel geometry (`riverChannels()`) are the OPT.4 code, extracted into shared functions; natural2 output is byte-identical.

| Feature | Rule | A | B | C |
|---|---|---|---|---|
| Drainage basins (mouths) | rivers reaching the sea | 13–19 | 10–19 | 5–10 |
| Main-river cells | flow ≥ 3 × the profile's river threshold | 49–91 | 27–69 | 11–34 |
| Headwaters | traced upstream along the largest inflow to the source | 21–36 | 16–28 | 8–12 |
| Tributary junctions | two river inflows | 7–15 | 3–11 | 0–6 |
| Estuaries | mouth with flow ≥ 4 × threshold | 3–8 | 2–5 | 1–4 |
| Rapids | channel drop ≥ 0.35 | 6–21 | 5–11 | 5–27 |
| Waterfalls | channel drop ≥ 0.9 | 1–6 | 0–1 | 1–9 |
| Floodplain cells | plains next to a main river | 38–72 | 34–91 | 1–12 |
| Lakes | enclosed water | 0–1 | 0–4 | 0–3 |

River thresholds by profile: A 9, B 10, C 14. So C has fewer, smaller rivers and more steep reaches.

Checks in `tests/continents3.test.ts` (test 6):
- every river cell flows downhill to the sea or a lake;
- flow never drops downstream by more than the 10 % channel jitter;
- **no river crosses an ocean gap**: every river stays on one continent;
- ≥ 80 % of headwaters are in mountains or hills (measured 82–98 %).

**Limitation.** The water surface is still the sea-level plane (an OPT.4 limitation). Rapids and waterfalls are classified, flagged in `habitatAt` hazards, and carved as steep channels with deep water. They are **not** rendered as falling water. River valleys read as canyons with water at sea level ([open items](#open-items)).

## 4. Ecosystems (`ecosystems-1`)

The source is `src/biosphere/ecosystems.ts`. Every value comes from configured environmental rules. No biological ability is assigned without simulation support.

**Temperature.** `seaLevelC − latitudeC·|lat|² − lapseC·height + continent offset`. The offsets are A 0, B +2, C −3 °C.

**Rainfall.** Profile rainfall + 0.3 fBm + 0.12 near rivers + an orographic term.

**Biomes.** Each cell gets one biome: coast, river, floodplain, grassland, forest, highland, alpine or tundra.

**Plant growth.** A multiplier per continent: A 1.0, B 0.85, C 1.1.

**Hazards.** flood, rapids, waterfall, rockfall, cold.

| Biome share (10 seeds) | A | B | C |
|---|---|---|---|
| Forest | 21–37 % | 1–5 % | 14–30 % |
| Grassland | 4–12 % | 21–55 % | 0.1 % |
| Alpine | 6–21 % | – | 14–51 % |
| Floodplain | 4–7 % | 4–9 % | 0.2–2 % |
| Rockfall hazard | 15–34 % | – | 22–62 % |

`habitatAt(geography, v)` returns, for any direction:
- continent;
- terrain class and kind;
- biome;
- temperature, rainfall and water access;
- plant abundance;
- hazards;
- the hydrology flags.

`continentAt` and `continentOfRegion(face)` are the other queries. They are host-side and deterministic from `(seed, model)`.

## 5. Species (`species-1`)

Each species has:
- an id;
- a continent distribution, computed from habitat preferences;
- habitat preferences (biomes, temperature range, rainfall, slope);
- food, water need, tolerance;
- a population limit per cell;
- reproduction.

| Species | Continents (seed 73 suitable cells A / B / C) | State | Asset |
|---|---|---|---|
| pine | 498 / – / 182 | active (prop + trunk proxy) | GLB |
| oak | 433 / 114 / – | active (prop + trunk proxy) | GLB |
| broadleaf | 550 / – / 168 | active (prop + trunk proxy) | GLB |
| berry | 521 / 479 / 160 | active (prop, humanoid food) | GLB |
| grass | 378 / 755 / 101 | active (prop) | GLB |
| shrub | – / 670 / 367 | active (prop) | GLB |
| humanoid | 650 / 675 / 191 | active: the existing NPCs (plant-only, non-lethal, no reproduction) | `humanoid-01` GLB, 18 joints, 9 clips |
| deer | 638 / 692 / – | active: the existing `population.ts` lottery (adult 50, interval 60, life 480) | **missing model and animations** |
| ibex | – / – / 276 | **prepared** (definition only, not simulated) | **missing model and animations** |
| hare | – / 533 / – | **prepared** (definition only, not simulated) | **missing model and animations** |

**Missing assets.** `missingAssets(catalog)` reports deer, ibex and hare models and animations as missing.
- Deer remain the existing simulated agents, drawn with the current fallback. No model was fabricated.
- Ibex and hare are not spawned.

**What "active" means for flora.** Flora are GLB props and trunk collision proxies. The flora tables do not grow, spread or die.

## 6. Future populations (prepared, not populated)

- **Spawn regions.** `spawnRegions(g)` gives one region per continent: the best connected area by spawn suitability (dry, standable, water and food nearby, low hazard). Measured scores are 0.55–1.0.
- **Spawn points.** `spawnPoint(region, standable)` returns a deterministic standable point inside the region. It is tested at R = 32/128/512 with no deep water and no proxy overlap.
- **Founders unchanged.** OPT.4R does **not** change where founders spawn: they still use the existing region-site rule. In the 500-tick seed-73 R128 ecology run every actor stayed on `CONTINENT_A`. A continent-aware founder policy needs a new population rule id; this is left for a later phase.
- **Movement between continents.** Walkers cannot cross deep water, so populations on different continents are independent today. Migration between continents would need a future capability, such as boats, which is not planned. Deer move within their region as before.
- **No built-in geography.** NPC observations and memories contain no continent ids, maps or atlas data. Test 11 checks that a natural3 world's NPC memories match a natural2 world's at creation and contain no `CONTINENT` string. NPCs learn geography only by exploring, as before.

## 7. Checkpoints, migration and distributed simulation

**World model.** `natural3` = `{geography: continents-3, terrain: relief-2, collision: trunks-2, ecosystem: ecosystems-1, species: species-1}`.
- The two new keys are required exactly when the geography is `continents-3`.
- Every other model must have the original 3 keys only.
- Unknown ids are rejected.

**Continent record.** `Planet.continents` lists each continent's id, centre (×10⁵ integers) and land share (‰). Every restore recomputes it from the seed and compares it, so a forged or stale record is rejected (test 13).

**Ownership.** Continent membership is derived data:
- it never replaces region ownership, authority epochs or entity ids;
- one continent spans several regions, and one region can hold parts of several continents (`continentOfRegion` returns shares);
- streaming and LOD do not read it.

**Distributed hosts.** `scripts/check-host.mjs --world natural3 --radius 128` runs the coordinator and replicas. It asserts that every host restores the same `CONTINENT_A/B/C` record, and that hosts of other worlds have none.

**Migration.** `world:migrate --model natural3` uses the existing policies, backups and verified rollback.
- Actors keep their positions unless the chosen stranded-actor policy moves them.
- No actor is assigned to a continent, and NPC identity and memory are unchanged.
- Migrating back to natural2 removes the record and notes it.
- `scripts/check-world-migration.mjs natural3` covers create, migrate, restore, rollback and kill/restore.

**A real legacy checkpoint.** A **copy** of `runs/host-8790/transfer.json` (legacy, R 32) was migrated to natural3 R 128. The original's sha256 is unchanged (`1240d0394b897e1e…`).

| Policy | Actors | Moved | Stranded | Patches re-anchored | Invalid |
|---|---|---|---|---|---|
| `--stranded anchor` | 5 | Fern-E 95.5 m, Deer-E 102.1 m, Nova 137.0 m | 0 | 12 | 0 |
| `--stranded hold` | 5 | 0 | 3 (obstacle) | 12 | 0 |

Sanitised reports: [`opt4r/data/real-legacy-8790-to-natural3-128-*.report.json`](opt4r/data/).

**Legacy unchanged.**
- The legacy (`terrain-reference.json.gz`, `props-reference.json.gz`) and natural2 fixtures pass byte-identically, unregenerated.
- The natural3 fixtures were written once, after the generator was final.

## Validation 1–15

| # | Requirement | Evidence | Result |
|---|---|---|---|
| 1 | Exactly three continents | test 1; report on 10 seeds | PASS |
| 2 | Ocean ≈ 60 % | test 2 (±0.005), 59.9–60.1 % | PASS |
| 3 | Mountains/hills ≈ 20 % | test 2, 19.9–20.0 % | PASS |
| 4 | Plains ≈ 20 % | test 2, 20.0–20.1 % | PASS |
| 5 | Ocean separation, no land bridges | test 3; by construction | PASS |
| 6 | Stable ids (restore, regeneration, processes) | tests 4, 5, 13; migration CLI; check-host | PASS |
| 7 | Coherent rivers | test 6 | PASS. Waterfalls are not rendered as falling water. |
| 8 | Ecosystems differ by continent | test 7; section 4 | PASS |
| 9 | Species valid, missing assets reported | test 8 | PASS. 3 animal models missing. |
| 10 | Spawn suitable | test 9 | PASS for the prepared spawn points. Founders still use the old rule. |
| 11 | Cross-face continuity | test 10 | PASS |
| 12 | Migration | test 14; `check-world-migration.mjs natural3`; real checkpoint copy | PASS |
| 13 | Distributed hosts agree | `check-host.mjs --world natural3` (+ `--ecology`) | PASS |
| 14 | Legacy unchanged | legacy and natural2 fixtures, natural2 tests | PASS |
| 15 | Automated tests pass | full suite ([tests](#tests)) | PASS |

## Visual evidence

Browser captures are real. They come from `scripts/check-continents-visual.py` against `npm run build` and `vite preview` on SwiftShader (Chromium, 1200 × 800, DESKTOP_HIGH), with world natural3, seed 73, R 128.
- The sheets crop each screenshot to the 3D canvas and scale it down; raw PNGs are not committed.
- Sheets are built by [`opt4r/data/make-sheets.py`](opt4r/data/make-sheets.py).
- Per-view metrics are in [`opt4r/data/metrics.json`](opt4r/data/metrics.json); views and cells are in [`opt4r/data/continents.json`](opt4r/data/continents.json).

| Sheet | Contents |
|---|---|
| [planet-and-continents](opt4r/visual/planet-and-continents.webp) | full planet; orbit over A, B, C |
| [overlays](opt4r/visual/overlays.webp) | continent boundaries centred on A, B, C (land tinted by continent, islands lighter); species-richness and spawn-suitability debug overlays |
| [ground-continent-A](opt4r/visual/ground-continent-A.webp) | spawn landscape, mountains, river, waterfall reach, coastal plain, forest, grassland |
| [ground-continent-B](opt4r/visual/ground-continent-B.webp) | spawn landscape, river, steep reach, coastal plain, grassland (B has no forest patch large enough for a view on seed 73, and no ridge near its spawn) |
| [ground-continent-C](opt4r/visual/ground-continent-C.webp) | spawn landscape, mountains, river, waterfall reach, coastal plain, forest (C has no grassland) |

**What the captures show.**
- From orbit, the three continents are clearly separate, with irregular coasts, straits and islands.
  - A is green with darker forested ranges.
  - B is mostly lighter green lowland, with polar snow at one edge.
  - C is mostly grey rock highland.
- The boundary overlays tint each continent's cells (debug data per ecological cell, hence blocky) and mark rivers, rapids and waterfalls.
- On the ground:
  - A: broad forested slopes, with a river in a valley.
  - B: open grassland with rocks and sparse pines.
  - C: dense forest on steep rocky ground.
  - Coastal plains reach the sea.

**What they also show** (honest review):
- River and waterfall views show steep valleys with sea-level water, not falling water.
- `g-A-landscape` has a large trunk proxy near the camera.
- `g-A-grassland` faces a scree slope.
- `g-C-waterfall` found no standable point in its cell (marked on the sheet), so it uses the cell centre.
- Vegetation is the existing catalog GLB set, which is low-poly.
- Both orbit views (river channels jagged at orbit LOD, spikes on the R128 silhouette) are inherited from relief-2.

## Performance

**Browser profile.** `scripts/profile-terrain-browser.py` measured one build, SwiftShader, 2 runs per scenario, with `COMPLETE=1`. Data: [`opt4r/data/browser-natural3.json.gz`](opt4r/data/). Medians:

| Scenario | Ready | Ground terrain converged | Ground complete (props) | Ground draw calls | Ground triangles | JS heap |
|---|---|---|---|---|---|---|
| natural2 R128 | 1.53 s | 7.7 s | 10.9 s | 273 | 270 k | 24.1 MB |
| natural3 R32 | 1.46 s | 5.9 s | 7.6 s | 149 | 87 k | 24.1 MB |
| natural3 R128 | 1.56 s | 10.7 s | 10.5 s | 195 | 137 k | 27.2 MB |
| natural3 R512 | 1.54 s | 11.6 s | 14.3 s | 188 | 139 k | 28.0 MB |

How to read this:
- SwiftShader frame times (p50 580–830 ms at the ground) measure CPU rasterisation, not a GPU.
- Draw calls and triangles depend on the view: the natural3 spawn is in a different place from natural2's.
- The natural3 terrain converges later at R128 (+3 s), mostly worker start-up (geography generation 0.4–0.8 s per worker) and the different view.
- Every complete scene drew 15 shader programs.

**Visual capture run.** 27 views:
- orbit: 47–60 draw calls, 22–71 k triangles;
- ground: 58–298 draw calls, 50–587 k triangles, heap ≤ 40 MB;
- debug overlays: 0.47–1.7 s to build on the main thread (debug only).

**Patch cost at R128** (`node scripts/patch-cost.mjs`):

| | natural2 | natural3 |
|---|---|---|
| Build | 3.4–5.5 ms | 4.6–6.1 ms |
| Material | 6.2–7.7 ms | 4.4–9.3 ms |

**Ecology host.** 500 ticks of natural3 R128 ecology (seed 73): 9.2 ms/tick, 0 deep-water violations, 11 births.

## Tests

Run on 2026-12-19 on one machine (Node 24), with nothing else heavy running.

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | **PASS**: 28 files, 245 tests (the 14 in `continents3.test.ts` included). The first run failed one test on vitest's 5 s default timeout, because it generates several geographies while 28 files run in parallel. The heavy geography tests now declare a 60 s timeout like the others in that file. No assertion changed; the rerun passes. |
| `npm run build` | PASS |
| `npm run test:host-cli` | PASS |
| `npm run assets:validate` | PASS |
| `npm run test:host` | PASS |
| `npm run test:ecology-host` | PASS |
| `npm run eval:terrain` | PASS |
| `npm run check:world -- runs/host-8790/transfer.json` | PASS (legacy checkpoint) |
| `terrain-reference.mjs --check` (legacy) | PASS, byte-identical, unregenerated |
| `props-reference.mjs --check` (legacy) | PASS, unregenerated |
| `terrain-reference.mjs --worlds natural2 --check` | PASS, unregenerated |
| `props-reference.mjs --worlds natural2 --check` | PASS, unregenerated |
| `terrain-reference.mjs --worlds natural3 --check` | PASS |
| `props-reference.mjs --worlds natural3 --check` | PASS |
| `node scripts/check-world-migration.mjs` (natural2) | PASS |
| `node scripts/check-world-migration.mjs natural3` | PASS: checks 1, 3, 9, 10, 5, 4, 12 (7 SIGKILLs) and 3b. NPC ids, memory, brain, vitals and life are unchanged. |
| `check-host.mjs --world natural2 --radius 128` | PASS (12 checks) |
| `check-host.mjs --world natural3 --radius 128` | PASS (12 checks; identical continent records on every host) |
| `check-host.mjs --ecology --world natural3 --radius 128` | PASS (13 checks) |

So validation items 13, 14 and 15 are **PASS**.

## Changed files

**New**
- `src/biosphere/continents3.ts`: generator, configuration and atlas.
- `src/biosphere/ecosystems.ts`: environmental rules, habitats, species, spawn regions.
- `src/biosphere/atlas-views.ts`: debug viewpoints and overlays.
- `tests/continents3.test.ts`.
- `scripts/continents-report.mjs` and `scripts/check-continents-visual.py`.
- natural3 byte fixtures.

**Changed**
- `geography.ts`: the `continents-3` dispatch, and the extracted shared drainage/channel functions.
- `authority.ts`: the world model with ecosystem/species keys, and `natural3`.
- `state.ts`: `Planet.continents` and restore check.
- `engine.ts`: create.
- `world-migration.ts`.
- `render.ts`: overlay mesh.
- `embodied-demo.ts`: debug layer selector, `__origins.continents/overlay` hooks.
- Scripts: `world-migrate`, `host/main`, `check-host`, `geography-digest`, `check-world-migration`.
- `tests/opt4-world.test.ts`: the unknown-id example moved to `continents-99`.

## Compatibility and security

- **Compatibility.**
  - No existing world changes.
  - Checkpoint version and existing keys are unchanged; `continents` exists only in natural3 worlds.
  - Old builds reject natural3 checkpoints (unknown ids) instead of misreading them.
- **Security.**
  - No browser security, integrity check or strict CLI parsing was relaxed.
  - No secrets or certificates were added.
  - Committed reports are sanitised (no home paths).

## Open items

1. **Water.** The water surface is still the sea-level plane. Rivers read as canyons, and waterfalls and rapids are classifications and hazards, not rendered vertical falls. This needs a river water-surface model in a later phase.
2. **Founders.** Founders still spawn by the existing region-site rule (all on A for seed 73). The spawn regions are prepared but not wired: wiring them needs a new population rule id.
3. **Species.** Only flora props, humanoids and deer exist in the running world:
   - flora tables are not simulated (no growth or spread);
   - ibex and hare are definitions only;
   - deer, ibex and hare have **no models or animations**.
4. **Inherited from relief-2.** River channels look jagged from orbit, and terrain spikes show on the R128 silhouette.
5. **Cost.**
   - Geography generation costs 0.4–0.8 s per process or worker, versus about 0.2 s for natural2.
   - The natural3 ground view converges about 3 s later at R128 on SwiftShader.
   - The debug overlays take 0.5–1.7 s on the main thread.
6. **Viewpoints.** Some automatic ground views are weak (a trunk close to the camera; a scree slope in the grassland view; no standable point at C's waterfall).
7. **Hardware.** PHYSICAL GPU: NOT TESTED. Browser peers remain legacy-only, as in OPT.4.
8. **Gate.** The Phase 12A.1R.2 gate remains open; this report does not close it.

## Reproduction

```bash
npx vitest run tests/continents3.test.ts
node scripts/continents-report.mjs > report.json
node scripts/terrain-reference.mjs --worlds natural3 --check tests/fixtures/terrain-reference-natural3.json.gz
node scripts/props-reference.mjs --worlds natural3 --check tests/fixtures/props-reference-natural3.json.gz
node scripts/check-world-migration.mjs natural3
node scripts/check-host.mjs --world natural3 --radius 128
npm run world:migrate -- --import <transfer.json> --out <new.json> --model natural3 --radius 128 --stranded anchor
npm run build && npx vite preview --port 4182 --strictPort &
PREVIEW_URL=http://localhost:4182/ SCREENSHOT_DIR=out RADIUS=128 python scripts/check-continents-visual.py
SRC=out python3 docs/performance/opt4r/data/make-sheets.py
```
