# Safe habitat initialisation (habitat-1, Phase 12A-S2R.1)

`habitat-1` is a world-creation rule of **natural10** and **natural11**. It
chooses where founders, the NPCs of the shared regions and the animals
first appear. It is **host-side initialisation only**:

- it runs once, when a world is created (or when a birth places an animal);
- it never moves a living NPC or animal: a lost NPC is not teleported, and
  migrating an existing world to natural10/11 moves nobody;
- nothing it computes reaches an NPC: no site, path, coordinate or
  distance crosses into the Observation DTOs; NPCs still perceive, search,
  remember and learn from their own senses (forage-2, Phase 12A-S2R).

natural5–natural9 are unchanged: they keep `founders-1` and their digests
(natural8 and natural9 at tick 100 are pinned in `tests/s2r1-survival.test.ts`
against the S2R commit `db1b033`).

## What a safe habitat is

A founder site (`src/biosphere/founders.ts`, `check`) must pass, in order:

1. **founders-1** (unchanged): right continent and face, no hazard, a
   habitable biome (plains, hills, highland valleys, accessible plateaus),
   standable ground, slope, clearance, three founder spots and a connected
   walkable area (`reachableShare`).
2. **Cheap prefilter:** at least one edible plant within 18 m and one fresh
   drinking bank within 24 m in a straight line (`foodNear`, `drinkNear`).
3. **Food path:** an A* walking path (0.5 m grid, the same `reach` used by
   the survival reports) to within harvest reach of an edible plant, at most
   **20 m** long (`habitat1.foodPath`). The 6 nearest plants are tried.
4. **Water path:** an A* walking path to a fresh drinking bank at most
   **25 m** long (`habitat1.waterPath`). The sea is never a drinking source.

The A* search is bounded (`maxMetres`, node budget 6000): nodes whose
`g + h` exceed the limit are pruned, so a path is never longer than the
limit and the search ends early. The brief's lower bounds ("food 10–20 m,
water 10–25 m") are read as the configurable *radius* of the habitat: food
and water may be closer, which only makes a site safer. Both limits are
fields of the frozen `habitat1` table.

### Shared regions

The NPCs of the two shared faces (E and F: Nova, Fern, Deer) are placed by
`sharedSite(seed, radius, model, face)`: the same checks with no founder
quota, searched over every continent on that face. natural9 keeps its fixed
shared frames (`sharedSite` returns `undefined` there).

### Animals

`spawnWildlife(w, report)` (`src/biosphere/wildlife.ts`) under habitat-1:

- walking animals (ibex, hare) need an A* path of at most **40 m** to fresh
  water from their spawn point;
- birds (finch, chough, gull) need fresh water within **30 m** in a straight
  line (they fly); gulls may also use salt water.

Rejected spots are counted and shortfalls recorded in the
`WildHabitatReport`; a species is never forced onto an unsafe spot.

## Structured failure

When a continent (or shared face) has no safe habitat, creation fails with
a `HabitatError` (`src/biosphere/habitat.ts`) whose `report` is:

```json
{ "rule": "habitat-1", "seed": 2026, "radius": 128,
  "missing": ["CONTINENT_C"],
  "reasons": { "CONTINENT_C": { "slope": 129, "clearance": 62, "standable": 52, "…": 0 } },
  "message": "habitat-1: no safe founder habitat on CONTINENT_C" }
```

Reasons: `face`, `continent`, `hazard`, `biome`, `standable`, `slope`,
`clearance`, `founder-spots`, `connected-area`, `no-food-or-water-nearby`,
`food-path`, `water-path`, `radius`. The host and the CLIs print the
message; nothing is spawned in an unsafe place.

## Measured results (R128)

| seed | A | B | C | shared E / F |
|---|---|---|---|---|
| 73 | W, food 1.21 m, water 10.36 m | B plateau, 6.41 / 20.89 m | E, 2.71 / 3.41 m | E and F, paths ≤ limits |
| 11 | N, food 4.83 m, water 8.78 m | B plateau, 3.62 / 11.71 m | W, 4.54 / 20.17 m | E 4.21 / 20.86 m; F 1.00 / 5.95 m |
| 5 | N, 0.50 / 8.12 m | S plateau, 1.21 / 15.07 m | B, 2.62 / 14.95 m | E 2.91 / 8.45 m; F 3.00 / 16.89 m |
| 2026 | refused: CONTINENT_C (slope 129, clearance 62, standable 52) | | | |

- **R32:** refused with reason `radius` on every continent (founders-1
  needs R ≥ 128).
- **R512:** seed 11 succeeds (A/N, B/W, C/F, shared E; water paths 23–25 m).
  Seed 73 is refused on CONTINENT_C after 17 s: most candidates have no
  food or water within the prefilter radius at that scale (the habitat
  rule is not tuned for R512 and is not claimed to be).
- **Creation cost** (quiet machine, `docs/performance/s2r1/tick-cost-quiet.json`):
  12.9–19.2 s for a cold natural10 creation against 0.6–1.4 s for natural9
  (A* per candidate); 4.2–5.3 s for natural11 when the same process has
  already warmed the query caches. Under load it reached 60 s (seed 5,
  while screenshots were rendering). It runs once per world, before the
  first tick; the host check's create step stays within its limits, but it
  is the main cost of habitat-1 (see the report's limitations).

## Code

| file | role |
|---|---|
| `src/survival/rules.ts` | `habitat1` table, `habitatRules` |
| `src/biosphere/habitat.ts` | `foodPath`, `waterPath`, `birdWater`, `HabitatError` |
| `src/biosphere/founders.ts` | founder and shared-site search, rejection counts |
| `src/survival/water.ts` | `reach(…, maxMetres)` bound (default unchanged) |
| `src/biosphere/wildlife.ts` | animal spawn under habitat-1 |
| `src/planet/simulation.ts` | `siteFrame` uses `sharedSite` |
| `src/biosphere/authority.ts` | `natural10Model`, validation |
