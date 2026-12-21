# Finite emergency survival reserves (reserve-1, Phase 12A-S2R.1)

`reserve-1` is a rule of **natural11** (= natural10 + reserve-1). Each NPC
and animal receives **one** finite reserve when it comes into existence. A
reserve buys time in a crisis; it is not food or water supply. NPCs still
have to find, harvest, eat and drink natural resources with their own
senses and memory (forage-2). natural5–natural10 have no reserves and are
unchanged.

## Profiles (`src/survival/rules.ts`, `reserve1`)

Amounts are need fractions (hunger, thirst and energy run on 0–1 scales).

| kind | food | water | energy | what it is |
|---|---|---|---|---|
| humanoid (Kin, Fern, Nova) | 0.20 | 0.25 | 0.20 | a carried nut ration (0.667 kg) and a water skin (0.25 kg), plus body energy |
| deer (actor and ecology deer) | 0.15 | 0.15 | 0.15 | physiological (fat, water held in the body) |
| ibex | 0.15 | 0.15 | 0.15 | physiological |
| hare | 0.10 | 0.10 | 0.10 | physiological |
| finch | 0.08 | 0.08 | 0.08 | physiological |
| chough | 0.10 | 0.10 | 0.10 | physiological |
| gull | 0.10 | 0.10 | 0.10 | physiological |

At survival-1 rates (hunger 0 → 1 in 1800 ticks, thirst in 1200), a full
humanoid reserve delays death by thirst by about 300 ticks and by hunger
by about 360 ticks. It is not a supply that lasts an episode.

- **Plant-only:** the humanoid food reserve is nuts, a plant item; no
  animal-derived food is introduced.
- **Mass:** the ration and the water skin weigh
  `food / 0.3 + water` kg and count against the 3 kg carry limit
  (`refuseCarry(…, reserveKg)`, the vessel ration check, and the authority:
  carried kg + reserve kg ≤ 3). When a reserve is granted to an NPC that
  already carries goods (migration), `fitReserve` trims it to the free
  capacity: water first, then food.

## Use

At the start of each survival tick (`stepActor`, and animal `needs` in
`wildlife.ts`), if the entity is alive:

- hunger ≥ **0.85** → food reserve used until hunger = 0.80;
- thirst ≥ **0.85** → water reserve used until thirst = 0.80;
- energy ≤ **0.15** → energy reserve used until energy = 0.20.

Only the minimum is used (`margin` 0.05 past the threshold) and never more
than what remains. Every use:

1. reduces the remaining amount (6-decimal rounding, never below 0);
2. updates the vitals in the same tick;
3. records a `reserve` event (`entity`, need, amount) in the survival log
   (actors) or a `reserve` note (animals, `tally "animalReserve"`);
4. passes the authority: `validateWorld` checks schema and bounds (0 ≤
   amount ≤ profile, exact keys, presence matches the world's rules), and
   the region fence `fenceSurvival` refuses any reserve that grew from one
   committed state to the next (`notRefilled`).

Policies do not see the reserve: it is a body mechanism, not an
observation, and it does not choose actions.

**Known effect:** NPCs with a mind start at hunger 0.85 (existing engine
setting, unchanged). Their first food use happens at tick 1 (0.05). This is
reported, not altered.

## Never granted twice

A reserve is granted only:

- at world creation (`engine.create` → `addReserves`);
- at an animal's birth (wildlife and ecology deer), when the parent has a
  reserve-1 reserve;
- by the explicit migration that introduces reserve-1 (natural9/10 →
  natural11, `world:migrate --model natural11`).

`addReserves` only fills entities without one (`??=`). Checkpoint restore,
host migration, standby promotion and region transfer copy the remaining
amounts as they are; the fence refuses an increase. Migrating natural11 to
natural11 is refused (same rules). Leaving reserve-1 (natural11 →
natural10) is refused while any reserve is below its profile, because its
remaining amount would otherwise be lost or later re-granted.

## Code

| file | role |
|---|---|
| `src/survival/rules.ts` | `reserve1` table, `reserveRules` |
| `src/survival/reserve.ts` | `grantReserve`, `fitReserve`, `useReserve`, `validReserve`, `notRefilled`, `reserveKg`, `profileKind` |
| `src/survival/step.ts` | actor use and event |
| `src/biosphere/wildlife.ts`, `src/biosphere/population.ts` | animal use, births |
| `src/survival/inventory.ts`, `src/transport/vessels.ts` | carry limit includes the reserve |
| `src/planet/state.ts` | `addReserves`, validation |
| `src/survival/record.ts` | fence: no refill |
| `src/planet/world-migration.ts` | grant once, refuse dropping a used reserve |
| `src/host/engine.ts` | grant at creation |

Tests: `tests/s2r1-survival.test.ts`; migration block 18 of
`scripts/check-world-migration.mjs`.
