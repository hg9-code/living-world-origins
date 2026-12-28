# H1R.5 terrain generalisation

The unchanged engineering gate uses alternate founders on seeds 73 and 11, flat and gentle-slope clearance fixtures, left and right instructions and an eight-tick cap. The policy's heading trace is integrated from its own accepted local yaw and transport outcomes. A signed heading-error state shares turning experience across slope and energy bins. The motion decision after alignment retains forward clearance. This is tabular Q-learning with epsilon-greedy exploration and deterministic seeds. The task direction is issued in the actor's initial body frame for these motor exercises. No geographical target or optimal route is used.

A turn is rewarded only via useful subsequent committed movement. There is a small per-step cost, plus energy, oscillation, and repeated blockage costs. Training mixes 45° and 90° instructions. The frozen comparison uses paired starts at both angles, identical action budgets and the existing span of terrain. It compares scripted local movement, forage-2, pinned Q1, H1R.4 and H1R.5. H1R.4 uses its existing turn table for the instructional tasks and its existing walking table for obstacle tasks because it never opened the obstacle gate.

Seeds 5 and 19 are disjoint from H1R.5 training and engineering validation. They were used in H1R.4, so this is a phase-held-out transfer benchmark, not a project-wide blind test. Small counts and reused seeds limit the inference. Fixture-generation failures are retained as explicit ineligible cases in the raw data and count against the requested intention-to-test gate.

## Frozen results

All five policies had identical paired starts and eight-tick budgets. There were 80 completed episodes and 10 unavailable O3 episodes across two seeds.

| Policy | 45° turns | 90° turns | O1/O2 | O1/O5 |
| --- | ---: | ---: | ---: | ---: |
| Scripted | 4/4 | 4/4 | 4/4 | 3/4 |
| Forage-2 | 0/4 | 0/4 | 1/4 | 0/4 |
| Q1 | 0/4 | 0/4 | 0/4 | 1/4 |
| H1R.4 | 4/4 | 2/4 | 0/4 | 0/4 |
| H1R.5 | 4/4 | 4/4 | 4/4 | 3/4 |

H1R.5 reached the turn objective at tick 3 for 45° and tick 4 for 90°. Both directions succeeded, with zero final heading error. O1/O2 had zero blocked moves. O1/O5 had two blocked moves in 32 ticks. In successful obstacle trials the objective was first reached between ticks 5 and 6. H1R.5's mean proposal latency across groups ranged from 25.8 to 54.2 µs; its mean turn command resolution and local motor calculation ranged from 6.2 to 15.0 µs. Group-level energy and exact per-episode counts are in the raw results. With only two clustered seeds, these are descriptive results rather than population estimates.

[Paired evaluation](performance/h1r5/movement-evaluation.json) · [Versioned policy and training history](performance/h1r5/movement-policy.json)
