# Food resource model (survival-1, fauna-diet-1)

Source: `src/survival/resources.ts`, `src/survival/rules.ts`, `src/survival/water.ts`.

## Food sources are the visible plants

A food source is an edible flora placement. Its id is the flora placement id (`face:layer:i:j`), and its position is the placement's own base direction, so the plant an NPC sees, the GLB drawn and the source harvested are the same object. Food sources keep no second map or list: they are derived on demand from `flora.nearby` and cached by id.

| Asset | Kind | Item | Units (max) | Base regrowth | Nutrition (hunger relief per unit) |
|---|---|---|---|---|---|
| `berry-01` | berry bush | berries | 3–4 (seeded by id) | 150 ticks per unit | 0.22 |
| `oak-01`, `oak-02` | nut tree | nuts | 4–6 | 320 ticks per unit | 0.30 |
| every other asset | decorative | — | — | — | — |

Defined but **not generated** because the catalog has no asset for them: fruit trees, root patches and grass patches as harvestable sources (grass is grazed as biomass instead, see below). Generating them would need GLB assets first. They are not drawn as cones.

`FoodSource`:

| Field | Meaning |
|---|---|
| `id`, `kind`, `item`, `asset`, `position` | identity and placement |
| `continent` | continent of the placement |
| `habitat` | biome of its terrain cell |
| `max`, `nutrition`, `regrowTicks` | stock and food value |
| `rain`, `temperatureC`, `freshWater` | the climate factors of its cell |

### State

Food state is stored as deltas only: `Region.food = [id, units, tick of last change][]`. A full source has no entry. Each region keeps at most 160 entries, and natural8 checkpoints stay around 30–35 KB.

### Depletion

`take(deltas, source, n, tick)` gives at most the units left, never a negative stock. Two takers of the last unit in one tick get 1 and 0 (see the competition scenario in `docs/performance/s2/s2-survival.json`).

### Regrowth

One unit regrows after `regrowTicks / growthFactor` ticks since the last change (at least 20 ticks). A factor ≤ 0.02 means no growth. `growthFactor` is the product of:

- **Season** (from `seasonAt`; spring, summer, autumn, winter): berry 1, 1.2, 0.8, 0.25; nut 0, 0.6, 1.5, 0.
- **Temperature:** 0 at ≤ −2 °C, linear up to 1 at 8 °C, 1 up to 28 °C, then falling.
- **Rainfall:** 0.35 + rain × 0.9, or × 1.1 near fresh water, capped at 1.3.
- **Fresh water nearby:** × 1.15.
- **Soil** by biome: 1.2 on floodplains, 1 on grassland and forest, 0.4 on tundra, 0.6 by default.

When a source is full again, its delta is removed.

### Fallbacks

- A source whose cell has no habitat record uses soil 0.6 and the cell's rainfall.
- A placement in a region the actor does not own cannot be harvested; that is refused.
- `growthFactor` is deterministic. It uses no random draw.

## Biomass pools (grazing)

Animals do not eat single plants. They eat from per-terrain-cell pools: `grass`, `browse`, `seed` and `shore`.

- **Capacity** (0–1) comes from the cell biome: grassland grass 1, forest browse 0.9, coast shore 1, rocky summit grass 0.15, and so on.
- **State** is stored as deltas: `Region.biomass = [cell, pool, ‰ left, tick][]`, at most 160 per region.
- **Grazing:** `graze(deltas, cell, pool, bite, tick)` removes at most what is left.
- **Regrowth:** `regrowPools` regrows the pools every 10 ticks. The rates are grass 0.004, browse 0.002, seed 0.003 and shore 0.003 per tick, multiplied by the same growth factor. A full pool is dropped from the deltas.

## Animal diets (fauna-diet-1)

| Species | Food | Hunger per tick | Thirst per tick | Bite | Relief | Moisture |
|---|---|---|---|---|---|---|
| ibex | grass, browse | 1/2400 | 1/1600 | 0.04 | 0.03 | 1 |
| hare | grass, berry | 1/2000 | 1/1600 | 0.02 | 0.035 | 1 |
| finch | seed | 1/1400 | 1/1800 | 0.01 | 0.04 | 0.3 |
| chough | berry | 1/1600 | 1/1800 | — | 0.2 | 0.6 |
| gull | shore | 1/1600 | 1/2000 | 0.02 | 0.04 | 0.4 |
| deer | grass, berry | 1/2000 | 1/1400 | 0.04 | 0.03 | 0.6 |

Moisture is the water taken in with fresh forage: thirst falls by relief × moisture with every bite. Highland grazers such as the ibex get much of their water this way. Without it, every ibex in the test world died of thirst in highlands far from fresh water. A thirsty walker therefore also grazes when forage is underfoot.

How animals feed and what happens when they cannot:

- **When they feed:** an animal feeds when hunger ≥ 0.35, and only in a valid state.
  - Walkers graze on the ground.
  - Birds feed only after landing (`graze` on the ground). Choughs land beside berry bushes and take a berry (one unit from the same `Region.food` delta). Finches land on grass and eat seed. Gulls land on shore banks and eat wrack.
- **Drinking:** an animal drinks (relief 0.5) when standing at a bank with water within 1.5 m. Gulls may drink brackish shore water; others need fresh water.
- **Starvation and dehydration:** at hunger or thirst 1, energy drains by 0.01 per tick. The wildlife turnover removes an animal whose energy is spent while starving or dehydrated. That removal is a death by natural cause, not violence.
- **No free energy:** resting animals recover energy only while hunger and thirst are below 0.8.
- **Births** (ibex and hare; the wildlife-1 lottery, unchanged on natural4–7): under fauna-diet-1 an adult qualifies when it is well fed and watered (hunger and thirst < 0.3) with energy > 0.3, instead of energy > 0.7. Fed animals hover at energy 0.3–0.5 because walking costs what grazing returns, so the old threshold stopped all births.

## Drinking water (survival-1)

Drinking water is derived from authoritative terrain water (`authority.water`), never from the abstract S1 water patch.

- **Drink point** (`DrinkPoint`): a dry, standable bank point with water within 1 m. The water must be wet, deeper than 0.05 m and have current ≤ the walker limit.
  - The point is fresh when its surface is above sea level (0.05 m). Sea water is salt and is not drinkable by NPCs.
  - Points are found by `shoreline(cell)`: a 6×6 sample grid, cached per cell. Cells are first filtered by hydrology (`wetCell`: fresh water or a shore biome in the cell or a neighbour).
  - Fresh-only queries (`drinkNear` without `salt`) also skip cells with no river or lake within two cells (`freshCell`). On 2000 random land points this returned exactly the same points as the unfiltered query (10026 fresh points, 0 differences), without sampling sea shores. With one ring instead of two, 62 of 2000 queries lost points, so two rings are kept.
- **Heard water** (`heardWater`): centres of river and lake cells (hydrology atlas only) within hearing. Used for direction finding, never for drinking. It replaced a 60 m `drinkNear` scan, whose cold cost (about 8 s for the first tick of a fresh process) made a new host leader miss its 2.2 s lease.
- **Water at arm's reach** (`drinkHere`): water within 1.2 m of where a body stands, checked in 16 directions at 0.3 m steps. It lets an NPC drink at any point of a bank, not only at sampled points.
- **Authoritative re-check at drinking** (`canDrink`): the same water test runs again at the moment of drinking, and the body must not stand in deep water.
- **Reachability** (`reach`): bounded A* on a 0.5 m tangent grid, with edges checked by `authority.blocked`. The budget is 2000 nodes by default and failures are cached.
  - It is used by validation tooling and reports (the three-continent table), never inside the tick and never by a policy.
