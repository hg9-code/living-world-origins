# Phase 12A-S1: Food, Water, Foraging and Survival Audit

Audit only. No authoritative rule, schema, checkpoint format or test was changed. The only code added is a read-only probe, `scripts/audit/s1-survival.mjs`, which drives the real engine; its output is `docs/performance/s1/s1-survival.json`. Test matrix: [FOOD_SURVIVAL_TEST_MATRIX.md](FOOD_SURVIVAL_TEST_MATRIX.md). Plan: [FOOD_SURVIVAL_S2_PLAN.md](FOOD_SURVIVAL_S2_PLAN.md).

## Environment

| Item | Value |
|---|---|
| Branch | `feature/phase-12a-s1-survival-audit`, from `main` `18447b3` (M2R.1 merged, PR #32) |
| Node / OS / CPU | 24.24.0 / Linux 6.12 (Debian 13) / Intel i7-8650U |
| World presets audited | natural5, natural6, natural7 (R = 128, seed 73), each with and without `--model ecology` |
| Runs | 2400 ticks per mode (natural7, natural7 + ecology, natural5); Q-table `public/models/q1.json` (pinned model) |

## Executive summary

NPCs do have hunger, thirst, energy, fatigue, temperature and health. These change every tick, and failing needs can kill. But the world does not make them depend on the 3D planet's food and water:

1. **Food and water are two abstract points per region.** Each region has one `plant` patch and one `water` patch, with stock 0–3 each, placed 2 m and −3 m from the region site. Within a region these are the only things anyone can eat or drink.
   - The **water patch is not on water.** In all 6 regions it sits on dry, standable ground (depth 0). Real rivers, lakes and the sea, 4–24 m away, cannot be drunk from.
   - The **visible berry bushes** (74–153 `berry-01` GLBs within 60 m of every founder) are decorative. They have stable ids (`E:shrub:157:35`) but no quantity, no harvest and no link to the plant patch. The species table says so itself: "The region plant patch (simulation.ts) is the simulated food source."
2. **Survival pressure is weak and mode-dependent.**
   - Hunger rises 1e-4 per tick (0 → 1 in 10 000 ticks, about 42 min at 250 ms) and thirst 1.5e-4 per tick (6 667 ticks).
   - In default worlds (no ecology), the NPCs that eat regained food (31–38 meals in 2400 ticks). Two Kin-C founders lost health from **energy exhaustion**, not hunger. Both deer died at tick 1078 of exhaustion (meals 0, hunger 0.21): they walk and never rest.
   - With ecology, consumption is gated (`hunger ≥ 0.25`) and two founders (**Kin-C2, Kin-A2) starved to death at tick 1750**: they stood still or rested beside food.
   - **Nova**'s vitals never change (orbit policy, no `evolve` call), and Nova walked through **deep water for 1420 of 2400 ticks**. This breaks the locomotion rule; it is a legacy demo policy.
3. **Animals do not need food or water.** Ibex, hare and the three bird species have only `energy`. It regenerates while "grazing" in proportion to habitat suitability: no resource is read or reduced, there is no thirst, and no animal dies of hunger (energy ≥ 0.58 for walkers; birds are floored at 0.05). Deaths are by age only (20 in 2400 ticks).
4. **Depletion, regrowth, exclusivity and checkpoints work for the abstract patches.**
   - With stock 1, two grazers on the same patch give exactly one meal.
   - Regrowth is +1 every 20–60 ticks (by season), capped at 3.
   - A checkpoint restore gives an identical SHA-256 hash after 100 more ticks, with vitals, patches and genes identical.
5. **Transported food cannot be eaten.** cargo-1 `berries`, `grain`, `nuts` and `roots` are created by a host `provision` command, conserved through load and unload (M2/M2R tests), and never connected to hunger. Passengers' hunger rises aboard.

**Verdict:** the survival layer is a legacy toy model (2D tangent chart, abstract patches) attached to the 3D world. It is deterministic and checkpointed, but it is not grounded in the world's terrain water, vegetation or animal ecology. S2 should start with P0 below.

## Current architecture

```
engine.advance (src/host/engine.ts)
  └ simulate(region) (src/planet/simulation.ts), per region, owner-authoritative
      ├ stepWildlife (src/biosphere/wildlife.ts): energy only, habitat-based "graze"
      ├ patches: stock += 1 every growthTicks (seasonAt: 20/30/40/60) or 30 (water), cap 3
      └ per actor:
          orbit (Nova)        → moves 2πR/120 per tick; vitals untouched
          survey              → terrain scans; vitals untouched (no evolve)
          grazer (Deer-*)     → reflex: patch < 1 m → consume, else move/turn
                                 (with ecology: population.forage, 8 m sensing, needs ≥ 0.28)
          pinned (Kin-*, Fern-*) → Q-table policy (rl/policy.ts) + cognition brain (cognition/brain.ts)
          consume/drink: a patch < 1 m with stock > 0 → stock −1, hunger or thirst −0.6, meals +1
          safety gate (src/safety.ts): consume needs plant/flora, drink needs water/inanimate
          physiology: simulation/world.ts evolve(): hunger, thirst, energy, fatigue, temperature, health
  ├ turnover (ecology): deer births (cost 1 plant stock), deaths by age 480 or health 0
  └ wildlifeTurnover: births (ibex, hare), deaths by age only
```

## World version audit

| Rule / data | natural5 | natural6 | natural7 | Authoritative | Persistent | Deterministic | Versioned |
|---|---|---|---|---|---|---|---|
| Actor vitals (`world.ts evolve`) | same | same | same | yes | yes (checkpoint) | yes | **no rule id** (legacy constants in `simulate`) |
| Region patches (plant / water) | same | same | same | yes | yes | yes | no rule id; schema `kind up stock`, stock ≤ 3 |
| `ecology` Life (deer births, forage, trips) | opt-in | opt-in | opt-in | yes | yes | yes | `Life.version 1` |
| Wildlife energy (`wildlife-1`) | same | same | same | yes | yes | yes | `wildlife-1` |
| Flora placements (`trunks-4`) | same | same | same | collision only; food: **no** | recomputed (stateless) | yes | `trunks-4` |
| Species diets (`species-2` `food: [...]`) | metadata | metadata | metadata | **not used** by any step | n/a | n/a | `species-2` |
| Cargo food (`cargo-1`) | none | items | items | yes (mass, owner) | yes | yes | `cargo-1` |

natural5, 6 and 7 produce **identical** survival outcomes: the natural5 and natural7 2400-tick runs match tick for tick. Transport rules do not touch survival.

## NPC survival state

Source: `src/agent/protocol.ts` `Physiology`, `src/simulation/world.ts` `generate` and `evolve`, `src/planet/simulation.ts` `simulate`. Per-tick rates are the constant × dt, with dt = 1/20.

| Attribute | Type | Initial | Update | Rate per tick | Persistence | Effect |
|---|---|---|---|---|---|---|
| hunger | number 0–1 | 0.1. Brain actors 0.85 at create, ecology deer 0.7 | `evolve` every tick (pinned and grazer; also held passengers) | +1e-4 (hungerRate 0.002) | checkpoint | ≥ 1 → stress → health −0.004/tick; observed by the policy |
| thirst | 0–1 | 0.1 | same | +1.5e-4 | checkpoint | same |
| energy | 0–1 | 1 | same | move −1.25e-3; rest +2.5e-3; other −2.5e-4 | checkpoint | ≤ 0 → stress |
| fatigue | 0–1 | 0 | same | +effort | checkpoint | none (only observed) |
| temperature | °C | 37 | same | relaxes to 37 + (ambient − 22) × 0.05 | checkpoint | \|t − 37\| > 2 → stress |
| health | 0–1 | 1 | same | −0.004 while stressed | checkpoint | 0 → the actor is skipped for good (body stays; grazers are removed by ecology turnover) |
| food inventory | none | n/a | n/a | n/a | n/a | **missing** (no carried food) |
| hydration | is `1 − thirst` | n/a | n/a | n/a | n/a | n/a |
| eat / drink capability | actions `consume`, `drink` | n/a | patch < 1 m, stock > 0, safety gate | −0.6 hunger or thirst, stock −1 | n/a | n/a |

**Exceptions.**
- `orbit` (Nova) and `survey` actors never call `evolve`: their vitals stay frozen. That held for Nova over 2400 ticks without ecology; with ecology Nova is "directed" and does evolve.
- Rest restores energy. Hunger and thirst never fall except by eating or drinking. Health never recovers.

## Survival consequences (observed, 2400 ticks)

| Mode | Deaths | Cause (first stress) | Note |
|---|---|---|---|
| natural7 (default) | Deer-E, Deer-F at tick 1078 | energy (tick 828) | they walk 2356 of 2400 ticks; meals 0; hunger only 0.21 |
| natural7 (default) | none among humanoids | Kin-C1 / Kin-C2 health 0.26 / 0.34 from energy stress (tick 840–874) | humanoids ate 8–38 times |
| natural7 + ecology | **Kin-C2, Kin-A2 at tick 1750** | hunger reached 1 at tick 1501 | stopped or rested next to food; meals 0–1 |
| natural7 + ecology | 37 deer (age 480) | lifecycle | each deer eats once at birth and then rests until it dies of age |
| all modes | 20 wild animals | age only | no starvation or dehydration exists for wildlife |

## Food resources

| Resource | Entity? | Stable id | Quantity | Nutrition | Harvest | Depletes | Regrows | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| Region plant patch | **yes** | (region, index 0) | 0–3 | −0.6 hunger (fixed) | `consume` within 1 m | yes | +1 per 20–60 ticks | yes |
| Region water patch | yes (abstract) | (region, index 1) | 0–3 | −0.6 thirst | `drink` within 1 m | yes | +1 per 30 ticks | yes |
| `berry-01` bushes (trunks-4 shrub layer) | no (stateless placement) | `face:layer:i:j` | none | none | no | no | no | recomputed from seed |
| grass, shrubs, alpine plants | no | same | none | none | no | no | no | recomputed |
| cargo-1 berries, herbs, roots, nuts, grain, seed | yes (items) | `Item-n` | qty and kg | **none** | `provision` (host command, from nothing) | load/unload only | no | yes |
| Species `food` lists (humanoid: berry; deer: grass, berry; ibex: grass, shrub; hare: grass, berry) | metadata | n/a | n/a | n/a | n/a | n/a | n/a | n/a |

- Plant-only diet holds. `validateAction` refuses `consume` unless the target is `plant` / `flora`, and refuses `drink` unless it is `water` / `inanimate`. Attack and hunt are refused, and no NPC action consumes animals.
- No fruit, seed, nut, leaf, vegetable, root or tuber resource exists as an entity.

## Water access

- **Authoritative water** exists in terrain: `authority.depth` and `water` (relief-3 rivers, lakes, sea, currents). It is used for walking limits and vessels, never for drinking.
- **Drinkable water** is the region water patch only. Its depth is 0 in all 6 regions (`isTerrainWater: false`).
- **Nearest real water** from each founder was found by sampling rings and checked with `walkRoute`, a walking A* route (not straight-line distance):

| NPC | region | nearest real water | walkable shore route |
|---|---|---|---|
| Nova, Fern-E, Kin-C1 | E | 8 m | 7–7.8 m |
| Kin-C2 | E | 4 m | 4.2 m |
| Kin-A1 | W | 12 m | **no route** (search 13 s) |
| Kin-A2 | W | 12 m | 12.7 m |
| Fern-F | F | 24 m | 36.3 m |
| Kin-B1 | B | 16 m | **no route** (9.6 s) |
| Kin-B2 | B | 20 m | 44.8 m |

- Deep-water and current avoidance exists for walking (`blocked` with `wade` / `current` limits) on directed or authorised moves.
- **Undirected pinned and grazer moves in non-ecology worlds skip `authorize`**: in `simulate` the authorisation runs only when `life` exists. Orbit moves skip it in every mode. Nova's 1420 deep-water ticks come from this.

## Foraging behaviour

| Agent | Search | Approach | Select edible | Harvest / collect / store | Eat | Share | Kind |
|---|---|---|---|---|---|---|---|
| Humanoids (pinned) | Q-table on hue, bearing and distance band of patches ≤ 12 m (`patchObject`), plus the cognition brain (goal food/water) | motor actions in a local tangent chart | safety gate | **missing** | patch < 1 m | missing | fixed Q-table (pinned model, not trained in-world) + rule-based brain; no learning evidence in this world |
| Deer (grazer, default) | none (turn every 24 ticks) | move forward | patch < 1 m | missing | yes | n/a | scripted reflex |
| Deer (grazer, ecology) | `forage`: own region's patch ≤ 8 m, need ≥ 0.28 | turn to the patch | need-based | missing | yes | n/a | rule-based |
| Ibex, hare | habitat score 3 m ahead | walk | none | none | "graze" state raises energy by habitat score | n/a | rule-based, resource-free |
| Birds | none | land on perch, nest or ground when energy < 0.45 | none | none | finch "graze" on the ground raises energy | n/a | rule-based, resource-free |

**Observation hygiene.**
- The NPC sees bearing, distance band, angular size and hue of patches within 12 m (vision: 9 m, field of view 0.65π; hearing: water patches emit sound). Physiology comes from internal sensing.
- It gets no coordinates, stocks of unseen patches, maps or routes. Border patches of neighbouring regions are visible, but only the own region's patch can be consumed.
- Nutrition values are not observed; the hue is fixed per kind.

## Animal survival

| Species | Diet (metadata) | Hunger | Thirst | Energy use | Food search | Drinking | Starvation / dehydration |
|---|---|---|---|---|---|---|---|
| Deer (actor) | grass, berry | yes (actor vitals) | yes | yes | reflex / forage | water patch | yes (health); observed: exhaustion |
| Ibex | grass, shrub | **no** | **no** | walk −0.004/tick; graze +(0.001 + 0.004 × habitat) | habitat gradient | none | none (energy ≥ 0.6 observed) |
| Hare | grass, berry | no | no | same | same | none | none (energy ≥ 0.58) |
| Finch / chough / gull | none defined | no | no | flight costs 0.0005–0.01 per tick; ground or perch +0.008 (graze +0.012) | landing choice | none | none (floored at 0.05) |

**Birds** land on a perch, nest or the ground and take off again. Feeding is only an energy gain on the ground or perch; nothing is eaten. Their flight physics, perching and nesting work and are compatible with a future feeding state.

## Visual and resource integration

| Check | Result |
|---|---|
| 1. A visible plant has an authoritative resource id | no: berry-01 has a placement id but no resource |
| 2. It can be observed | not by NPC sensors (they see patches only) |
| 3. It can be approached | as terrain only; nothing targets it |
| 4. It can be harvested | no |
| 5. Harvesting changes quantity | no |
| 6. The visual updates after harvest | no (stock is shown only as text in the host panel and the 2D biosphere demo) |
| 7. Regrowth updates the visual | no |

The patches themselves are **not drawn** in the 3D renderer.

## Three-continent food distribution

| Continent (faces) | Founders | Food reachable | Water reachable | Remarks |
|---|---|---|---|---|
| A (W) | Kin-A1, A2 | plant patch at 3.1–3.6 m, walkable | water patch at 1.4–2.6 m (on dry land); real water 12 m, **no walking route for Kin-A1** | 98 berry bushes within 60 m (decorative) |
| B (B) | Kin-B1, B2 | 2.6–3.5 m, walkable | patch 1.8–3.4 m; real water 16–20 m, **no route for Kin-B1** | 123–127 bushes |
| C (E, shared with Nova, Fern-E, Deer-E) | Kin-C1, C2 | 2.6–3.5 m | patch; real water 4–8 m, walkable | **4 humanoids and 1 deer share 3 food units** |
| F (Fern-F, Deer-F) | n/a | **plant patch 2 m away but not walkable** (`walkRoute`: "goal not reachable", the last step is blocked) | real water 24 m (route 36 m) | n/a |
| N, S | none | n/a | n/a | patches unused |

Plains, hills, forests, slopes, plateaus and highland valleys differ only in decorative flora and in wildlife habitat scores. **There is one food point and one drink point per region, whatever the landform.** Spawn suitability (`spawnRegions`) does not account for patches. Long-term survival in the default mode depends on the Q-table reaching a patch within 1 m.

## Depletion and regeneration

- **Within one tick**, actors are stepped in order. The first consumer takes the last unit: with stock 1, 2 grazers → 1 meal, stock 0, the second gets nothing.
- **Across regions:** border patches can be seen but not eaten. There is no double consumption, by construction.
- **Regrowth:** +1 every `growthTicks` (spring 20, summer 30, autumn 40, winter 60) for plants, and every 30 ticks for water, capped at 3. It depends on time and season only, not on habitat, rainfall or water. It is deterministic. Observed: +1 at ticks 30 and 90 after being emptied.
- **Wildlife grazing** reduces nothing: grass biomass does not exist.

## Food and vehicles

| Check | Status |
|---|---|
| Harvested food enters inventory | missing (no harvest) |
| Food loaded onto vehicles | yes, as cargo-1 items from a host `provision` |
| Cargo mass conserved | yes (`tests/m2.test.ts`, `tests/m2r.test.ts` conservation) |
| Food unloaded | yes |
| Edible after transport | **no** (no item is edible) |
| NPC access to transported food | no |
| Ownership kept | yes (`owner` on store and items) |

Passengers aboard evolve with `rest`: hunger and thirst keep rising, and there is no eating aboard.

## Distributed consistency

- **Ownership.** Patches belong to their region and are simulated only by the region owner; `RegionAuthorityManager.fence` checks owner, epoch, tick and wildlife moves. It does **not** bound patch stock or vitals changes.
- **Replay on change.** `WorkerResultVerificationManager` (`planet/verification.ts`) treats any stock change, meal, consume or drink as critical and replays the region before accepting it.
- **Host tests.** `npm run test:ecology-host` passes on an ecology world: coordinator/replica, planned and live handoff, crash recovery, quorum loss, interrupted handoff rollback, TCP partition with stale-writer refusal. Vitals and patches travel inside sealed checkpoints.
- **Concurrent harvesting** cannot happen across regions; within a region it is serialised (above).
- **Not tested here:** survival-specific divergence between coordinator and replica under a real network. The existing host tests compare whole sealed worlds.

## Checkpoint compatibility

- **Persisted:** vitals (all six fields), meals, patches (stock), Life (genes, trips, births, deaths), wildlife energy, state and age, and cargo items with owner.
- **Not persisted:** anything for berry bushes (stateless), food inventory (does not exist), animal hunger and thirst (do not exist), regrowth timers (derived from tick and season, no timer state).
- **Determinism:** natural7 + ecology, 100 ticks, checkpoint through JSON, 100 more ticks. The hash `c0b689a7…` is identical to the uninterrupted run, and the survival state is identical.
- **Migrations:** `check-world-migration.mjs natural5/6/7` all PASS. NPC ids, memory, brain and vitals are unchanged.

## Performance findings (this machine)

| Measure | Value |
|---|---|
| Engine tick, natural7 R128 (all regions, seal included) | p50 8.7 ms, p95 15.1 ms (default); 9.2 / 10.8 ms (ecology) |
| `simulate` per region | p50 0.46 ms, p95 0.94 ms |
| `stepWildlife` per region | p50 0.017 ms |
| Checkpoint | 30.4 KB at tick 200 (ecology), of which about 6.5 KB is survival state |
| Probe process RSS | about 430–480 MB (Vite loader included) |
| Flora query (shrub, grass and alpine layers, ±80 m box, 9 NPCs) | **6.3 s**: a global-style scan, too slow for per-tick foraging |
| Shore `walkRoute` for an unreachable goal | **9.6–13 s** (60 000-node A*): too slow for per-tick water search |

## Missing functionality (summary)

1. Water you can drink from rivers, lakes or shores, and water patches that are actually on water.
2. Food resources tied to visible plants: berry bushes with quantity, harvest, depletion and regrowth.
3. Harvest, carry, store and eat-from-inventory, and eating transported cargo food.
4. Animal hunger and thirst, grazing that depletes biomass, drinking, starvation.
5. Bird feeding and drinking.
6. Survival for Nova (orbit) and survey actors, and movement authorisation for all policies in non-ecology worlds.
7. A rest behaviour that prevents exhaustion deaths (deer), and food-seeking that avoids starvation beside food (ecology founders).
8. Versioned survival rules (rates, nutrition) instead of constants in `simulate`.
9. Habitat- and water-dependent regrowth.
10. Visual state of food resources (depleted or regrown).
11. Fence bounds for stock and vitals changes.
12. Bounded, local food and water queries.

## Recommended S2 architecture

See [FOOD_SURVIVAL_S2_PLAN.md](FOOD_SURVIVAL_S2_PLAN.md).
