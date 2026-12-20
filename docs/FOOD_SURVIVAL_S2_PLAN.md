# Phase 12A-S2 Implementation Plan: Grounded Food, Water and Survival

This is a plan from the [S1 audit](FOOD_SURVIVAL_AUDIT.md); it is not implemented. Every change goes behind **new rule ids**. natural5, natural6 and natural7, and their byte fixtures, keep their behaviour exactly. Proposed successor world: **natural8** = natural7 + `survival-1` + `forage-1` + `fauna-diet-1`. Existing worlds change only through an explicit, reported migration.

Invariants that stay in force:
- plant-only humanoid diet;
- non-lethal humanoids;
- the policy proposes and the host validates;
- observations carry no global state;
- deterministic seeded generation;
- region authority and epochs;
- NPC identity and memory are never changed by a migration.

## P0: Authoritative hunger, thirst, food and water consistency

1. **`survival-1` rule** (new `src/survival/rules.ts`). The rates, nutrition, damage and rest recovery, now constants inside `simulate`, move into a frozen, versioned table. natural5–7 keep the legacy constants through a `legacy` entry.
   - Calibrate for real pressure: hunger 0 → 1 in about 1800 ticks, thirst in about 1200 at 250 ms ticks. Tune with the S1 probe.
   - **Every** actor evolves vitals, including orbit and survey actors (Nova), or those policies are retired in natural8.
2. **Food resources** (new `src/survival/resources.ts`, persisted in `Region.food`):
   - `FoodSource {id, kind: 'berry-bush' | 'fruit-tree' | 'nut-tree' | 'root-patch' | 'grass-patch', up, continent, habitat, units, max, nutrition, regrowTicks, lastHarvestTick}`;
   - id = the flora placement id (`face:layer:i:j`), so the berry-01 GLB **is** the resource;
   - only flora with a food role in the species table become resources: berry-01 → berries, oak → acorns (seasonal), grass → grazing biomass;
   - decorative assets stay decorative;
   - generated lazily per region from the deterministic placements, so a checkpoint stores only the **deltas** (harvested units and regrowth timers), not every bush.
3. **Water access** (new `src/survival/water.ts`): drinking points derived from relief-3 water.
   - A standable shore cell next to depth > 0 with current below the walker's limit; a drink requires the body to be within reach of the surface.
   - No stock for rivers and lakes (unlimited); seasonal drying is optional.
   - The legacy water patch stays for older rules only.
4. **Actions and validation.**
   - `harvest(target)`, `eat(item)`, `drink(point)` are validated by the safety gate with privileged facts: plant or flora, water or inanimate, within reach, units > 0, owner of the region. Results are never returned to the policy.
   - All moves of all policies go through `authorize` (this fixes non-ecology moves, which currently skip it).
5. **Inventory** (`Actor.carry: {type, qty}[]`, at most 3 kg, cargo-1 item types): harvested food enters it; `eat` consumes from it. Cargo food items (berries, nuts, roots, grain) become edible under `survival-1`, with nutrition per item type and kg conserved.
6. **Fence and verification.**
   - `RegionAuthorityManager.fence` bounds the per-tick changes of food units (−1 per eater, +1 per regrowth), vitals (rates) and inventory.
   - The verifier replays on any food or water event, as it already does for patch stock.
7. **Checkpoint migration** `natural7 → natural8`: add empty `food` deltas and `carry: []`, keep vitals, ids and memory, and report the result. Reverse migration is refused while any harvest delta exists.

## P1: NPC and animal foraging

1. **NPC foraging** (no new learning algorithm in S2):
   - observations add **local** food cues: bearing, distance band, ripeness hue and an "edible?" estimate learned through memory, never a global flag. Water gets sound and sight of the surface within perception;
   - the cognition brain's food and water goals target observed sources; episodic memory stores sources the NPC has *seen*, not the host's list;
   - fix the two failure modes S1 observed: deer exhaustion (rest when energy is low) and starvation beside food (ecology gate plus a brain that stops).
2. **Animal diet** (`fauna-diet-1`):
   - ibex and hare (and deer, as actors) gain `hunger` and `thirst`. Grazing reduces `grass-patch` biomass in the cell (a per-cell biomass delta map, bounded) and browsing reduces shrub units;
   - drinking at water points; starvation and dehydration reduce health (non-lethal rules apply to humanoids, not to animal life cycles).
   - Birds: finch → seeds (from grass and shrub units); gull → shore drinking; chough → berries. Feeding only while landed, compatible with the current perch, nest and ground states.
3. **Bounded queries:**
   - a per-region spatial hash of food sources (cell → ids), built once per region and rule, with a query cost of O(sources within radius). S1 measured 6.3 s for a flora box scan;
   - water points are cached per cell, so the 10 s unreachable-shore A* runs **never** per tick. Reachability uses a bounded local search (≤ 2 000 nodes) and caches failures.

## P2: Visual food-resource integration

- The prop builder gets the food delta map. A harvested bush shows its depleted variant (berry clusters hidden through per-instance attributes) and regrowth restores it. Render reads the public view only.
- The host view and the LAN observer show units per visible source on hover (observer tooling, not NPC observation).
- Evidence per continent:
  - harvest before and after;
  - deer grazing patch depletion;
  - a bird feeding on the ground;
  - an NPC drinking at a riverbank.

## P3: RL-ready survival observations and rewards

- Observation `version: 2`: local food and water features as in P1; `carry` summary; no coordinates or stocks.
- Reward: keep `RewardCalculator`, add components for successful harvest (small), waste (eating when sated), and the existing hunger, thirst and health terms. **A reward never replaces validation.**
- An episode harness (`src/rl/episode.ts`) for natural8 local scenarios with fixed seeds: start hungry near a bush; start thirsty 15 m from a river; competition for 1 unit.
- No training runs in S2; the training plan belongs to 12A.3.

## Files to modify or add

| File | Change |
|---|---|
| `src/biosphere/authority.ts` | `survivalRules`, `natural8Model`, `validModel` |
| `src/survival/rules.ts`, `resources.ts`, `water.ts`, `inventory.ts` (new) | P0 |
| `src/planet/simulation.ts` | rule-dispatched vitals; actions `harvest`, `eat`, `drink`; authorise all moves (natural8 only) |
| `src/simulation/world.ts` | `evolve` takes the rule table (legacy defaults unchanged) |
| `src/safety.ts` | targets for harvest and eat; inventory plant-only check |
| `src/planet/state.ts` | validation of `food`, `carry`, animal vitals; fence bounds |
| `src/planet/verification.ts` | critical events for food and water |
| `src/planet/world-migration.ts` | natural7 ⇄ natural8 |
| `src/biosphere/wildlife.ts` | `fauna-diet-1` hunger, thirst, grazing and feeding (natural8 only) |
| `src/biosphere/flora.ts`, `prop-build.ts`, `mesh.ts` | food role per placement; depleted visual variant |
| `src/simulation/sensors.ts`, `src/agent/protocol.ts` | observation v2 (local cues) |
| `src/transport/vessels.ts` | none for rules; `eat` from a store or cargo is a survival action that touches items through existing conservation |
| `scripts/audit/s1-survival.mjs` | reused as the S2 regression probe |

## Tests

1. Unit tests:
   - rates per rule;
   - natural5–7 byte-identical (fixtures untouched);
   - harvest decrements once (two eaters, one unit);
   - regrowth by habitat;
   - water point requires shore and depth;
   - inventory mass;
   - safety gate refuses animal food and refuses drinking from non-water.
2. Host tests: coordinator/replica food deltas; handoff mid-harvest; crash recovery; stale-writer refusal with food events.
3. Checkpoint tests: uninterrupted = restored hash with food deltas; natural7 → natural8 migration report; reverse refused with deltas.
4. Scenario probe (S1 matrix rows 1–15 re-run under natural8, with expected outcomes).
5. Browser evidence: per-continent harvest and drink views; LOD changes nothing in food state.

## Performance risks

| Risk | Mitigation |
|---|---|
| Food source enumeration (S1: 6.3 s scan) | lazy per-region index, deltas only in the checkpoint |
| Water reachability A* (S1: up to 13 s) | precomputed shore points per cell; bounded local search; cached failures |
| Checkpoint growth | delta map bounded per region (only harvested sources; expire when fully regrown) |
| Tick cost with many grazers | per-cell biomass grid instead of per-blade sources |

## Implementation order

1. `survival-1` rule table plus natural8 preset plus validation (no behaviour yet); legacy parity tests.
2. Water points plus `drink` at real water; authorisation of all moves.
3. Food sources from flora plus harvest, inventory and eat; fence and verifier.
4. Checkpoint and migration natural7 ⇄ natural8.
5. Animal diet and grazing biomass; bird feeding.
6. Observation v2 and rewards (no training).
7. Visuals and per-continent evidence.
8. Performance pass and S2 report.

Gate: S2 passes only with the S1 matrix rerun under natural8 showing IMPLEMENTED for rows 2–10 and 13–14, with no change to natural5–7 outcomes.
