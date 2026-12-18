# Phase 12A.1R.2: authority migration

**Status: implemented and tested locally. The 12A.1R.2 gate is still open; do not start 12A.2.** The open items are listed under [Gate assessment](#gate-assessment).

This change lets the authoritative world use:

- the continuous relief;
- tree, rock and log collision proxies;
- procedural continents;
- a configurable planet radius.

Each of these is a named rule version, so an existing world never changes silently.

## Audit (before this change)

- **Checkpoint.**
  - `Planet` (`src/planet/state.ts`) had `version: 1` and stored no world rules.
  - Geography was the hard-coded fixture `terrain()` in `src/biosphere/terrain.ts`.
  - Collision used cell profiles only (`hitsSolid`).
  - `relief.ts` and `flora.ts` were presentation-only.
- **Radius.**
  - Every region stores `radius`, and `validateWorld` requires all six regions to agree.
  - The host always created 32 m worlds (`src/host/engine.ts`).
  - Positions are unit directions, so `radius` only scales metric distances.
- **Other version fields.**
  - `Life.version` and `Genome.version` are both 1, and nothing here changes them.
  - The host journal format (`state.format === 2`, `scripts/host/store.mjs`) is a separate layer and is unchanged.

## Versioned world model

`src/biosphere/authority.ts` defines `WorldModel = { geography, terrain, collision }`. Each field names a rule version:

| Rule | Versions | Meaning |
|---|---|---|
| `geography` | `fixture-1`, `continents-1` | `fixture-1`: the authored layout, unchanged. `continents-1`: deterministic procedural geography (`src/biosphere/geography.ts`). |
| `terrain` | `cells-1`, `relief-1` | `cells-1`: cell profiles only. `relief-1`: continuous elevation, slope, step and water-depth checks from `relief.ts`. |
| `collision` | `cells-1`, `trunks-1` | `cells-1`: cell solids only. `trunks-1`: also catalog-derived proxies for trunks, rocks and logs from `flora.ts`. |

There are three presets:

- **`legacy`** = `fixture-1/cells-1/cells-1`;
- **`compatible`** = `fixture-1/relief-1/trunks-1`, for migrating old worlds;
- **`natural`** = `continents-1/relief-1/trunks-1`.

**Checkpoint schema.** `Planet.version` is now `1 | 2`:

- Version 1 is a legacy world. It has no `world` field, and `planetModel()` returns `legacy`.
- Version 2 requires a valid `world` and a radius from the scale presets.

The host still writes version 1 unless a model or radius is requested, so old hosts, tests and checkpoints are byte-compatible. Changing an algorithm requires a new id, for example `continents-2`; `continents-1` must never be edited after release.

## Authoritative relief and collision

`authority(world)` is the single entry point used by:

- the simulation;
- navigation (`guide`, `authorize`, `observeTrip`);
- body placement (`physicalTerrain`, `hitsSolid`);
- the migration;
- the renderer (`HabitatGlobe`, `terrainTiles`, the ground camera).

All of these read the same `geography`, `relief` and `flora` instances.

**Movement checks** under `relief-1`/`trunks-1`, in `authority().blocked`, sample a straight move every 0.25 m. A move is rejected for any of these reasons:

- water deeper than the walker's wading depth (`depth`);
- a rise above the step limit (`step`);
- a gradient above the slope limit (`slope`);
- the body circle touching a proxy (`tree`, `rock`, `log`). The rejection reports the obstacle's stable id, such as `E:tree:41:17`.

Bridges carry walkers at the deck. The cell rules still apply first, so ocean, deep rivers and floods behave exactly as before. Deep water exposes the actor as before.

**Obstacle avoidance.** In `guide`, an NPC on a route tries a fixed fan of headings (0, ±0.45, ±0.9, ±1.35 rad) and takes the first clear one. `authorize` still validates every move.

**Collision proxies** come from `catalog.json` `collision` metadata; `tests/flora.test.ts` checks the table against the catalog:

- trees use capsules of radius 0.24 m;
- logs use three circles of radius 0.27 m;
- boulders, talus and cliffs use a cylinder of half the larger horizontal extent plus padding.

Decorative meshes, shrubs and grass never collide. Solid props keep a 4.5 m clearing at each face centre, where the canonical resource patches stand.

**LOD independence.** Relief and flora are pure functions of seed, radius and model. `tests/terrain-lod.test.ts` and `tests/authority-migration.test.ts` check that camera LOD does not change `physicalTerrain`.

## Natural continents (`continents-1`)

The generator runs over the same 33×33 cells per face:

- **Continents.** A warped fBm continental field, with sea level at the 52 % quantile. This produces irregular continents, peninsulas and islands.
- **Mountains.** Ridged noise belts, with low-noise bands left open as walkable passes.
- **Rivers.** A priority flood from the sea fills pits so every land cell drains. Cells with enough flow become rivers: mostly deep, about 12 % fords and about 4 % bridges.
- **Forests** follow moisture and river banks. Cold and ice caps follow latitude.

Continuous fields shared with the relief:

- **Coastline.** The relief draws the coast from the continuous signed coastline field, not from cells.
- **Rivers.** Channels are curves through cell centres, joined at link midpoints that are offset deterministically, with a small meander. They are not cell-shaped bands.
- **Elevation.** Land elevation and mountain weight are continuous fields.

At every cell centre the relief agrees with the cell class. A test checks all 6,534 centres.

**Homes.** All six face centres are lifted to land, because the checkpoint schema fixes resource patch positions there. The E and F founders' valleys have no mountain belts. Home cells never become rivers.

**Compatibility mode.** `fixture-1` remains available for legacy worlds and as the `compatible` migration target.

## Planetary scale

The radius is configurable through the presets `legacy-32m` (32), `hamlet-128m` (128) and `valley-512m` (512). It is used by:

- `engine.create(…, { radius })`;
- `sim:host --radius`;
- `world:migrate --radius`;
- the demo `?radius=`.

Dependencies checked:

- **Coordinates.** Unit directions, unchanged.
- **Cells.** Stay 33×33 per face: about 1.5 m at R = 32, 6.1 m at R = 128 and 24 m at R = 512 (`cellMetres`).
- **Movement.**
  - Speed and NPC size stay in metres.
  - Survey steps already scale with `min(1.6, R × 0.05)`.
  - Orbit actors scale their per-tick arc with `2πR`.
- **Relief.** Heights stay in metres, so larger planets have gentler relief per cell.
- **Flora.** Density follows cells, so larger planets have more props per face.
- **Rendering.** The renderer, LOD and the camera all work in planet radii; the `?radius=128` evidence run below covers them.
- **Regions, network and checkpoints.** Authority and network frames carry `radius`. `ClientReconnectionManager` and `RegionAuthorityManager.fence` reject a change. The checkpoint stores it per region.

The **active** default stays 32 m. A radius change happens only through an explicit migration. It keeps angular coordinates, re-anchors the canonical patches with a report, and notes that odometers, trails and cognitive maps keep their recorded metres.

**Recommended presets.**

- `legacy-32m` for all existing worlds.
- `hamlet-128m` for new exploratory worlds: about 6 m cells and a horizon of about 20 m from eye height.
- `valley-512m` stays experimental until LOD depth and prop density are recalibrated on GPUs.

## Checkpoint migration

`migrateWorld(planet, model, policy)` (`src/planet/world-migration.ts`) is pure and deterministic. The engine wraps it as `sim.migrateWorld`, and `npm run world:migrate` wraps it for files. Every call validates its input and seals its output.

**Preserved unchanged:**

- NPC ids, memory, brains (learned policy state), vitals and policies;
- genes, journeys, births and deaths;
- resources (patch stock);
- seed, owners, epochs, tick, revision, session and the event history.

A test asserts each of these.

**What may change** is always reported:

- **Stranded actors** (unable to stand under the new rules):
  - `--stranded hold` (default) keeps them where they are and lists them;
  - `--stranded nearest` moves them to the nearest standable point within `--max-metres` (default 6), using a deterministic ring search (0.5 m steps, 16 bearings). The report records from, to, metres and the reason.
  - Nobody is moved silently or deleted.
- **Patches** move only on a radius change, to the canonical positions for the new radius. Patches that are invalid under the new rules are listed.

**Script** (`scripts/world-migrate.mjs`):

1. Reads and verifies the checkpoint.
2. Writes a backup `<input>.backup-<sha12>.json` with mode 0600, and re-reads it to verify.
3. Runs the migration twice and refuses if the results differ.
4. Writes `<out>` and `<out>.report.json` with mode 0600, and never overwrites.
5. Restores `<out>` once more as a check.

**Rollback:** the source file is never modified, so keep or re-import the source or its backup. Use the migrated world in a **new** host directory with:

```
npm run sim:host -- fork --import <out> --dir <new dir>
```

The fork issues a new session id, resets the revision to 1, assigns the regions to the new host and increments their epochs. This is the existing authority-binding rule for imported worlds: a host refuses copied directories. Ticks, events, actors and life are kept.

**Host CLI:**

- `--world legacy|compatible|natural` and `--radius 32|128|512` apply only when creating a solo or coordinator world.
- An existing world refuses both and points to `world:migrate`.
- Argument parsing stays strict.

## Terrain and water visuals

**Terrain** (`mesh.ts`) uses procedural, biome-aware PBR:

- **Layer weights.** Per-vertex splat weights for grass, soil, rock, sand, snow and wet ground come from the headless relief fields.
- **Layer texture.** Each layer's albedo, roughness and bump use non-periodic world-space noise at about 15 m, 1.6 m and 15 cm. The octaves are rotated, so the pattern has no visible lattice and does not tile.
- **Blending and fade.** Layer weights are softly modulated by noise, and detail fades with distance in metres.
- **No texture maps.** The repository has no licensed photographic texture sets.

**Water** uses the authoritative depth and the cell class per vertex:

- **Shallow water** is clear over the visible bed, fading to transparent at the waterline.
- **Water deeper than 0.5 m** (not wadeable) darkens.
- **Fords** are lighter turquoise. When the authoritative ford clock floods them, they turn into dark, fast water with foam streaks.
- **Deep rivers** (strong current) always show foam streaks.

One-hot class weights avoid interpolation artefacts. Navigation never reads these visuals.

## Validation

Hardware: Intel i7-8650U, 15 GiB RAM, Chromium headless shell with SwiftShader. No GPU or phone was used.

Command logs are in [`phase-12a1r2/authority/`](phase-12a1r2/authority/). All commands ran under Node 24.24.0.

| Command | Result |
|---|---|
| `npm run typecheck` | PASS (2.8 s) |
| `npm test` | PASS: 181 tests in 21 files. 12 are new: 11 in `authority-migration.test.ts` and 1 in `flora.test.ts`. |
| `npm run build` | PASS (4.8 s), no warnings |
| `npm run test:host-cli` | PASS |
| `npm run test:host` | PASS (32.7 s) |
| `npm run test:ecology-host` | PASS (36.6 s) |
| `npm run assets:validate` | PASS: 16 assets, 48 files, 5,544,632 bytes (unchanged) |
| `npm run eval:terrain` | PASS. Output is **identical** to `main`, run in a temporary worktree, so legacy routes are unchanged. |
| `npm run check:world -- runs/host-8790/transfer.json` | PASS. The legacy checkpoint restores at tick 768 as version 1. |

**Migration of a real legacy checkpoint** (`runs/host-8790/transfer.json`, tick 768, 5 actors) with `world:migrate --model natural --stranded nearest`:

- **Result:**
  - 4 actors unchanged;
  - Nova relocated by 0.5 m because a new tree proxy stood on her position (reported);
  - 0 stranded;
  - 0 invalid patches.
- **Checks:**
  - deterministic re-run: yes;
  - backup written and verified;
  - the source file is byte-identical afterwards (sha256 checked).
- **Running the result:**
  - The result was forked into a new host directory and ran under `continents-1` from tick 768 to 785.
  - It was stopped, then restored from the journal and ran to tick 820, still with the same 5 actors.

Report: [`migration-report-host-8790.json`](phase-12a1r2/authority/migration-report-host-8790.json).

**Host CLI:**

- `start --world natural --radius 128 --model ecology` created a version 2 world, which ran, saved and stopped.
- Restarting an existing world with `--world` was refused.
- So were `restore --world`, `--world bogus` and `--radius 64`.
- Measured host step: legacy ecology 22–47 ms and natural 24–49 ms per tick, at 9–12 % CPU. These samples are noisy and include sealing.

**Automated invariants** (`tests/authority-migration.test.ts`):

- `legacy` equals the fixture at every 7th cell for ticks 0 and 75.
- `continents-1` is deterministic and differs by seed. Its ocean fraction is 40–65 %, and it contains rivers, fords, ridges, passes and forests.
- More than 95 % of river cells connect to a river or the sea.
- Coastlines are irregular, and homes are on grass.
- Relief agrees with the cell class at all 6,534 centres, and 5 cm steps are continuous.
- Movement checks:
  - a trunk blocks movement with its stable id;
  - deep water is not standable;
  - a cliff blocks by slope, step or rock;
  - open grass is walkable;
  - the bridge is standable.
- `authorize` blocks a tree only under a versioned model and records `blocked tree`.
- **Migration:**
  - the source is untouched and the result is deterministic;
  - identity, memory, brain, vitals, policy, life, events, owner, epoch, tick and seed are preserved;
  - relocations are bounded and reported;
  - `hold` never moves anyone;
  - a no-op migration is refused;
  - the migrated world keeps advancing.
- A radius migration keeps angular coordinates and reports 12 re-anchored patches (×4.000).
- A 160-tick natural world never ends a tick with a living NPC inside a proxy or in water deeper than 0.5 m (bridges excepted), and the rules were exercised: there were blocked moves.

**Browser evidence.** `scripts/check-terrain-visual.py` ran with `WORLD` and `RADIUS`, 1200×800, seed 73. No page errors occurred, and the GLB library loaded in 195–210 ms.

Contact sheets:

- natural, desktop: [`natural-views-desktop-high.webp`](phase-12a1r2/authority/natural-views-desktop-high.webp);
- natural, low mobile: [`natural-views-low-mobile.webp`](phase-12a1r2/authority/natural-views-low-mobile.webp);
- legacy, low mobile (regression): [`legacy-views-low-mobile.webp`](phase-12a1r2/authority/legacy-views-low-mobile.webp);
- legacy and natural side by side: [`legacy-vs-natural-low-mobile.webp`](phase-12a1r2/authority/legacy-vs-natural-low-mobile.webp);
- natural at R = 128: [`natural-r128-views-desktop-high.webp`](phase-12a1r2/authority/natural-r128-views-desktop-high.webp);
- continuous descent and ascent: [`natural-descent-ascent-desktop-high.webp`](phase-12a1r2/authority/natural-descent-ascent-desktop-high.webp).

Per-view metrics are in the `metrics-*.json` files.

| Run | Planet: FPS / triangles | Ground views: FPS / triangles | Patch build avg (max) | Streaming after 2 cycles |
|---|---|---|---|---|
| legacy, LOW_MOBILE | 11 / 16k | 4–13 / 147k–540k | 4.5–5.7 ms (16) | 350 builds, 320 evicted, 0 pending |
| natural, LOW_MOBILE | 13 / 15k | 9–20 / 30k–95k | 6.9–7.6 ms (16) | 297 builds, 267 evicted, 0 pending |
| natural, DESKTOP_HIGH | 17 / 22k | 9–13 / 13k–107k | 12.6–13.3 ms (32) | 267 builds, 197 evicted, 247 cancelled, 0 pending |
| natural, DESKTOP_HIGH, R = 128 | 15 / 22k | 8–13 / 15k–87k | 10.7–11.4 ms (30) | 309 builds, 239 evicted, 295 cancelled, 0 pending |

Natural relief samples cost about 9.6 µs, against 4.9 µs for the fixture, because the continuous coastline and elevation fields are evaluated per sample. That is why patch builds are slower than in the legacy world.

On SwiftShader, the worst time from request to ready reached 59–81 s for distant patches on desktop grids. Software rendering and main-thread building dominate this number; it is not a GPU measurement.

## Gate assessment

| Gate item | Status |
|---|---|
| Natural continuous elevation, coastlines and riverbanks replace cells and bands | **Met for `continents-1` worlds.** Coastlines, rivers and mountains are continuous fields; see the side-by-side sheet. Legacy worlds keep the fixture by design. |
| Authoritative relief and trunk collision | **Met for version 2 worlds.** Host, browser and migration use one `authority()`. Legacy worlds are unchanged, and `eval:terrain` is identical to `main`. |
| Versioned migration with backup, validation and rollback | **Met** for local files and the solo host (fork). Coordinated multi-host migration of a version 2 world was not exercised. |
| Configurable planet scale | **Implemented and tested** in the simulation, checkpoint, CLI and a browser run at R = 128. The default and active world radius stays 32 m. |
| Biome-aware terrain and water visibility | **Implemented**, procedurally, without texture maps. Visual quality is improved but still stylised. |
| Real GPU, LAN and mobile performance | **Not verified.** SwiftShader only. |

The 12A.1R.2 phase gate is **not passed**:

- no GPU or mobile measurements exist;
- worker streaming and geomorphing are missing;
- texture maps are missing.

**Do not start 12A.2.**

## Known limitations

- **Device measurements.** Every FPS and latency figure comes from SwiftShader on a laptop CPU. GPU, LAN, Android and iPhone runs are still required.
- **Build cost.** Patch builds are about 2× slower in natural worlds and still run on the main thread. Worker streaming and geomorphing are still missing, so LOD transitions can pop at mid distance.
- **Terrain materials** are procedural noise layers, not licensed PBR texture sets. Up close, rock still reads as smooth lumpy shapes, not stone.
- **Relief scale.** Heights are in metres and do not scale with the radius. At R = 128 and R = 512 the terrain is much flatter per cell, and props are sparser per screen. `valley-512m` is experimental.
- **Rivers** follow the cell drainage graph. Channels bend through link midpoints but still connect cell centres, so long straight reaches can remain. River width is limited to about 0.9 cell.
- **Homes.** Face-centre homes are always land, because the checkpoint schema fixes patch positions. This biases the geography: an island or bay always forms at each face centre.
- **Migration side effects.**
  - Remembered journey cells are kept, so after a geography change NPCs re-plan when blocked.
  - After a radius change, metric memories (odometer, trails, cognitive maps) keep their old metres.
  - Fork-based adoption issues a new session id and resets the revision. This is the existing rule for imported worlds.
- **NPC avoidance** uses a fixed fan of headings, not a local planner. NPCs can still stop at dense obstacles and re-plan.
- **Humanoids** do not collide with each other. Founding actors share a start cell, as in the legacy world.
- **Deer** remain primitive bodies. Their parts were authored in 32 m planet units; they are now scaled to metres on any radius, after the R = 128 run first showed them oversized.
