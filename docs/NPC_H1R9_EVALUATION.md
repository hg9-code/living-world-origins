# H1R.9 frozen evaluation

The comparison evaluates one frozen H1R.8 policy and three H1R.9 intervention arms against identical validated natural11 O3 starts. The simulator checks walkability and reachability with its existing fixture witness; only the local marker sensor and motor feedback reach the policy. All arms have a 40-tick budget. Seeds 29 and 41 are held out from training and curriculum validation. Fixture failures are accounted for separately.

The original O3 gate uses the inherited encounter/turn proxies, at least 0.65 m travelled, goal distance no more than 0.18 m, and at most three blocked actions. The 75% threshold uses planned cases. An accepted STOP near the visible destination, cue reacquisition and post-encounter progress are separate metrics. Frozen evaluation does not move an arm to the next training stage by itself.

```sh
npm run train:npc-goal-recovery -- runs/h1r9 12
npm run train:npc-goal-recovery -- runs/h1r9 36
npm run eval:npc-goal-recovery -- runs/h1r9
```

A stage advances after the combined arm passes on at least 75% of the fixed curriculum validation cases. R1 is the angled open marker. R2 uses natural O3 layouts and requires loss and return of visibility. R3 uses the intermediate landmark and requires recovery and movement. R4 reduces sight range and requires recall. R5 uses the full sequential gate. R6 and R7 require O3 authorization and accepted stopping. R7 reuses the mixed O3 variants; there is no additional terrain generator.

## Training and checkpoint resume

The first 12 episodes trained R1. The combined policy passed both validation worlds (2/2). The resumed process preserved the first 12 records exactly and completed the 36 planned episodes. Six trials exhausted fixture search, leaving 30 runnable episodes and 1,200 motor updates. The hierarchical arms made 364 nonzero skill updates. The table grew from 146 to 248 rows; 187 were new or changed. R2 passed 0/2 validation checks at both episode 24 and episode 36, so no R3–R7 training ran. The later O3 experiment is frozen transfer evaluation, outside curriculum progression.

| Arm | Runnable R1 arrivals | Runnable R2 arrivals | Accepted near-goal stops in training | Skill updates |
| --- | ---: | ---: | ---: | ---: |
| Recovery only | 4/4 | 4/6 | 0 | 0 |
| Hierarchy only | 3/4 | 5/6 | 3 | 168 |
| Recovery + hierarchy | 4/4 | 4/6 | 7 | 196 |

These training arrivals use each stage's arrival rule. R2 validation additionally requires a visible cue, subsequent loss, and visible reacquisition. Training and curriculum validation are distinct from generalization.

The two processes took 477.54 s wall time including fixture generation and staged validation, with 340.61 s process CPU time and 676,460 KiB peak RSS. End-to-end throughput was 2.51 training ticks/s and 3.77 runnable episodes/min. H1R.8's original training rates are not directly comparable because the stage, validation and fixture workloads differ. [First profile](performance/h1r9/profile-12.json) · [Resumed profile](performance/h1r9/profile-36.json)

## Supplemental cohort

The primary run initially aborted when seed 29 could not generate a safe founder habitat in region E. The runner now records typed habitat errors against all affected planned layouts and still uses the original denominator. To obtain more than one potential runnable world without changing the primary gate, a supplemental cohort was declared on seeds 53 and 67 after the habitat error and before learning any final policy outcomes. It uses the same frozen checkpoint and four arms. Its report cannot authorize an advanced stage and does not overwrite checkpoint evaluation.

```sh
npm run replicate:npc-goal-recovery -- runs/h1r9
```

## Primary held-out results

Five layouts were unavailable. Four belong to seed 29, which was rejected during founder habitat creation. On seed 41, O3-B exhausted its fixture search; the other three layouts ran. Each arm received 120 motor ticks on the valid layouts.

| Arm | Goal reached / planned | Goal reached / runnable | Second encounter then turn | Reacquired after turn | Approached within 0.30 m after turn | Stops near visible goal |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frozen H1R.8 | 2/8 | 2/3 | 3 | 2 | 2 | 0 |
| Recovery only | 0/8 | 0/3 | 1 | 0 | 1 | 0 |
| Hierarchy only | 0/8 | 0/3 | 0 | 0 | 0 | 0 |
| Recovery + hierarchy | 0/8 | 0/3 | 0 | 0 | 0 | 0 |

Nominal planned-case 95% Wilson intervals are 7.1–59.1% for the H1R.8 baseline and 0–32.4% for each H1R.9 arm. A single runnable world limits inference from this cohort. The inherited turn-and-walk regression passed 4/4. One 40-tick frozen H1R.9 trial reran with identical non-timing results.

Both hierarchy arms selected REST on 101 of 120 motor ticks and travelled only 1.10 m across the three layouts. The flat recovery arm selected STOP 38 times outside confirmed arrival. The observed primary failure happens before the intended post-obstacle behavior in these arms. Local stopping worked during training, but the primary transfer experiment produced no accepted stop near the destination. Combined recorded one loop versus six for H1R.8, alongside much less movement. Neither arm registered blocked actions. Reduced loops here are insufficient evidence of better navigation.

On the same three worlds and horizons, average combined policy-callback latency was 382.0 µs/tick, including 105.6 µs/tick for option selection and updates. H1R.8 averaged 143.3 µs/tick for its callback. Combined cognition update, validation and integration averaged 64.4, 13.7 and 7.8 µs/tick; H1R.8 averaged 14.0, 127.9 and 4.4 µs/tick respectively. Motor workload, fixed arm order and concurrent work differ, so these are measured costs rather than speed-up claims. Combined energy usage was 0.0063 units over 1.10 m versus 0.0500 units over 9.50 m for H1R.8.

[Primary evaluation](performance/h1r9/evaluation.json) · [Derived metrics and failure labels](performance/h1r9/primary-summary.json) · [Frozen checkpoint](performance/h1r9/goal-recovery-policy.json)

## Supplemental results

All eight layouts on seeds 53 and 67 had verified routes. The frozen parameter digest matched the primary run. A 40-tick H1R.9 trial repeated with identical non-timing results.

| Arm | O3 completions / runnable | Second encounter then turn | Reacquired after turn | Approached within 0.30 m after turn | Stops near visible goal |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frozen H1R.8 | 4/8 | 6 | 5 | 5 | 0 |
| Recovery only | 1/8 | 4 | 1 | 4 | 1 |
| Hierarchy only | 0/8 | 0 | 0 | 0 | 0 |
| Recovery + hierarchy | 0/8 | 0 | 0 | 0 | 0 |

The nominal Wilson intervals are 21.5–78.5% for 4/8, 2.2–47.1% for 1/8 and 0–32.4% for 0/8. The flat recovery arm's near-goal stop did not follow the post-encounter turn milestone. The combined arm rested 255 of 320 ticks and travelled 3.80 m total, compared with no REST actions and 25.40 m for H1R.8. The primary cohort's excessive idling pattern thus repeated across the two supplemental worlds.

Matched supplemental mean callback latency was 173.6 µs/tick for combined and 127.0 µs for H1R.8. In the combined arm, the option routine took 42.7 µs/tick within the callback, cognitive memory update 12.7 µs/tick, authoritative validation 17.0 µs/tick and spherical integration 17.7 µs/tick. The experiment measures an end-to-end policy callback and a nested option timer; it does not independently measure the motor policy alone. The baseline performed substantially more walking.

The data do not support promotion. A follow-up experiment can compare option-specific initiation and local REST eligibility controls on fresh seeds while retaining the frozen motor benchmark.

[Supplemental evaluation](performance/h1r9/replication.json) · [Supplemental summary](performance/h1r9/replication-summary.json)
