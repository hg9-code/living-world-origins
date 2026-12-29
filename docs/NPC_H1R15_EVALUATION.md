# H1R.15 fresh held-out evaluation

The preregistered six-seed cohort uses three distances per seed, with the same founder, geometry, and 32-tick budget for each policy. Minimum coverage is 12 runnable episodes across four fresh worlds. Completion requires an accepted STOP near the visible goal. The threshold is 90% among valid cases. R2 and O3 require 75% at their respective stages.

The comparison includes frozen H1R.8, the audited H1R.14 teacher, the published H1R.14 balanced DAgger student, and matched retraining on BC, historical DAgger, blocked recovery, and blocked plus pocket recovery corpora. Local recovery results on world 83 are separate from the fresh R1 gate.

Before scoring policies, an independent episode verifies the predeclared R1 turn, the straight walk to the marker and an accepted visible-goal STOP. A layout failing this witness is excluded from every arm and remains listed in the cohort. The witness does not provide directions to a fitted controller.

## Closed-loop results

| Policy | Fresh R1 | Wilson 95% interval | Blocked actions | Moving ticks | Total metres | Energy consumed | Scoring µs/tick | Blocked escape | Pocket escape |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| H1R.8 flat Q | 0/14 | 0.0–21.5% | 19 | 314 | 31.40 | 0.1780 | — | 0/2 | 1/3 |
| H1R.14 teacher | 14/14 | 78.5–100.0% | 0 | 122 | 12.20 | 0.0936 | 1.15 | 2/2 | 3/3 |
| H1R.14 balanced DAgger | 10/14 | 45.4–88.3% | 0 | 106 | 10.60 | 0.0872 | 85.71 | 0/2 | 1/3 |
| H1R.15 matched BC | 0/14 | 0.0–21.5% | 0 | 254 | 25.40 | 0.1464 | 210.22 | 0/2 | 1/3 |
| H1R.15 matched DAgger | 8/14 | 32.6–78.6% | 0 | 93 | 9.30 | 0.0820 | 50.97 | 0/2 | 1/3 |
| H1R.15 DAgger + blocked | 3/14 | 7.6–47.6% | 0 | 77 | 7.70 | 0.0756 | 39.92 | 2/2 | 3/3 |
| H1R.15 DAgger + blocked + pocket | 2/14 | 4.0–39.9% | 0 | 56 | 5.60 | 0.0672 | 43.49 | 0/2 | 1/3 |

Per controller, 18 R1 layouts were planned and 14 ran across 5 fresh worlds. The interval is descriptive because layouts within a world are correlated. The local recovery columns are independent fixture rollouts on world 83. 1 of those six planned layouts failed preflight.

| Fresh world | Candidate successes | Invalid fixture reasons |
| --- | ---: | --- |
| 157930469 | 1/3 | — |
| 349728163 | 0/3 | — |
| 438129607 | 0/0 | INVALID_WORLD_HABITAT, INVALID_WORLD_HABITAT, INVALID_WORLD_HABITAT |
| 612390571 | 0/3 | — |
| 782346197 | 1/2 | INVALID_R1_ROUTE_WITNESS |
| 905127463 | 0/3 | — |

| Gate | Status |
| --- | --- |
| R1 | FAIL |
| R2 | BLOCKED |
| O3 | BLOCKED |

The candidate's closed-loop confusion matrix has 448 decisions. Its macro F1 is 48.10%, balanced accuracy 67.12%, and STOP rate 82.14%. The full matrices include per-action support, precision and recall and contextual breakdowns.

All reported fresh R1 rollouts total 3136 ticks. Evaluation took 625.07 s wall and 375.28 s CPU, with peak RSS 791.1 MiB. Effective throughput was 5.02 reported ticks/s including preflight, warm-up, the smaller recovery check, deterministic replay and retention. Candidate teacher-label time was 251.23 µs/tick. The scoring time excludes the separately measured teacher callback. Timing is from a shared runner. The pinned turn-and-walk control passed 4/4.

[Frozen rows and confusion matrices](performance/h1r15/fresh-evaluation.json) · [Recovery holdout](performance/h1r15/local-recovery-evaluation.json) · [Summary](performance/h1r15/summary.json)
