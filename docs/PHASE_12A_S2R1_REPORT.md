# Phase 12A-S2R.1 report: safe habitat initialisation and finite emergency reserves

Status: **partial**. Every mechanism is implemented and tested, and the
distributed checks pass. Survival improves modestly (22/33 against 20/33),
and only through habitat-1; reserves move deaths later but do not change
the total. Details below.

Branch `feature/phase-12a-s2r1-safe-survival`, based on the S2R branch
(`db1b033`, PR not merged yet). No OPT.5 or Phase 12A.2 work.

## 1. Baseline and scope

- **Baseline:** natural9 (S2R): 20/33 actors alive after 2400 ticks over
  seeds 73, 11 and 5. Many deaths were by thirst at tick 1329: those NPCs
  never drank.
- **Scope:** two new versioned rules and two successor presets:
  - **natural10** = natural9 + `habitat-1`;
  - **natural11** = natural10 + `reserve-1`.
- natural5–natural9 are unchanged.
- No NPC learning was trained in this phase, so no learning claim is made:
  - the NPC policy is the existing one (hash `3a28b640…`);
  - forage-2 is the existing one.

## 2. Changes

| area | files |
|---|---|
| rules | `src/survival/rules.ts` (`habitat1`, `reserve1`, `habitatRules`, `reserveRules`) |
| presets and validation | `src/biosphere/authority.ts` (`natural10Model`, `natural11Model`, `validModel`, `sameModel`) |
| habitat | `src/biosphere/habitat.ts` (new), `src/biosphere/founders.ts`, `src/biosphere/wildlife.ts`, `src/planet/simulation.ts`, `src/survival/water.ts` (`reach` length bound) |
| reserves | `src/survival/reserve.ts` (new), `src/survival/step.ts`, `src/survival/inventory.ts`, `src/transport/vessels.ts`, `src/biosphere/population.ts`, `src/biosphere/wildlife.ts` |
| authority | `src/planet/state.ts` (`addReserves`, schema and carry checks), `src/survival/record.ts` (fence: no refill), `src/host/engine.ts` |
| migration | `src/planet/world-migration.ts`, `scripts/world-migrate.mjs` |
| CLIs and checks | `scripts/host/main.mjs` (`--world natural10/natural11`), `scripts/check-host.mjs`, `scripts/check-world-migration.mjs` (block 18), `src/biosphere/embodied-demo.ts` |
| evidence | `scripts/s2r1-scenarios.mjs`, `scripts/check-s2-visual.py` (h01–h07), `scripts/audit/s2r1-survival.mjs` |
| tests | `tests/s2r1-survival.test.ts` |

Design documents:

- [SAFE_HABITAT_INITIALISATION.md](SAFE_HABITAT_INITIALISATION.md)
- [EMERGENCY_SURVIVAL_RESERVES.md](EMERGENCY_SURVIVAL_RESERVES.md)

Decisions:

- **Habitat is host-side creation only.**
  - Paths are computed with the authoritative A* (`reach`) and are never passed to an NPC.
  - Living NPCs are never moved.
  - A world without a safe habitat is refused with a structured `HabitatError` (reasons per continent).
- **Reserves are a body mechanism, not an action.**
  - They are used at the start of the survival tick, before the policy acts, and only in a critical state.
  - Policies do not observe them.
  - The authority checks bounds and presence (`validateWorld`), and the region fence refuses any increase (`fenceSurvival`).
- **Humanoid food reserve is a nut ration** (plant-only).
  - The ration and the water skin weigh 0.92 kg and count against the 3 kg carry limit.
  - When a reserve is granted by migration to an NPC that already carries goods, it is trimmed to the free capacity (`fitReserve`).
- **The tick-1 food use is reported, not changed.**
  - NPCs with a mind start at hunger 0.85, an existing engine setting.
  - Their first food use (0.05) therefore happens at tick 1.

## 3. Safe spawn results (R128)

| seed | CONTINENT_A | CONTINENT_B | CONTINENT_C | shared E/F |
|---|---|---|---|---|
| 73 | W, food 1.21 m, water 10.36 m | B plateau, 6.41 / 20.89 m | E, 2.71 / 3.41 m | E; F (A) 2.41 / 20.12 m |
| 11 | N, food 4.83 m, water 8.78 m | B plateau, 3.62 / 11.71 m | W, 4.54 / 20.17 m | E 4.21 / 20.86 m; F 1.00 / 5.95 m |
| 5 | N, 0.50 / 8.12 m | S plateau, 1.21 / 15.07 m | B, 2.62 / 14.95 m | E 2.91 / 8.45 m; F 3.00 / 16.89 m |
| 2026 | refused | | | |

Seed 2026 is refused under every rule set:

- **natural9** (founders-1): "no safe founder site on CONTINENT_C".
- **natural10 and natural11**, with reasons:
  - C: slope 129, clearance 62, standable 52;
  - B: no-food-or-water-nearby 162, biome 162, clearance 130, slope 118, water-path 59;
  - A: biome 81, clearance 64, standable 56, slope 49.

Radius checks:

- **R32:** `HabitatError`, reason `radius` on A, B and C.
- **R512:**
  - seed 11 succeeds (water paths 23–25 m);
  - seed 73 is refused on CONTINENT_C after 17 s. Habitat-1 is not tuned for R512.

Animals (natural10, seed 73): all 29 placed. Walkers (ibex, hare) have a path of at most 40 m to fresh water; birds have water within 30 m. Tested in `tests/s2r1-survival.test.ts`.

Every food path is ≤ 20 m and every water path ≤ 25 m. An unbounded A* in the tests finds no shorter water path than the recorded one.

## 4. Reserve profiles

All amounts are need fractions.

| kind | food | water | energy |
|---|---|---|---|
| humanoid | 0.20 (nuts, 0.667 kg) | 0.25 (0.25 kg) | 0.20 |
| deer | 0.15 | 0.15 | 0.15 |
| ibex | 0.15 | 0.15 | 0.15 |
| hare | 0.10 | 0.10 | 0.10 |
| finch | 0.08 | 0.08 | 0.08 |
| chough | 0.10 | 0.10 | 0.10 |
| gull | 0.10 | 0.10 | 0.10 |

Thresholds: hunger ≥ 0.85, thirst ≥ 0.85, energy ≤ 0.15. Each use brings the need back 0.05 past its threshold. Reserves never refill.

## 5. Survival comparison (A natural9, B natural10, C natural11)

Setup:

- seeds 73, 11 and 5; 2400 ticks; R128; the same engine and policy;
- data in `docs/performance/s2r1/survival-abc.json`;
- produced by `node scripts/audit/s2r1-survival.mjs docs/performance/s2r1/survival-abc.json --ticks 2400 --seeds 73,11,5,2026`.

| metric | A natural9 | B natural10 | C natural11 |
|---|---|---|---|
| actors alive | **20/33** (6, 5, 9) | **22/33** (7, 8, 7) | **22/33** (8, 7, 7) |
| alive on A / B / C | 8/13, 9/11, 3/9 | 15/18, 4/6, 3/9 | 12/18, 5/6, 5/9 |
| actors that drank (seed 73, 11, 5) | 6, 5, 10 | 9, 8, 8 | 10, 7, 8 |
| first natural drink, median tick | 347, 338, 314 | 332, 273, 364 | 310, 221, 431 |
| first natural meal, median tick | 48, 36, 59 | 86, 144, 59 | 86, 144, 59 |
| harvests | 65, 60, 77 | 66, 65, 69 | 64, 54, 58 |
| drinks | 488, 619, 536 | 538, 722, 518 | 599, 427, 459 |
| navigation loops (forage-2) | 70, 53, 38 | 61, 38, 55 | 70, 57, 86 |
| reserve uses (actors) | n/a | n/a | 43, 43, 47 |
| actor reserve used: food / water / energy | n/a | n/a | 0.91/1.25/0, 1.11/0.85/0.20, 1.01/1.20/0.15 |
| animals at the end (from 29) | 20, 20, 31 | 20, 20, 32 | 21, 19, 34 |
| largest step of a living actor | 0.10 m | 0.10 m | 0.10 m |
| replay after restore (tick 600 + 100) | equal | equal | equal |
| largest snapshot | 47.2 kB | 46.7 kB | 46.6 kB |

Reading:

- **Habitat-1 (B against A): +2 actors.**
  - On seed 11 the shared NPCs (Nova, Deer, Fern) all survive in B; in A they died of thirst at tick 1329.
  - On seed 5, B is worse (7 against 9). The shared-F NPCs (Fern-F, Deer-F) never drank, although their site had a 16.89 m walking path to water.
  - Fresh water near the spawn is necessary but not sufficient: the policy and forage-2 still fail to reach it in some cases (Kin-C1/C2 on seed 11 with a 20.17 m path, Fern-E on seed 73).
- **Reserves (C against B): 0 net (+1, −1, 0 per seed).**
  - NPCs that never find water die at tick 1629 instead of 1329: the water reserve buys exactly 300 ticks.
  - One clear rescue: Kin-B1 on seed 5 made its first natural drink at tick 1238, inside the extended window. In B it died at tick 1329.
  - B and C start from the same sites but diverge from tick 1, because the food reserve lowers hunger and changes decisions. B against C therefore does not cleanly isolate the effect of reserves, and three seeds are too few for a significant difference.
- **Learning:** no policy was trained. The differences come from placement and reserves, not from learning.

## 6. Checkpoint compatibility and migration

- **natural8 and natural9 unchanged.** Their session-blind digests at ticks 100 and 300 (seed 73) are identical on `db1b033` and on this branch. Tick 100 is pinned in a test.
- **natural9 → natural10:**
  - nobody moves;
  - positions, vitals, minds, memories and carries are kept.
- **natural10 → natural11:** one reserve per entity (40 on seed 73: 11 actors and 29 animals).
- **Same-rule migration** (natural11 → natural11) is refused.
- **Advancing a migrated world 30 ticks** never increases a reserve.
- **natural11 → natural10:**
  - allowed for a fresh world;
  - refused once any reserve is below its profile ("Cannot drop reserve-1…"), with the source untouched.
- **Backups, hashes and interrupted-migration recovery:** blocks 1–12 of `check-world-migration.mjs` pass for natural10 and natural11.

## 7. Distributed Host

`node scripts/check-host.mjs --world natural10|natural11 --radius 128`: **12/12 PASS each**, covering:

- lease and fencing;
- replica and standby promotion;
- crash recovery: 2.4 s (natural10), 2.6 s (natural11);
- restore and the reserve schema.

Reserves travel in the sealed checkpoint. Restore, promotion and region transfer copy them unchanged, and the fence refuses an increase.

Full validation: section 12.

## 8. Performance

Quiet machine, 650 ticks; data in `docs/performance/s2r1/tick-cost-quiet.json`.

| | natural9 | natural10 | natural11 |
|---|---|---|---|
| tick p50 (seed 73 / 11) | 21.2 / 27.7 ms | 23.8 / 26.7 ms | 24.7 / 27.0 ms |
| tick p95 | 63.6 / 64.3 ms | 28.3 / 32.4 ms | 29.5 / 32.4 ms |
| tick max | 1025 / 1400 ms | 45 / 50 ms | 47 / 103 ms |
| world creation | 0.6 / 1.4 s | 12.9 / 19.2 s (cold) | 4.2 / 5.3 s (caches warm) |

- **Lower p95 and max on natural10/11:** the habitat search fills the query caches during creation, so the cold first ticks are absorbed into creation.
- **Creation time is the main cost.** It reached 60 s under load (seed 5, while screenshots were rendering).
- **Browser:**
  - Chromium with SwiftShader (no GPU), 1200×800, DESKTOP_HIGH;
  - 208–350 draw calls and 0.17–0.59 M triangles per view;
  - FPS is not meaningful under SwiftShader and is not reported as device performance.

## 9. Evidence

`docs/performance/s2r1/visual/` (real engine checkpoints, seed 73, natural11):

| shot | shows |
|---|---|
| h01–h03 | founders at their safe habitats on A (highland forest, berry bushes), B (plateau grassland, water in view) and C |
| h04 | Fern-F's shared habitat |
| h05 | the first natural drink (Kin-A2, tick 218) |
| h06 | the first water reserve use (Fern-E, tick 901, 0.05) |
| h07 | an ibex at its spawn point |

The screenshots show placement. Food and water paths are evidenced by the numbers and the tests, not by the images.

## 10. Acceptance criteria

| # | criterion | status |
|---|---|---|
| 1 | safe habitat selection works | PASS (seeds 73, 11, 5; 2026 refused with reasons) |
| 2 | food and water reachable | PASS (A* paths ≤ 20 m / 25 m; independent check in tests) |
| 3 | NPCs spawn on A, B and C | PASS |
| 4 | animal habitats valid | PASS (seed 73 tested; walkers by path, birds by range) |
| 5 | reserves are finite | PASS |
| 6 | activation only when critical | PASS |
| 7 | no duplicate allocation | PASS (`??=`, same-rule migration refused, fence) |
| 8 | existing NPCs not relocated | PASS (migration block 18) |
| 9 | no hidden global knowledge | PASS by construction (nothing new in Observation DTOs; no test exercises a policy reading it) |
| 10 | checkpoints compatible | PASS (natural8/9 digests, migrations 5–11) |
| 11 | distributed authority | PASS (check-host natural10/11) |
| 12 | automated tests | PASS (one known flaky timeout, passes on rerun; see section 12) |
| 13 | performance benchmarked | PASS (quiet run; load-sensitive creation time noted) |
| 14 | real simulation evidence | PASS (2400-tick runs, engine checkpoints, screenshots) |

The mechanisms meet the brief. The **survival effect is modest**, which is why the status is partial.

## 11. Limitations

- **Survival:**
  - 11 of 33 actors still die;
  - the brain policy and forage-2 sometimes fail to reach water 3–25 m away.
  - The reserve only delays these deaths by 300 ticks (thirst) or about 360 ticks (hunger).
- **The tick-1 food use** by mind NPCs (starting hunger 0.85) is an existing setting and is kept.
- **Creation cost:** 13–19 s cold, up to 60 s under load.
- **R512** is not supported for every seed (seed 73 refused).
- **Seed 2026** has no safe habitat on any rule set.
- **No policy training was performed;** reserves are invisible to the policy.
- **Browser worker streaming falls back to the main thread** under headless SwiftShader ("Payload props"). This also appears in the S2R evidence and is pre-existing.
- **Not tested:**
  - physical LAN devices, Android or iOS;
  - real GPU performance.

## 12. Validation (Node v24.24.0, Linux, this machine)

| command | result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | 326/327 PASS. Failure: `tests/embodiment.test.ts` "hierarchical detail releases its geometry…", a 5 s timeout under parallel load (known flaky, also on main). PASS on rerun with `tests/s2r1-survival.test.ts`: 14/14 |
| `npx vitest run tests/s2r1-survival.test.ts` | 9/9 PASS (includes the animal-habitat test added after the full run started) |
| `npm run build` | PASS |
| `npm run test:host-cli` | PASS |
| `npm run assets:validate` | PASS (31 assets, 93 files) |
| `npm run test:host` | PASS |
| `npm run test:ecology-host` | PASS |
| `npm run test:m2r1-host` | PASS |
| `node scripts/check-host.mjs --world natural10 --radius 128` | 12/12 PASS |
| `node scripts/check-host.mjs --world natural11 --radius 128` | 12/12 PASS |
| `node scripts/check-world-migration.mjs natural5` … `natural9` | 9/9 PASS each |
| `node scripts/check-world-migration.mjs natural10`, `natural11` | 9/9 PASS each (block 18 included) |
| `node scripts/audit/s2r1-survival.mjs …` | done (section 5) |
| `WORLD=natural11 … python scripts/check-s2-visual.py` | 7 views captured (section 9) |

