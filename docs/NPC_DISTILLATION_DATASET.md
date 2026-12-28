# Demonstration dataset

The recorder opens a committed transition from the teacher decision, copies the private local input, and closes it only when the simulator returns a matching outcome. It rejects an out-of-order tick, duplicate outcome, missing end-of-episode, non-finite features and mismatched observation or teacher schema. The outcome includes acceptance, blocker, metres, heading, energy, reward and terminal flag. These labels are excluded from student inference and only teacher action is used as the classification target.

The manifest pins the teacher-audit, H1R.12 source and predictor digests, schema and natural11 preset. Each episode has world seed, terrain-layout identifier, founder, fixture family and local scenario variant. Whole world groups split into training 73 and 11, validation 83 and 97, and held-out 53, 67, 101 and 103. The latter two are new relative to the earlier published study. No episode or world appears in multiple groups; canonical sorted-key SHA-256 covers the manifest and transition rows. Invalid worlds are listed separately.

All demonstrations are R1. There are multiple goal bearings, distances and starts within an open fixture family. Shared task geometry deliberately makes the comparison meaningful; new world seeds and distinct scenario IDs prevent a repeated world fixture from appearing in another set. The dataset is small and does not represent obstacle tasks or every action equally.

| Split | Runnable episodes | Transitions | WALK | LEFT | RIGHT | STOP | REST |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Training | 6 | 192 | 54 | 11 | 7 | 120 | 0 |
| Validation | 6 | 192 | 50 | 9 | 7 | 126 | 0 |
| Held-out | 9 | 288 | 76 | 30 | 20 | 162 | 0 |

Of 24 planned episodes, 21 ran and supplied 672 authoritative transitions. Three planned held-out starts on seed 103 returned `INVALID_WORLD_HABITAT`. Seed 101 produced three episodes on a world new to the previous published study. No REST label was observed. Corpus collection took 346.46 s wall time and 251.54 s CPU time, with peak RSS 892.4 MiB. Throughput including world resets was 1.94 transitions/s. [Manifest and rows](performance/h1r13/demonstrations.json)
