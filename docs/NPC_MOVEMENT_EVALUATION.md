# H1R.4 movement evaluation

Frozen scripted movement, Forage-2, pinned Q1, H1R.3 and H1R.4 are compared on identical natural11 seeds, start poses, budgets and physics. Test seeds are distinct from training and gate-validation seeds. The scripted control uses the same short-range clearance sensing and the same relative left/right instruction. The current attempted stage is evaluated alongside any passed stages, with later stages remaining gated. A committed movement tick requires authorized displacement. Rejected interactions and terrain blocks are counted separately in the traces.

## Default study on seeds 5 and 19

Four tasks per policy, each with an eight-tick cap. All 20 tasks ran. The default pilot reached the walking evaluation only. Successful walking requires at least four moving ticks and at least 90% of walk attempts accepted.

| Policy | Tasks passed | Moving ticks / 32 | Distance | Rejections | Mean proposal latency |
| --- | ---: | ---: | ---: | ---: | ---: |
| Scripted | 4/4 | 32 | 3.2 m | 0 | 8.76 µs |
| Forage-2 | 4/4 | 31 | 3.1 m | 0 | 2.05 µs |
| Pinned Q1 | 2/4 | 15 | 1.5 m | 2 | 1,227.04 µs |
| H1R.3 | 0/4 | 0 | 0 m | 32 | 134.42 µs |
| H1R.4 | 4/4 | 32 | 3.2 m | 0 | 46.76 µs |

The candidate tied the scripted control and Forage-2 on the task-success count and exceeded the old H1R.3 candidate on this small walking cohort. The separate engineering validation failed at a harder slope on the alternate founder. The held-out result does not erase that gate failure. Timing includes each policy's encoding and selection. Samples include cold JIT and concurrent load, particularly for Q1.

[Default episodes](performance/h1r4/default-evaluation.json) · [Default checkpoint and learning history](performance/h1r4/default-policy.json)

## Corridor study on seeds 5 and 19

All 40 frozen episodes ran. Walking reproduced the default success counts. The four turn-and-walk tasks used a relative ±45° instruction in an eight-tick window. The same start and terrain were used for all five arms. The scripted control used the instruction; the survival baselines continued their native policies.

| Policy | Walk passed | Turn and walk passed | Valid turns / attempts in turn task | Mean final heading error | Distance walked while aligned | Turn-task proposal latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Scripted | 4/4 | 4/4 | 4/4 | 0° | 2.8 m | 6.56 µs |
| Forage-2 | 4/4 | 0/4 | 1/1 | 56.25° | 0 m | 2.52 µs |
| Pinned Q1 | 2/4 | 0/4 | 10/10 | 90° | 0 m | 16.06 µs |
| H1R.3 | 0/4 | 0/4 | 0/0 | 45° | 0 m | 112.93 µs |
| H1R.4 | 4/4 | 4/4 | 4/4 | 0° | 2.8 m | 99.17 µs |

In the corridor turn task, the candidate accepted all 32 actions, made 28 walking steps and incurred zero blocked moves. It matched the scripted control across these paired starts. This sample does not establish generalization to the separate failed gate start or unconditioned terrain. Frozen model digests were unchanged for both studies.

[Corridor episodes](performance/h1r4/corridor-evaluation.json) · [Corridor checkpoint and gate history](performance/h1r4/corridor-policy.json) · [Process measurements](performance/h1r4/training-profile.json)
