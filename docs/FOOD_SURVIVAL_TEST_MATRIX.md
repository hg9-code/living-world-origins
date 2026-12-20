# Phase 12A-S1: Food and Survival Test Matrix

Evidence comes from `node scripts/audit/s1-survival.mjs docs/performance/s1/s1-survival.json --ticks 2400`, which uses the real engine at natural7 R128 with seed 73 and Q-table `public/models/q1.json`. Natural5 gives identical results.

Status values:
- **IMPLEMENTED**: verified in code and at runtime.
- **PARTIAL**: some parts exist, but the behaviour is not complete end to end.
- **MISSING**: no implementation exists.
- **NOT IMPLEMENTED**: the scenario cannot run because the feature is missing.
- **NOT TESTED**: not verified with the tests available.

## Baseline commands (`main` 18447b3, before any S1 file)

| Command | Exit | Duration | Result |
|---|---|---|---|
| `npm run typecheck` | 0 | 4.2 s | PASS |
| `npm test` | 1 | 119 s | 293 / 294. The only failure is the known flaky `tests/embodiment.test.ts` "hierarchical detail releases its geometry…" (5 s timeout under load). It passes alone: `npx vitest run tests/embodiment.test.ts` gives 5 / 5. |
| `npm run build` | 0 | 7.5 s | PASS, no warnings |
| `npm run test:host-cli` | 0 | 7.3 s | PASS |
| `npm run assets:validate` | 0 | 0.6 s | PASS |
| `npm run test:host` | 0 | 37.7 s | PASS |
| `npm run test:ecology-host` | 0 | 39.4 s | PASS (12 checks) |
| `node scripts/check-world-migration.mjs natural5` / `natural6` / `natural7` | 0 / 0 / 0 | 36 / 36 / 46 s | PASS |

Raw summary: `docs/performance/s1/baseline-summary.txt`.

## Runtime scenarios

| # | Scenario | Setup | Observed | Status |
|---|---|---|---|---|
| 1 | NPC active without eating | natural7, 2400 ticks | Nova (orbit): hunger stays at 0.1 and vitals are frozen. Deer: no meals, die of **energy** exhaustion at tick 1078 (hunger 0.21). With ecology, Kin-C2 and Kin-A2 starve: hunger 1 at tick 1501, dead at 1750. | PARTIAL: hunger works, but too slowly to matter by default; Nova is exempt |
| 2 | NPC approaches visible edible plants | distances to `berry-01` and to the plant patch | NPCs move about patches within 12 m (observation). Nothing targets a berry bush: bushes are 0.7–7.8 m away, 74–153 within 60 m, and none is a resource. | MISSING (for visible plants); PARTIAL (abstract patch) |
| 3 | NPC harvests plant food | n/a | No harvest action exists; `consume` reduces patch stock directly. | NOT IMPLEMENTED |
| 4 | NPC eats harvested food | 2400 ticks | Eats straight from the patch: humanoids 8–38 meals (consume + drink), hunger falls 0.85 → 0.11–0.16. Nothing is eaten from an inventory. | PARTIAL |
| 5 | NPC searches for drinking water | real water vs water patch | The water patch has depth 0 in all regions. Real water is 4–24 m away; there is no walking route for Kin-A1 or Kin-B1. No NPC seeks terrain water. | MISSING |
| 6 | NPC drinks safely | 2400 ticks | `drink` on the patch: 2–30 drinks per humanoid, thirst kept at 0.006–0.46. Safety gate: water / inanimate only. | PARTIAL (abstract water) |
| 7 | Deer grazes | default and ecology | Default: reflex never reaches a patch (0 meals), dies of exhaustion. Ecology: `forage` within 8 m; each deer eats once (birth cost 1 stock), then rests until age 480. | PARTIAL |
| 8 | Ibex forages on highland terrain | 11 ibex, 2400 ticks | "graze" raises energy by habitat score; energy 0.6–1. No resource is read or reduced, no thirst. | PARTIAL (energy only) |
| 9 | Hare searches for vegetation | 21 hares | Same as ibex; energy 0.58–1. | PARTIAL (energy only) |
| 10 | Bird lands and feeds | 16 birds | Ticks in the landing state: finch 203, chough 593, gull 328. Ground or perch rest raises energy (finch "graze" +0.012/tick). No food item, no drinking. | PARTIAL (no feeding) |
| 11 | Two agents compete for the same food | ecology, region E plant stock 1, Deer-E and Deer-F (moved from F) on the patch, hunger 0.9 | Tick 1: Deer-E consumes and stock goes 1 → 0; Deer-F gets nothing. Ticks 2–3: stock stays 0, no further meals. | IMPLEMENTED (abstract patch) |
| 12 | Food resource is depleted | same | Stock reaches 0; `consume` requires stock > 0. Long runs show E plant 0 at tick 50. | IMPLEMENTED (abstract patch) |
| 13 | Food resource regenerates | stock set to 0 | +1 at tick 30 and tick 90 (growthTicks 30, summer); cap 3. Depends on season, not on habitat. | PARTIAL (time and season only) |
| 14 | Food transported by vehicle | M2 / M2R scenarios and tests | Berries and grain are provisioned, loaded, carried and unloaded with mass conserved and owner kept. **Not edible.** | PARTIAL |
| 15 | Checkpoint restores survival and resource state | ecology, 100 ticks, then a JSON checkpoint, then 100 ticks | Hash `c0b689a7…` identical to the uninterrupted run; vitals, meals, patches, wildlife energy and Life identical. | IMPLEMENTED |

## Capability classification

| Capability | Status | Evidence / files | Missing dependencies |
|---|---|---|---|
| NPC hunger, thirst, energy, fatigue, temperature, health | IMPLEMENTED | `simulation/world.ts` evolve; long runs | versioned rates |
| Hunger / thirst lead to death | IMPLEMENTED (ecology run: 2 starvation deaths) | `evolve` stress → health | n/a |
| Movement consumes energy; rest restores it | IMPLEMENTED | deer exhaustion at tick 828 | rest behaviour for grazers |
| Eating and drinking restore | IMPLEMENTED (patch) | `simulate` consume/drink −0.6 | n/a |
| Vitals for orbit / survey actors | MISSING | Nova frozen at 0.1 | n/a |
| Food inventory, harvest, store, share | MISSING | no type or action | inventory schema |
| Edible resources tied to visible plants | MISSING | flora is stateless; species `food` lists are unused | resource layer |
| Drinkable terrain water | MISSING | water patch depth 0 | water access points |
| Observation without hidden state | IMPLEMENTED | `sensors.ts`, `patchObject` (bearing, band, hue) | n/a |
| Foraging policy | PARTIAL | fixed Q-table plus rule brain; deer reflex | training evidence |
| Movement authorisation for all policies | PARTIAL | `authorize` runs only with `life`; Nova in deep water for 1420 ticks | n/a |
| Animal hunger / thirst / diet | MISSING | wildlife has energy only | n/a |
| Grazing depletes biomass | MISSING | no biomass | n/a |
| Bird feeding / drinking | MISSING | energy on perch or ground | n/a |
| Depletion and exclusivity | IMPLEMENTED (patch) | scenarios 11–12 | n/a |
| Regrowth | PARTIAL | season only | habitat and water dependence |
| Food on vehicles | PARTIAL | cargo-1 conserved, not edible | n/a |
| Distributed authority over food | IMPLEMENTED (patch) | owner-only simulation; verification replays stock changes; `test:ecology-host` | fence bounds on stock and vitals |
| Checkpoint persistence | IMPLEMENTED | scenario 15; migrations PASS | n/a |
| Visual state of food | MISSING | patches are not rendered in 3D | n/a |
| Three continents: food and water reachable | PARTIAL | patches reachable except F (blocked); real water unreachable for Kin-A1 and Kin-B1 | n/a |
