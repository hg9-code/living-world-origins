# Survival observations (observation version 2, forage-1 and forage-2)

Source: `src/survival/forage.ts` (`SurvivalObservation`, `observe`, `forage`), `src/survival/step.ts` (`perceiveFood`).

## What the policy receives

Version 2 extends the existing `NPCObservation` (version 1) with two fields. Everything else is produced by the same `SensoryManager` as before: limited range, field of view, quantised bearings and distance bands, and noise-free but coarse values.

| Field | Content | Source |
|---|---|---|
| `vision[]` | bearing, distance band, angular size, hue per visible object (sight 9 m, FOV 0.65π, ≤ 12 features) | perceived plants and water |
| `vision[]` water entries | bearing, distance band and angular size of fresh drink points within sight (9 m, up to 4) and of water at arm's reach | perceived water |
| `hearing[]` | bearing and quantised intensity of sounds (water objects; when no water is in sight, the nearest 2 river or lake cells of the hydrology within 60 m) | perceived water |
| `touch` | `ground`, `blocked` (a refused step), `interaction` (an accepted harvest, eat or drink) | authoritative outcome |
| `proprioception` | own heading, speed, direction, balance | body |
| `physiology` | hunger, thirst, fatigue, energy, temperature, health | own vitals |
| `carry` *(v2)* | `{ food: units carried, kg }` | own carry |
| `recall` *(v2)* | bearing and distance band (< 2 m, < 5 m, < 20 m, farther) to where it last drank and last harvested, or `null` | own path integration (the cognition brain's place-memory model) |

The policy never receives:

- coordinates, placement ids, source stocks or `max`;
- nutrition values, routes, other entities' state;
- whether a source is salt or fresh beyond what it hears or tastes (a refusal).

`tests/s2-survival.test.ts` checks the key set and that no coordinate, id or stock appears.

### Ripeness cues

Plants are shown by hue only:

| Cue | Hue |
|---|---|
| ripe berry bush | 0.32 |
| bare berry bush | 0.22 |
| nut tree with nuts | 0.12 |
| bare nut tree | 0.18 |
| water | 0.56 |

Hue is what the plant looks like. The policy is not told that it means food.

## Learned edible associations

`ForageMemory.cues` holds `[cue, tries, yields]` for at most 6 cues. The oldest cue is forgotten first.

- Every harvest attempt on a cue records whether it yielded food. The estimate is the Beta(1, 1) mean (yields + 1) / (tries + 2), so an unknown cue scores 0.5.
- The forager approaches only plants whose cue value is ≥ 0.3. After two empty tries on bare bushes (0.25) it ignores them; ripe bushes stay attractive. Deer use instinct instead and know grass without learning.
- Measured in the 2400-tick run (`learnedCues` in `docs/performance/s2/s2-survival.json`):
  - Every humanoid that harvested learned the ripe cue it found as positive: 0.32 (berries) for the Kin and Fern-F, 0.12 (nuts) for Fern-E and the C founders.
  - Each that tried a bare plant learned it as negative: 0.22 bare bush, 0.18 bare nut tree, 0 yields from 2 tries.
  - Nova, an orbit actor, never harvested and learned nothing.

## The forage-1 proposal

`forage(observation, memory, baseChoice)` decides in this order:

1. **Eat** carried food if hungry (hunger ≥ 0.3).
2. **Rest** if energy is spent (< 0.04), or exhausted (< 0.15) while no need is critical (< 0.85).
3. **Base policy.** With no need ≥ 0.3 the base policy (Q-table and brain, or reflex) acts. A base `consume` or `drink` becomes a harvest or drink only when a learned food or water is within reach.
4. **Food goal:**
   - harvest a learned plant within reach, or steer to the nearest learned plant;
   - otherwise steer to the recalled harvest place;
   - otherwise explore (walk straight, turn when blocked, turn every 150 ticks).
5. **Water goal:** drink water within reach, steer to visible water, steer to the heard water, steer to the recalled drinking place, or explore.
6. **Obstacles.** When blocked on the way to a goal it follows the obstacle by touch.
   - It turns away, walks along the obstacle, and leans back toward it every 4th tick. A new block during the follow turns it the same way again.
   - Each new obstacle episode switches side and doubles the follow length every second time (20, 20, 40, 40, 80, 80, 160 ticks). A drink or harvest resets the episode count.

Every proposal is validated by the authority (`resolve`, `validateMove`). The forager cannot move through water, cliffs or trunks, cannot drink salt water and cannot eat anything but carried plant food.

This layer is scripted. It is **not** a trained policy: it is a bounded, local, observation-only behaviour for survival under natural8 until embodied learning (12A.3) can replace it. The learned parts are the cue values and the recalled places.

## forage-2: private spatial memory and loop recovery (natural9, Phase 12A-S2R)

`natural9` = natural8 with `forage-2` instead of `forage-1` (`src/survival/navigate.ts`, `forage.ts` `forage2`, `step.ts`). The observation is the same version 2. natural8 keeps forage-1 unchanged, and its trajectory is pinned by digest in a test.

### What the actor remembers (`CognitiveMap`, per actor, in the checkpoint)

The host updates it from the actor's own body only, the same idealised path integration as forage-1's last drink and harvest places:

| Field | Content | Bound |
|---|---|---|
| `places` | `[kind, x, y, z, uses, tick]`: kind 0 = where it drank, 1 = where it harvested, 2 = where it got stuck. Places of one kind closer than 3 m merge (barriers: 2 m). | 16, least recently used forgotten first; uses ≤ 255 |
| `tiles` | 4 m ground tiles it stood on, sampled every 10 ticks, most recent last | 96 |
| `trail` | its own position every 10 ticks while pursuing a need | 16 (160 ticks) |
| `side`, `follow`, `escape`, `goal`, `loops`, `pursuit` | decision state: wall side, ticks of wall following and of escape left, the escape point it chose, loops in a row, ticks pursuing the current need | loops ≤ 8, follow ≤ 120, escape ≤ 320 |

Nothing in it comes from the world: no food or water location it has not stood at, no map, no route. Memory is never shared between actors. A drink or a harvest records the place and ends the pursuit (loops, trail and escape are reset).

### What the decision sees (`NavView`)

The decision (`navigate`, `forage2`) never sees coordinates. `navView` turns the memory into bearings relative to its own heading and the coarse distance bands of observation v2 (< 2 m, < 5 m, < 20 m, farther):
- up to 3 remembered drinking places and 3 harvest places, nearest first, with their use counts;
- up to 3 remembered barriers within 20 m;
- the escape goal, while escaping;
- `stuck`: its own body sense of going round in circles (pursuing a need for ≥ 80 ticks and less than 1.5 m net movement over the last 80 ticks, or less than 3 m over 160);
- `novel`: the least-walked of eight directions (its own walked tiles 4 m and 8 m ahead; remembered barriers near the way count against a direction).

A test checks that the view holds only these keys and no coordinate, id, stock or tick.

### The forage-2 proposal

Eat, rest and the no-need behaviour are as in forage-1. Differences:
1. **Scouting:** while it knows no drinking place it starts looking for water at thirst 0.15 instead of survival-1's need threshold.
2. **Targets:** food: a visible learned plant, then a remembered harvest place. Water: visible water, then a remembered drinking place, then the heard water.
3. **Wall following (Bug-style):** when blocked it keeps the obstacle on one side for a fixed budget per episode (30, 60, 120 ticks after 0, 1, 2+ loops), leaning back towards it every 4th tick, and leaves the wall when the target no longer lies on the wall's side.
4. **Loop detection and recovery:** when `stuck`, it remembers a barrier where it stands, switches the wall side and walks for 40–320 ticks towards an escape point it chooses: along visible water when it sees some, otherwise the least-walked direction.
5. **Barrier memory:** a target bearing that points at a remembered barrier less than 5 m away (within 0.6 rad) is not retried from there; it explores instead.
6. **Misleading sound:** after 3 loops in a row without relief it stops following heard water and explores until it sees or remembers water.

Every proposal is still validated by the authority. forage-2 is scripted like forage-1: it is **not** a trained policy and adds no RL algorithm.

## Rewards for later learning (survival-reward-1)

`src/survival/reward.ts` computes a reward only from two consecutive observations and the outcome of the actor's own proposal:

| Component | Value |
|---|---|
| harvest accepted | +0.05 |
| safe drink accepted | +0.08 |
| eat | +2 × hunger relieved |
| alive with no critical need | +0.002 per tick |
| refused proposal | −0.03 |
| eating while not hungry (waste) | −0.05 |
| unsafe move refused | −0.05 |
| effort | −0.06 × energy spent |
| death | −1 |

The legacy `RewardCalculator` and its weights are unchanged. `survivalEpisode(actor, ticks, seed, radius, world)` describes a reproducible episode (world natural8 or natural9): same descriptor, same trajectory (tested). No training was run in S2.
