# Food and survival architecture (Phase 12A-S2 natural8, Phase 12A-S2R natural9, Phase 12A-S2R.1 natural10/11)

natural8 is natural7 plus three new rule ids:

| Key | Id | What it decides |
|---|---|---|
| `survival` | `survival-1` | NPC need rates, nutrition, drinking, harvest reach, carry limit, energy calibration, authority bounds |
| `forage` | `forage-1` | The foraging layer over each NPC's base policy (goals from local observations, learned plant cues, obstacle following) |
| `diet` | `fauna-diet-1` | Animal hunger, thirst, food pools, grazing, bird feeding, starvation and dehydration |

**natural9** (Phase 12A-S2R) is natural8 with `forage` = `forage-2`: private spatial memory, obstacle-loop detection and recovery, and experience-based water navigation ([observations](SURVIVAL_OBSERVATIONS.md#forage-2-private-spatial-memory-and-loop-recovery-natural9-phase-12a-s2r), [report](PHASE_12A_S2R_REPORT.md)). `survival-1` and `fauna-diet-1` are the same ids and tables. natural8 keeps forage-1; its trajectory after the S2R changes is pinned by digest (`tests/s2r-survival.test.ts`).

**natural10** (Phase 12A-S2R.1) is natural9 with `habitat` = `habitat-1`: founders, shared-region NPCs and animals start at host-validated safe habitats ([design](SAFE_HABITAT_INITIALISATION.md)). **natural11** adds `reserve` = `reserve-1`: finite emergency reserves, used only in a critical state and never refilled ([design](EMERGENCY_SURVIVAL_RESERVES.md)). Survival rules, forage-2 and diets are the same ids.

natural5, natural6 and natural7 keep their exact behaviour. With the same script, their state digests after 100–150 ticks equal those on `main` before S2: `docs/performance/s2/legacy-digests.json`, checked by `tests/s2-survival.test.ts`. The legacy constants (`hungerRate` 0.002, `thirstRate` 0.003, patch relief 0.6) are kept in `legacySurvival` for reference only.

## Modules (`src/survival/`)

| File | Role |
|---|---|
| `rules.ts` | Frozen rule tables: `survival1`, `faunaDiet1`, `edibleItems`, `legacySurvival` |
| `resources.ts` | Food sources from edible flora placements; depletion and regrowth deltas; per-cell grazing biomass pools |
| `water.ts` | Drink points from terrain water (`shoreline`, `drinkNear`, `drinkHere`, `canDrink`); heard fresh water from hydrology (`heardWater`); bounded local A* `reach` for validation and reports |
| `inventory.ts` | `Actor.carry` (cargo-1 entries, plant food only, ≤ 3 kg, ≤ 4 entries) |
| `forage.ts` | Observation version 2, foraging memory, `forage()` (forage-1) and `forage2()` (forage-2) proposal layers |
| `navigate.ts` | forage-2: `CognitiveMap` (per-actor spatial memory), `NavView` (bearings and bands only), `navigate()` (wall following, loop recovery, barrier memory) |
| `step.ts` | One NPC tick: perceive, propose, validate, apply, move, learn; forage-2 memory updates (`notePlace`, walked tiles, trail) and `navView` |
| `record.ts` | Planet survival record, settlement of a tick's ledgers, validators, authority fence |
| `reward.ts` | `survival-reward-1` and the reproducible episode descriptor (no training) |

## Tick order (`src/host/engine.ts` `advance`)

1. Each owned region is simulated (`simulate` in `src/planet/simulation.ts`):
   - Food sources regrow by one unit after their habitat-aware time. Biomass pools regrow every 10 ticks.
   - Wildlife steps under `fauna-diet-1`, writing biomass and food deltas to the region ledger.
   - Every actor steps through `survivalActor`. That covers the pinned Q-table NPCs, grazers (deer), orbit, survey and directed actors. S1 found Nova's vitals frozen: on natural8 every policy evolves hunger, thirst and energy.
2. Fences: the existing life/fauna fence, then `fenceSurvival` per region (bounds below).
3. `settle` gives harvested units their `Item-n` ids, updates the cargo-1 totals (made +, eaten −), counters and the 16-entry event log.
4. Turnover, wildlife turnover (an animal is removed when its energy is spent while starving or dehydrated), transport, migration, sealing (`validateWorld`, 64 000-byte limit).

## One NPC tick (`stepActor`)

1. **Perceive** (`perceiveFood`). Senses produce local objects only:
   - **Sight (9 m):** food sources within sight become plant objects. Their hue depends on kind and on whether units remain. The nearest fresh drink points within sight (up to 4) become water objects.
   - **Hearing (60 m):** only when no water is in sight. The nearest 2 river or lake cells of the hydrology (`heardWater`, cell centres beyond sight) become water sounds. A heard point gives a direction to walk, never a drinking place; drinking always needs a real bank.
   - **Reach (1.2 m):** fresh water within arm's reach of where the body stands (`drinkHere`).

   The existing `SensoryManager` turns these objects into bearings, distance bands, angular sizes and quantised hearing, exactly as for every other object.
2. **Base policy.** The actor's own policy chooses an action (pinned: Q-table + cognition brain; others: their reflexes).
3. **forage-1.** `forage()` sees only observation v2 (see [SURVIVAL_OBSERVATIONS.md](SURVIVAL_OBSERVATIONS.md)) and its own memory. It may replace the choice with `eat`, `harvest`, `drink`, `rest`, a steering turn, or an obstacle-following step. Deer use instinct (they know grass without learning), rest when exhausted, and graze the pool underfoot.
4. **Validate and apply** (`resolve`). The authority decides:
   - **Eat:** plant-only safety gate, food carried.
   - **Harvest:** safety gate, a perceived plant within 1 m, units > 0, the actor's own region, carry limit. Exclusive depletion via `take`.
   - **Drink:** safety gate, fresh water within 1.2 m that is wet, deeper than 0.05 m, with current ≤ the walker limit, and the body not in deep water. The sea is refused.

   A refusal is logged (`refused:<kind>`). The policy only sees that nothing happened.
5. **Move.** The local chart step is a proposal. `validateMove` checks |step| ≤ 0.1 m against `authority.blocked` with the body radius and walker limits (deer: slope 38°), then the Life `authorize` when ecology is on. A refused step becomes a `blocked` touch.
6. **Learn.** The brain learns as before; the foraging memory records cue outcomes and where it last drank or harvested.

Held actors (passengers) eat from their carry when hungry (`stepHeld`). They cannot drink aboard.

## Authority and distributed fencing

The fence compares each region before and after its owner's tick (`src/survival/record.ts` `fenceSurvival`) and rejects:

- A food source gaining more units than its regrowth allows, or losing more than the entities present could take.
- Delta ticks from the future.
- Biomass outside [0, capacity].
- A carry changing by more than one unit, or not plant food.
- Hunger or thirst rising faster than `survival-1`, or falling by more than one meal or drink.
- Movement over 2 m.
- Wildlife hunger and thirst outside their species rates.

Stale writers are refused before this by the existing epoch fence (`RegionAuthorityManager.fence`). A region's survival state is only written by its owner's simulation, so food, inventory, needs, drinking, harvest and regrowth all go through the same epoch and fence path as positions.

## Transported food

`cargo-1` items `berries`, `nuts`, `roots`, `grain`, `herbs` and `seed` are edible. Two new transport commands cover the path harvest → carry → store → load → voyage → unload → store → ration → eat:

- **`stow`:** carried food goes into the actor's store within 2 m, or into a new store on dry ground.
- **`ration`:** food goes from an owned store or vessel within reach into the carry, subject to the carry limit and ownership.

Conservation (`src/transport/check.ts`) counts stores, holds and carries. Units leave the totals only when eaten. The end-to-end scenario is `foodVoyageScenario` in `src/transport/scenarios.ts`.

## Checkpoints and migration

- **natural7 → natural8** (`src/planet/world-migration.ts`) adds:
  - empty food and biomass deltas, empty carries and foraging memories;
  - hunger and thirst 0.2 for animals;
  - the survival record.

  NPC identity, vitals, minds, memory, wildlife and fleet are unchanged. The report lists the actors and animals touched.
- **natural8 → natural7** is refused when any food was harvested or grazed, any food is carried, or any foraging memory was learned. Otherwise it strips the survival fields exactly.
- **natural8 → natural9** adds an empty `CognitiveMap` to every actor's foraging memory and sets the record's forage id; nothing else changes (vitals, minds, carries, cues, food, biomass and wildlife are kept).
- **natural9 → natural8** is refused when any actor remembers a place, a walked tile or a trail ("Cannot drop forage-2: spatial memory of …"). Otherwise the maps are removed exactly.
- **natural9 → natural10** changes only the rule id: habitat-1 applies at creation, so nobody is moved. **→ natural11** grants each actor and animal one reserve (a humanoid's trimmed to its free carry capacity). **natural11 → natural10** is refused once any reserve is below its profile; same-rule migrations are refused (`check-world-migration.mjs natural11`, block 18).
- `npm run world:migrate` keeps its backup, report, refusal-to-overwrite and verified-restore behaviour. `node scripts/check-world-migration.mjs natural8` and `… natural9` exercise it through the CLI.

## Query caches and cold start (S2R)

All water and food queries are deterministic and their caches never change results:
- `drinkHere` skips cells with no fresh water within two cells before sampling depth;
- `drinkNear` skips cells whose farthest point plus 1 m lies beyond the radius;
- `cellsAround` and the heard-water candidates are cached per cell.

Exactness: 4000 random queries compared with the S2 implementation give 0 differences, and the natural8 digests are unchanged.

`engine.warm(snapshot)` restores and validates a checkpoint, then runs the next tick's read-only sense queries (actors' `perceiveFood`; thirsty animals' drinking queries), filling the caches without stepping. It touches no state, planner request or outcome: a warmed and a cold process seal the same digest (measured). The Dedicated Host calls it before its first tick, and a standby member calls it instead of a bare restore when it installs a commit, so a newly elected leader steps warm.

## Rendering (presentation only)

`publicView` lists depleted sources as `[placement id, units]`. The renderer (`src/planet/render.ts` `drawFood`, `src/biosphere/mesh.ts` `setBare`) draws the `Fruit` primitive of bare `berry-01` instances with a zero matrix. It matches instances by their placement direction and re-applies the state when a patch is rebuilt at another LOD. Quantities, collisions and LOD selection are untouched. Nut trees have no separate nut primitive, so their depletion is not shown.
