# Survival observations (observation version 2, forage-1)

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

The legacy `RewardCalculator` and its weights are unchanged. `survivalEpisode(actor, ticks, seed, radius)` describes a reproducible episode: same descriptor, same trajectory (tested). No training was run in S2.
