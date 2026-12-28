# H1R.6 evaluation

The four arms are scripted local movement, the frozen H1R.4 walking table, the frozen H1R.5 obstacle table, and H1R.6 residual Q-learning over H1R.5. Each policy sees the same starts, action budget and physics. The inherited H1R.5 checkpoint is checksum-verified and is read-only. H1R.6 stores only residuals. Evaluation verifies the parameter digest before and after the experiment. Seeds 73 and 11 are used for training and alternate-founder engineering fixtures. Seeds 5 and 19 are held out of this phase's training, although they were used in previous phases' benchmarks.

```sh
npm run check:npc-sequential -- runs/h1r6
npm run train:npc-obstacles -- runs/h1r6 8
npm run train:npc-obstacles -- runs/h1r6 32
npm run eval:npc-obstacles -- runs/h1r6
```

The numeric argument is a cumulative episode budget. Checkpoints are atomic and written after every episode. Training rewards accepted motion to new local cells. Scoring the destination is separate from the policy and the TD target.

An optional argument after the episode budget sets the checkpoint interval. The recorded runs used the default interval of one episode. Per-episode training success from the initial eight-episode run used a preliminary proximity audit. Curriculum decisions use only the frozen second-contact and subsequent-turn audit.

## Frozen results

All four original H1R.5 turn tasks passed again, with zero final heading error and 0.7 m walked while aligned per task. Engineering witness replay passed six of eight requests, representing five distinct physical starts and pairs. Seven training layouts and six held-out layouts passed authoritative replay. Both held-out O3-B requests exhausted the search. The two unavailable cases per arm count in the planned gate denominator.

| Policy | Success / planned | Success / runnable | Saw second blocker and turned | Blocked ticks / runnable ticks | Revisit steps | Energy / m | Proposal µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Scripted | 1/8 | 1/6 | 1 | 0/240 | 9 | 0.005076 | 13.0 |
| H1R.4 | 0/8 | 0/6 | 0 | 240/240 | 0 | — | 28.4 |
| H1R.5 | 0/8 | 0/6 | 2 | 12/240 | 1 | 0.005365 | 14.4 |
| H1R.6 | 0/8 | 0/6 | 2 | 0/240 | 2 | 0.005086 | 41.5 |

The only success reached its goal at tick 22. H1R.6 improved blocked-movement counts against H1R.5 on these starts, while both completed zero tasks. The data distinguish local safe motion from reaching the destination. Two terrain seeds and six runnable starts are too few for a population-level generalization claim. Results at higher levels remain unmeasured.

[Full frozen evaluation](performance/h1r6/evaluation.json) · [Policy and training history](performance/h1r6/sequential-policy.json)

All runnable training starts were on cube face −X. Held-out fixtures used faces −Z and +Y, with distinct seeds, positions and obstacle pairs. The engineering cohort also used −Z and +Y on the training seeds. Successful witnesses reached the second obstacle after 8–22 straight steps after the first turn across these cohorts. This tests geographic transfer to the specified local layouts. The lack of held-out completions leaves sequential destination-reaching generalization unproven.
