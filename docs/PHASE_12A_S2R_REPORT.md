# Phase 12A-S2R: Survival Navigation, Cognitive Memory and Performance Stabilisation

**Status: PARTIAL.**

- **Survival improved, not solved.** `natural9` (forage-2) keeps **20 of 33** actors alive after 2400 ticks over three seeds, against **16 of 33** for natural8 (forage-1). Continent C goes from 1/9 to 3/9 alive. Two actors that natural8 kept alive die under natural9.
- **Cold start.** The first tick of a fresh process remains 1.8–2.6 s without a warm-up. With the new read-only `engine.warm` it drops to 37–68 ms. The Dedicated Host now warms up before its first tick and whenever a standby installs a commit.
- **natural8 is unchanged:** its digests are pinned.

This phase does not proceed to OPT.5 or 12A.2.

- **Branch:** `feature/phase-12a-s2r-survival-nav`, based on `main` `3408c47`.
- **Machine:** Node v24.24.0, Linux x86-64, 8 cores, CPU only. Browser views use Chromium headless with SwiftShader (software WebGL); no real GPU or mobile device was tested.

Related: [S2 report](PHASE_12A_S2_REPORT.md), [architecture](FOOD_SURVIVAL_ARCHITECTURE.md), [observations and forage-2](SURVIVAL_OBSERVATIONS.md).

## 1. Milestone 1: reproduced failures (natural8, seed 73)

A per-actor trace every 20 ticks (thirst, net movement, contacts, seen and heard water, host-truth distance to fresh water) showed three patterns:
1. **Obstacle loops.** forage-1 switches side on every new obstacle episode, so actors at a rock field or ridge move 0.1–2 m net per 100 ticks.
2. **Unreachable sound.** Heard water 20–40 m away pulls actors straight into the same barrier; they never reach it.
3. **Visible but unreachable bank.** Kin-A2 saw water 1.5–8 m away for 900 ticks but could not reach a drinkable bank.

On continent C (seed 73) the actors start on a narrow peninsula. A large non-standable block lies between them and the fresh river. A* (host truth, 0.5 m grid) finds a 63–65 m route at tick 1, about 13 m longer than the straight line.

## 2. What was built

### Rule versioning
`natural9` = natural8 with `forage: "forage-2"`.
- `survival-1` and `fauna-diet-1` are unchanged.
- No released id was edited; `forageRules` = `["forage-1", "forage-2"]`.
- `validModel` accepts the survival keys only as natural8 or natural9.
- The natural8 trajectory is pinned at tick 200 (`ace0a910dc2fe828`, session-blind) in `tests/s2r-survival.test.ts`.
- Digests at ticks 200, 800 and 1400 were identical before and after every S2R change.

### Milestone 2: private cognitive spatial memory
Per actor, `Actor.forage.map` (`src/survival/navigate.ts`) holds:
- remembered drinking, harvest and stuck places (≤ 16, merged, least recently used forgotten first);
- walked 4 m tiles (≤ 96);
- its own trail every 10 ticks while pursuing a need (≤ 16);
- wall-following and escape state.

The host updates it only from the actor's own body and its own drinks and harvests (idealised path integration, as forage-1's recalled places).

The decision sees only `NavView`: bearings relative to its heading, coarse distance bands, a `stuck` body sense and the least-walked direction. No coordinates, ids, stocks, map or routes reach it (tested), and memory is never shared.

### Milestone 3: obstacle-loop detection and recovery
- **Loop detection:** pursuing a need for ≥ 80 ticks with less than 1.5 m net movement over 80 ticks, or less than 3 m over 160.
- **Recovery:**
  - remember a barrier where it stands;
  - switch the wall side;
  - walk 40–320 ticks (doubling) towards an escape point it chooses: along visible water when it sees some, otherwise the least-walked direction.
- **Wall following:** Bug-style, one side for a fixed budget per episode (30/60/120 ticks), leaving the wall when the target is no longer on the wall side.
- **Barrier memory:** a target bearing pointing at a remembered barrier less than 5 m away is not retried from there.

### Milestone 4: experience-based water navigation
- **Target order:**
  - remembered drinking places come before heard water;
  - after 3 loops in a row without relief, heard water is no longer followed (explore instead);
  - when water is visible, the escape runs along it.
- **Scouting:** while it knows no drinking place, an actor starts looking for water at thirst 0.15 instead of the need threshold.
- All of this uses only the actor's own experience.

### Milestone 5: cold-start and tick performance
All changes are exact: the caches never change results.

| Change | File | Effect |
|---|---|---|
| `drinkHere` fresh-cell prefilter before the depth samples | `src/survival/water.ts` | warm p50 31.3 → 18.7 ms (seed 73, natural8) |
| `cellsAround` and heard-water candidate caches | `water.ts` | part of the above |
| `drinkNear` skips cells whose farthest point + 1 m is beyond the radius | `water.ts` | cold first tick at tick 300: 2.8 s → 1.95 s (natural9) |
| `engine.warm(snapshot)`: restore and validate, then the next tick's read-only sense queries; no state, planner or outcome touched | `src/host/engine.ts` | first tick after warm-up: 37–68 ms; same digest as a cold process |
| Host warms up before its first tick; a standby warms up on each installed commit (instead of a bare restore) | `scripts/host/main.mjs`, `member.mjs` | crash recovery in the host check 3.3–3.4 s → 2.38 s; election warm-up 556 ms |

**Exactness:**
- 4000 random `drinkNear` queries (radii 9 and 40 m fresh, 1.5 m salt and fresh; 101 221 points) were compared with the S2 code: 0 differences. A test keeps the comparison.
- With the prefilter disabled (`setFreshFilter(false)`), results are identical (tested).

## 3. Survival benchmark (`scripts/audit/s2r-survival.mjs`, 2400 ticks, R = 128)

Seed 2026 cannot be created on either world (`founders-1: no safe founder site on CONTINENT_C`; unchanged since M1), so it is recorded as refused. Raw data: `docs/performance/s2r/s2r-survival.json`.

| Seed | natural8 alive | natural9 alive | Loops detected (n9) |
|---|---|---|---|
| 73 | 4/11 | 6/11 | 70 |
| 11 | 4/11 | 5/11 | 53 |
| 5 | 8/11 | 9/11 | 38 |
| **Total** | **16/33** | **20/33** | |

| Continent (all seeds) | natural8 | natural9 |
|---|---|---|
| A | 7/13 | 8/13 |
| B | 8/11 | 9/11 |
| C | 1/9 | 3/9 |

**Per-actor changes:**
- natural8 deaths that survive under natural9 (6):
  - seed 73: Kin-A2, Kin-B2;
  - seed 11: Fern-E, Kin-C2;
  - seed 5: Fern-E, Kin-C2.
- Regressions (2):
  - seed 11 **Kin-B2 starves at tick 520**: it starts hungry (0.86), and at its first wall contact forage-2's wall following (instead of forage-1's blind left turn) leaves it in a narrow ridge crevice, where it visits 4 tiles in 540 ticks;
  - seed 5 **Kin-A1 dies of thirst at tick 2043**.
- Other deaths are thirst, except Kin-B2 (hunger).

**Invariants measured on every run:**

| Invariant | Result |
|---|---|
| Teleports (largest single-tick displacement of a living actor) | 0.1 m, one motor step |
| Replay: restored at tick 600 + 100 ticks against uninterrupted | equal (all 6 runs) |
| Snapshot size | natural9 max 47 204 B; natural8 38 430 B; limit 64 000 |
| Tick p50 (ms) | natural8 17.1 / 20.5 / 21.2; natural9 17.9 / 21.5 / 24.5 |
| Cold first tick, fresh process from the tick-2400 checkpoint (ms) | natural8 1580 / 1885 / 2448; natural9 1813 / 2568 / 2602 |
| Same, after `engine.warm` | warm-up 1278–2066 ms, then first tick 37–68 ms; digests equal to the cold run |

Hunger and thirst rates, physics and authority checks are unchanged. Every move is still validated by `authority.blocked`.

## 4. Milestone 6: checkpoints and distributed authority

| Check | Result |
|---|---|
| `node scripts/check-host.mjs --world natural9 --radius 128` | PASS 12/12, three runs (two before warm-up, one with it) |
| `node scripts/check-host.mjs --world natural8 --radius 128` (with warm-up) | PASS 12/12 |
| `node scripts/check-world-migration.mjs natural9` (new block 17: natural8 ⇄ natural9 via CLI) | PASS 9/9: up keeps vitals, minds, carries, cues, food, biomass and wildlife (animal altitude re-seat < 1 mm, as for every fauna migration); fresh natural9 goes down; natural9 with spatial memory is refused (source untouched) |
| `check-world-migration.mjs` natural5 / 6 / 7 / 8 | PASS 9/9 each |
| Memory schema | `validMap` checks keys, bounds, unit vectors and integers; tampered maps are refused by `validateWorld` (tested) |

## 5. Tests (exact commands)

| Command | Result |
|---|---|
| `npx tsc --noEmit -p .` | PASS |
| `npm test` | PASS 319/319, twice in a row (35 files; new `tests/s2r-survival.test.ts`, 10 tests) |
| `npm run build` | PASS |
| `npm run test:host` | PASS (13) |
| `npm run test:ecology-host` | PASS (12) |
| `npm run test:host-cli` | PASS (2) |
| `npm run test:m2r1-host` | PASS (5) |
| `npm run assets:validate` | PASS (31 assets, 93 files) |

**Flaky test, pre-existing.** `tests/embodiment.test.ts` "hierarchical detail releases its geometry when leaving the surface" sometimes exceeds vitest's 5 s timeout in the parallel suite. It takes 2.2 s alone.
- On `main` `3408c47` it failed 1 of 2 full runs.
- It failed twice on this branch before the S2R test file was made lighter (one shared engine run instead of five); after that, 2 of 2 full runs passed.
- The test was not changed.

## 6. Milestone 8: browser evidence

Commands:
```
node scripts/s2r-scenarios.mjs s2r-evidence/checkpoints
WORLD=natural9 SCREENSHOT_DIR=s2r-evidence python scripts/check-s2-visual.py
```
Chromium uses SwiftShader at DESKTOP_HIGH. Each view loads a sealed checkpoint produced by the real engine; the camera is presentation only. The page reported no errors.

Images are in `docs/performance/s2r/visual/` (metrics in `metrics.json`).

| View | Content |
|---|---|
| r01-loop-detected | Fern-F (natural9, tick 290) at a loop detected among logs and trunks: memory `f b`, loops 1, escape 40 |
| r02-recovering | Fern-F, tick 410: wall following and escape (loops 2), 4.5 m net from r01 |
| r03-water-after-loop | Fern-F drinks at a river at tick 611, 321 ticks after the loop; a drinking place is remembered |
| r04-remembered-water | Kin-A1 drinks at a remembered place (uses ≥ 2), tick 269; the water edge is outside the frame |
| r05 / r06 natural8 | Fern-F at the same ticks under natural8: 11.2 m net (it was not stuck there under forage-1; the views show the trajectories diverge) |
| r07-continent-C-unresolved | Kin-C1 at tick 620 after 3 loops, stopped behind a rock ridge between it and the river |

Software GL measured 5–12 FPS, 0.28–0.61 M triangles and a 54–78 MB JS heap, with terrain converging in 0–94 s. These are not GPU performance figures.

## 7. Constraints kept

- **No global knowledge:** no global maps, hidden food or water locations or optimal routes reach any NPC. Memory comes from the actor's own body and is private.
- **No teleport:** the largest step is 0.1 m.
- **Physics unchanged:** no authoritative physics was weakened; collision, depth, slope and step checks are unchanged.
- **Needs unchanged:** hunger and thirst rates are unchanged.
- **No new RL:** no RL algorithm was added. forage-2 is scripted, like forage-1.
- **Diet and conduct:** humanoid food stays plant-only and humanoids stay non-lethal.

## 8. Open limitations

1. **Continent C, seed 73:** all five actors still die of thirst at tick 1329.
   - From Kin-C1's position at tick 900, the host-truth A* (0.5 m grid) exhausts its open set after 8716 nodes without reaching any of the 12 nearest banks, while a 65 m route existed at tick 1.
   - Either the actors walk into pockets they cannot leave, or the 0.5 m probe grid is coarser than the 0.1 m motor step. Not resolved.
2. **Two regressions** against natural8 (§3). forage-2 is better on aggregate (+4 survivors over 33 actors) but not on every actor.
3. **Cold first tick without warm-up is still 1.8–2.6 s.** The fix is the warm-up path (Dedicated Host start, standby install).
   - A process that steps a checkpoint without calling `warm` remains exposed.
   - The warm-up itself takes 1.3–2.1 s and happens before the lease matters.
   - A standby pays about 27 ms median (max 140 ms) per installed commit for it.
4. **Kin-A1 (seed 73) ends at thirst ≈ 0** in the final run (it drinks regularly). Earlier traces ended at thirst 1 but alive; not an open issue now.
5. **Evidence limits:** the browser evidence is software GL only; no real-device LAN, Android or iPhone test.
6. **Not learned:** forage-2 is scripted. Embodied learning stays in 12A.3, which is gated.

## 9. Changed files

- **Survival:**
  - `src/survival/navigate.ts` (new);
  - `forage.ts` (`forage2`);
  - `step.ts` (memory updates, `navView`);
  - `record.ts` (`validMap`, forage-aware validators);
  - `rules.ts` (`forage-2`);
  - `water.ts` (exact caches and skips);
  - `reward.ts` (episode world natural8 or natural9).
- **World and engine:**
  - `src/biosphere/authority.ts` (`natural9Model`);
  - `src/planet/state.ts`, `world-migration.ts` (natural8 ⇄ natural9);
  - `src/host/engine.ts` (`warm`, survival for forage-2);
  - `src/transport/scenarios.ts` (type);
  - `src/biosphere/embodied-demo.ts` (overlay list).
- **Host and CLI:** `scripts/host/main.mjs` (`--world natural9`, warm-up, `warmMs` status), `member.mjs`, `scripts/world-migrate.mjs`.
- **Checks:** `scripts/check-host.mjs`, `scripts/check-world-migration.mjs`.
- **Tools:** `scripts/audit/s2r-survival.mjs`, `scripts/s2r-scenarios.mjs`, `scripts/check-s2-visual.py`.
- **Tests:** `tests/s2r-survival.test.ts`.
- **Docs:** this report, `FOOD_SURVIVAL_ARCHITECTURE.md`, `SURVIVAL_OBSERVATIONS.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `README.md`, `CHANGELOG.md`.
