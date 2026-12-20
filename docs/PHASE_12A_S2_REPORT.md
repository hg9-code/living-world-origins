# Phase 12A-S2: Grounded Food, Water and Survival

**Status: PARTIAL.**

The mechanics work and pass their checks: food from real plants, drinking from real terrain water, harvest, carry, eat, animal diets, bird feeding, transported food, authority fencing, migration and replay. Survival outcomes are weak:
- **4 of 11 actors** are alive after 2400 ticks; 7 die of thirst.
- Every actor on continent C dies; its fresh water is about 50 m away.

S2 is not complete. This phase does not proceed to OPT.5 or 12A.2.

- **Branch:** `feature/phase-12a-s2-survival`, based on `main` `a88bac3`.
- **Seed and world:** seed 73, R = 128, `natural8`, Node v24.24.0, Linux x86-64 (CPU only).
- **Browser evidence:** Chromium headless with SwiftShader (software WebGL). No real GPU device was tested.

Related documents: [architecture](FOOD_SURVIVAL_ARCHITECTURE.md), [resource model](FOOD_RESOURCE_MODEL.md), [observations](SURVIVAL_OBSERVATIONS.md), [S1 audit](FOOD_SURVIVAL_AUDIT.md), [S1 matrix](FOOD_SURVIVAL_TEST_MATRIX.md).

## 1. What natural8 adds

`natural8` = natural7 + three new rule ids (`src/biosphere/authority.ts`). Released ids are unchanged.

| Rule id | Content | File |
|---|---|---|
| `survival-1` | Physiology rates: hunger 0 → 1 in 1800 ticks, thirst 0 → 1 in 1200. Per-item nutrition, drinking relief 0.45, reach 1 m (harvest) and 1.2 m (drink), carry ≤ 3 kg. Walking energy is about 200 m per charge. | `src/survival/rules.ts` |
| `forage-1` | Local food and water goals layered over each actor's own base policy, plus observation v2. | `src/survival/forage.ts`, `step.ts` |
| `fauna-diet-1` | Animal hunger, thirst, diets, moisture from forage, grazing biomass and bird feeding. | `src/survival/rules.ts`, `src/biosphere/wildlife.ts` |
| `survival-reward-1` | RL-ready reward terms and a reproducible episode descriptor. No training. | `src/survival/reward.ts` |

Every NPC policy now evolves its vitals: pinned, grazer, orbit, survey and directed. Every move is checked against `authority.blocked`. Humanoid food is plant-only (berries, nuts, grain, roots, herbs, seed) and humanoids stay non-lethal.

The old abstract region patches stay in the state schema and still regrow, but natural8 actors never perceive or consume them.

## 2. Acceptance criteria

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | natural8 exists | PASS | `models.natural8`; host `--world natural8`; migration `--model natural8`; demo `&world=natural8` |
| 2 | Legacy worlds unchanged | PASS | Digests of legacy, legacy + ecology, natural4–7 and natural7 + ecology are identical to `main` (`docs/performance/s2/legacy-digests.json`, pinned in a test). `check-world-migration` natural5/6/7 pass. |
| 3 | Survival rules versioned | PASS | Frozen tables with ids; `validModel` accepts the new keys only as natural8 |
| 4 | Every NPC policy evolves vitals | PASS | Nova (orbit): hunger 0.10 → 0.84, thirst → 1, dies at tick 1329. It was frozen at 0.1 in S1. |
| 5 | Food maps to real flora | PASS (with limits) | Food sources are `berry-01` (berry bush) and `oak-01`/`oak-02` (nut tree) placements, keyed by placement id. Grain and roots have no flora asset. Nut trees show no visual depletion. |
| 6 | Real terrain water drinkable | PASS | Fresh river or lake banks only, depth > 0.05 m, safe current. The sea is refused. The body may not stand in deep water (0 actor steps in deep water). |
| 7 | Harvesting works | PASS | 54 harvests and 38 refusals in 2400 ticks; v03 |
| 8 | Inventory works | PASS | `Actor.carry` cargo-1 entries, ≤ 3 kg, validated each tick |
| 9 | Eating works | PASS | 47 meals, all from carried plant food; v05 |
| 10 | Drinking works | PASS | 224 NPC drinks; v06 |
| 11 | Resource depletion works | PASS | Exclusive `take`. Competition: Kin-A2 took the last unit and Kin-A1 got nothing. Bare bush at tick 150 (v04). |
| 12 | Resource regeneration works | PASS | Habitat-aware: forest bush +1 at ticks 135, 269 and 403. Bush regrown at tick 265 (v11). |
| 13 | Animal hunger and thirst work | PASS | Wildlife at tick 2400: hunger p95 0.36, thirst p95 0.32. 17 removals, all of old age, none from diet; 8 births. |
| 14 | Grazing consumes biomass | PASS | 2843 grazing bites, 10123 pool regrowth steps; biomass deltas in E, W, N, S and B |
| 15 | Bird feeding works | PASS | 4838 bird feeds, only on the ground (gull on a shore after landing, v10) |
| 16 | Local observations work | PASS | Observation v2 keys are tested. No coordinates, ids or stocks reach the policy. Cue values are learned. |
| 17 | Transported food is edible | PASS | Provision → load → sail (48 ticks) → unload → ration → eaten 1 tick later (v12, v13) |
| 18 | Distributed authority remains safe | PASS (with risk) | Per-region survival fence. `check-host --world natural8 --radius 128` passes 12/12, three times. It failed before the fix described in §7. The cold first tick (2.3 s) is close to the 2.2 s lease. |
| 19 | Checkpoint migration works | PASS | natural7 → natural8, reported. Going back down is refused when anything would be lost; CLI block 16 checks it. |
| 20 | Deterministic replay passes | PASS | Uninterrupted and restored hashes are identical (`b39a8b22…`). Across processes: the host coordinator replays every leader commit and requires the same hash, including after promotion of a fresh leader (host check). |
| 21 | All three continents validated | **PARTIAL** | Food on all three. Fresh water is 9–20 m away on A, about 16 m on B and 50–52 m on C. Every C actor dies of thirst; Kin-C2's route was not found within 4000 A* nodes. |
| 22 | Performance benchmarked | PASS | §6 |
| 23 | Automated tests pass | PASS | `npm test` 309/309; host, ecology host, migrations, host CLI and assets all pass (§5) |
| 24 | Browser visual evidence exists | PASS (software GL) | 16 views in `docs/performance/s2/visual/` |

## 3. NPC survival (2400 ticks, `docs/performance/s2/s2-survival.json`)

| Actor | Continent / region | Policy | Fate | Notes |
|---|---|---|---|---|
| Kin-A1 | A / W | pinned | alive | 59 interacts, 9 consumes, 5 drinks |
| Kin-A2 | A / W | pinned | thirst, t 1329 | 1320 left turns: stuck in obstacle following, never drank |
| Fern-F | A / F | pinned | alive | 90 drinks |
| Deer-F | A / F | grazer | alive | 38 consumes, 5 drinks |
| Kin-B1 | B / B | pinned | alive | 123 drinks |
| Kin-B2 | B / B | pinned | thirst, t 1674 | 1 drink |
| Nova | C / E | orbit | thirst, t 1329 | The orbit policy has no forage layer |
| Fern-E, Kin-C1, Kin-C2 | C / E | pinned | thirst, t 1329 | Fresh water about 50 m away; they harvested nuts |
| Deer-E | C / E | grazer | thirst, t 1329 | |

- **Learned cues:** every humanoid that harvested learned the ripe cue it found as positive: 0.32 berries (A and B founders, Fern-F) or 0.12 nuts (C founders, Fern-E). Those that tried bare plants learned 0.22 and 0.18 as empty (0 yields from 2 tries).
- **Deaths:** all of thirst, never hunger. Food is close everywhere (nearest edible source 0.7–7.8 m). Water is the limit.

## 4. S1 scenario matrix under natural8

| # | S1 scenario | S1 status | natural8 status | Evidence |
|---|---|---|---|---|
| 1 | NPC active without eating | Nova's vitals frozen | IMPLEMENTED | Nova's hunger and thirst evolve; it dies of thirst at 1329 |
| 2 | NPC approaches visible edible plants | MISSING | IMPLEMENTED | Kin-B1 more than 2.5 m away, then approaches and harvests; v01–v03 |
| 3 | NPC harvests plant food | NOT IMPLEMENTED | IMPLEMENTED | 54 harvests, 38 validated refusals |
| 4 | NPC eats harvested food | PARTIAL (patch) | IMPLEMENTED | 47 meals from carry |
| 5 | NPC searches for drinking water | MISSING | PARTIAL | Steers to seen, heard or recalled water; 7/11 die of thirst |
| 6 | NPC drinks safely | PARTIAL (abstract) | IMPLEMENTED | Fresh banks only, re-checked when drinking, 0 deep-water steps |
| 7 | Deer grazes | PARTIAL | IMPLEMENTED | Deer-F 38 consumes; v07. Deer-E dies of thirst. |
| 8 | Ibex forages on highland terrain | PARTIAL (energy only) | IMPLEMENTED | Grass and browse pools, moisture; no diet deaths; v08 |
| 9 | Hare searches for vegetation | PARTIAL (energy only) | IMPLEMENTED | Grass pools; v09. Hares never took berries (`browsed` 0). |
| 10 | Bird lands and feeds | PARTIAL (no feeding) | IMPLEMENTED | 4838 ground feeds; v10 |
| 11 | Two agents compete for the same food | IMPLEMENTED (patch) | IMPLEMENTED | Exclusive `take` on a real bush |
| 12 | Food resource is depleted | IMPLEMENTED (patch) | IMPLEMENTED | Bare bush with hidden fruit (v04) |
| 13 | Food resource regenerates | PARTIAL (season only) | IMPLEMENTED | Season × temperature × rain × water × soil |
| 14 | Food transported by vehicle | PARTIAL (not edible) | IMPLEMENTED | Eaten after landing (v13) |
| 15 | Checkpoint restores survival state | IMPLEMENTED | IMPLEMENTED | Identical hash; 35620 B checkpoint, 4060 B of survival state |

Totals: 14 IMPLEMENTED, 1 PARTIAL (scenario 5), 0 MISSING, 0 NOT TESTED.

## 5. Validation commands (final code)

| Command | Exit | Duration | Result |
|---|---|---|---|
| `npm run typecheck` | 0 | 4.1 s | PASS |
| `npm test` | 0 | 128 s | 34 files, 309/309 (S2: `tests/s2-survival.test.ts` 15/15) |
| `npm run build` | 0 | 7.7 s | PASS |
| `npm run test:host` | 0 | 38.7 s | PASS |
| `npm run test:ecology-host` | 0 | 40.2 s | PASS |
| `npm run test:host-cli` | 0 | 7.3 s | PASS |
| `npm run assets:validate` | 0 | 0.6 s | PASS |
| `node scripts/check-world-migration.mjs natural5` / `natural6` / `natural7` / `natural8` | 0 / 0 / 0 / 0 | 35 / 34 / 44 / 40 s | PASS (natural8 includes the natural7 ⇄ natural8 CLI block) |
| `node scripts/check-host.mjs --world natural8 --radius 128` | 0 | 52 s | 12/12 PASS (also passed twice before) |
| `node scripts/check-host.mjs --world natural7 --radius 128` | 0 | 35 s | 12/12 PASS |
| `node scripts/audit/s2-legacy-digest.mjs` and diff against the pinned file | 0 | 10.5 s | identical |
| `node scripts/audit/s2-survival.mjs docs/performance/s2/s2-survival.json --ticks 2400` | 0 | 124 s | probe (§3, §6) |

## 6. Performance (CPU, single process, nothing else running)

| Measure | natural8 | Reference |
|---|---|---|
| Tick, 2400 ticks | p50 25.7 ms, p95 46.7 ms | natural7 (S1): p50 8.9 ms, p95 15.6 ms |
| Worst tick in the run | 2496 ms (the cold first tick) | — |
| Cold first tick, fresh process from a checkpoint | 2.3 s | natural7: 0.7 s |
| Snapshot | 22.0 KB at start, 30.7 KB at end, 36.8 KB max | limit 64 KB |
| Checkpoint | 35.6 KB, of which 4.1 KB survival; restore 2.0 ms | |
| Heap growth over the run | 90 MB; RSS 461 MB | |
| `foodNear` 9 m | cold p50 0.28 / p95 9.8 ms; warm p50 0.011 ms | S1 flora scan 6300 ms |
| `drinkNear` 40 m | cold p50 3.3 / p95 15 ms; warm p50 0.022 ms | |
| `sourceById` | p50 0.012 ms | |
| `reach` A* (reports only, not in the tick) | 43 ms – 1.1 s (124–4000 nodes) | S1 walk route 13000 ms |
| Browser (SwiftShader, DESKTOP_HIGH) | 145–381 draw calls per view; RAF p50 0.3–0.9 s | Software rendering: not a GPU frame-rate measure |

## 7. Distributed authority

- **Fence** (`fenceSurvival`, `src/survival/record.ts`). Every region step is checked:
  - food and biomass deltas, and carry contents and mass;
  - hunger and thirst may rise at most at their rates and fall only by the relief of an action;
  - movement passes the terrain check, and forage memory is valid.

  The coordinator then replays every commit (`engine.advance`) and compares hashes.
- **Defect found and fixed.** The first natural8 host check failed at live migration with "Coordinator refused commit".
  - Cause: a leader newly promoted from standby spent about 8.3 s on its first tick. Its cold 60 m bank scans sampled about 25 × 25 terrain cells per actor, so it missed the 2.2 s lease.
  - Fix, part 1: heard water now comes from the hydrology atlas (river and lake cells). It is a direction only; drinking still needs a real bank.
  - Fix, part 2: fresh-only bank queries skip cells with no river or lake within two cells. On 2000 random land points they return the same points: 10026 points, 0 differences. A one-ring filter lost points in 62 queries, so two rings are kept.
  - Result: the cold first tick is 2.3 s and the host check passes 12/12 (three runs).
  - Open risk: 2.3 s is near the lease. A promoted standby has already restored its snapshot, which removes about 0.8 s of that.

## 8. Checkpoint migration

- **natural7 → natural8** (`world-migrate --model natural8`): adds empty food and biomass deltas, empty carries, empty forage memory and animal hunger/thirst. Identities, minds, memory, vitals, wildlife and fleet are unchanged. The report lists the added fields per actor and animal.
- **natural8 → natural7** is refused with "Cannot drop survival-1 … restore the backup instead" when there are food or biomass deltas, carries, or learned cues or places. A fresh natural8 world can go down.
- CLI check `check-world-migration.mjs natural8` block 16 covers the way up, a fresh way down, and a refused down with the source untouched.

## 9. Browser visual evidence (`docs/performance/s2/visual/`)

Each view is loaded from a sealed checkpoint produced by `scripts/s2-scenarios.mjs` and framed by `scripts/check-s2-visual.py`. Metrics, including the public food view, are in `metrics.json`.

| View | Tick | What it shows |
|---|---|---|
| v01 NPC sees a bush | 199 | Kin-B1 with the ripe bush B:shrub:136:172 in front |
| v02 NPC approaches | 221 | Kin-B1 near the bush |
| v03 NPC harvests | 228 | Harvest event at the bush |
| v04 Bush depleted | 150 | B:shrub:129:163 with its fruit hidden (`hiddenFruitInstances` 1) |
| v05 NPC eats | 3 | Kin-A1 eats berries |
| v06 NPC drinks at a river | 381 | Kin-B1 at a river bank |
| v07 Deer grazes | 508 | Deer-F head down |
| v08 Ibex feeds | 241 | Ibex-6 grazing on highland rock |
| v09 Hare forages | 241 | Hare-9 on grass |
| v10 Bird lands and feeds | 277 | Gull (Bird-27) on the shore after landing |
| v11 Food regrows | 265 | Same bush as v04 with berries again |
| v12 Food loaded | 69 | Boat with provisions (berries and grain) |
| v13 NPC eats transported food | 128 | Kin-B1 after landing |
| v14–v16 Food on A, B, C | 1500 | Berry bushes near founders of each continent. In v16 the bush is small in frame. |

Limits of this evidence:
- Software GL only, with no real-device test.
- Some views stopped waiting before terrain streaming converged (`convergedS` null, a 120 s cap).
- Fruit hiding is drawn for berry bushes only, from the public food view.

## 10. Remaining limitations

1. **Survival outcomes.** 4/11 alive at 2400 ticks; continent C loses everyone to thirst.
   - The forager is a scripted local layer, not a learned policy. It goes toward seen, heard or recalled water, with obstacle following.
   - Tuning it further toward omniscient navigation would break AGENTS.md ("do not silently replace a learning policy with omniscient scripted survival behaviour").
   - Next step: learned navigation (12A.3) or a cognitive map of the actor's own experience.
2. **Kin-A2** gets stuck in obstacle following (1320 left turns) and never drinks.
3. **Nova** (orbit) has no forage layer and dies of thirst.
4. **Hares never ate berries** in the run (`browsed` 0); they graze grass.
5. **Flora coverage.** Nut trees have no depleted visual state. Grain and roots have no flora assets (provisions only).
6. **Cold first tick** of 2.3 s, close to the 2.2 s host lease (§7). The natural8 tick p50 is 2.9× natural7.
7. **Pre-existing vessels-2 issue.** Unload without a target fails at sealing while the unloader's own landing reservation (20 ticks) covers the default spot. The food voyage scenario waits for it to expire.
8. **No RL training** (as required). The reward and episode descriptor are defined but no policy was trained.
9. **No real GPU or mobile device test.**

## 11. Readiness for OPT.5

**Not ready to start OPT.5 on the strength of S2 alone.** The food and water mechanics, authority, migration and evidence are in place, but survival is PARTIAL.

Before OPT.5 or 12A.2, the project owner should decide between:
- accepting the scripted forage layer's 4/11 survival as the S2 baseline for learning;
- or a follow-up for water navigation: a cognitive map of the actor's own experience, then a fix for continent C.
