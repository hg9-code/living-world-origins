# H1R.7 evaluation

The matched arms are frozen H1R.6, goal cue without recall, local memory without a goal cue, and goal cue with memory. The three trained arms have separate Q rows. They use the same H1R.5 obstacle motor prior. The cue arms can reuse the frozen turning table in a clear forward sector. The frozen H1R.6 comparator retains its own residual and feature encoding. All arms use the same 40-tick budget and authoritative starts. Seeds 73 and 11 are used for training and 5 and 19 are held out in this phase. These held-out seeds were used in earlier project phases.

```sh
npm run train:npc-goal-memory -- runs/h1r7 12
npm run train:npc-goal-memory -- runs/h1r7 48
npm run eval:npc-goal-memory -- runs/h1r7
```

Checkpoints are separate from H1R.6 and validate both their content digest and algorithm/base metadata. The numeric argument is the cumulative episode budget. Evaluation freezes the Q digest. An O3 success still requires later contact with the second blocker, another turn, and reaching the destination within the original collision cap. Unavailable fixtures count against the planned denominator. Advanced curriculum remains locked below 75%.

## Held-out results

All 64 runnable episodes completed their 40-tick horizon. The remaining eight planned rows are two unavailable O3-B layouts paired across all arms. The inherited turn-and-walk gate passed 4/4 again.

| Arm | G1 | G2 | G3 | G4 | G5 | G6/O3 planned | G6 blocked / ticks | G6 remembered ticks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| H1R.6 | 2/2 | 0/2 | 0/2 | 0/2 | 2/2 | 0/8 | 0/240 | 0 |
| Cue only | 2/2 | 1/2 | 0/2 | 0/2 | 2/2 | 0/8 | 0/240 | 0 |
| Memory only | 2/2 | 0/2 | 0/2 | 0/2 | 2/2 | 0/8 | 0/240 | 0 |
| Cue and memory | 2/2 | 0/2 | 0/2 | 0/2 | 2/2 | 0/8 | 12/240 | 75 |

G6 completion was 0/6 runnable for every arm. The full arm saw the marker in 86 ticks and recalled it in 75. It encountered and turned after the second blocker in two runs, equal to H1R.6. It revisited 10 odometry cells versus two revisits for H1R.6. Its G6 encoding queried unseen keys on 84/240 ticks. The cue-only arm had seven unseen lookups and reached one angled marker on G2. G3 and G4 recorded recalled cues for the full arm but no completions. The reduced range in G4 permits cue loss and does not certify that every route requires memory. This small paired sample does not establish a benefit from adding memory or geographic generalization.

The unchanged O3 minimum travel check is 0.65 m. On the six runnable layouts, the spherical distance from spawn to the nearest point in the goal radius was at least 1.02 m. The later explicit minimum check cannot change the frozen outcomes.

Matched G6 mean proposal latency was 78.4 µs for H1R.6 and 103.5 µs for the full candidate. The latter included 33.7 µs for state encoding. Its separate sensory, memory update, movement validation and integration measurements were 147.0, 11.6, 72.8 and 3.0 µs per tick. Normalized energy use per metre was 0.00509 for H1R.6 and 0.00536 for the full arm. Per-episode outcomes and timings are retained with the traces.

[Evaluation and baseline traces](performance/h1r7/evaluation.json) · [Versioned checkpoint](performance/h1r7/goal-policy.json)
