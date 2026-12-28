# H1R.14 frozen evaluation

Each controller gets matched natural11 starts, authority, goal geometry and tick budget. The five local/learned comparisons are the affordance teacher, the H1R.13 student, balanced BC, unweighted DAgger and balanced DAgger. H1R.8 is the legacy flat-Q baseline. The official candidate is declared in advance as balanced DAgger. The strict R1 metric requires an arrival and an accepted visible-goal STOP in the same bounded episode. The thresholds are 90% for R1 and 75% for each of R2 and O3. Later stages remain blocked until their predecessor passes.


## Matched frozen R1 results

| Policy | Wins | Wilson 95% interval | STOP proposals | Blocked | Distance m | Teacher label µs/tick | Controller µs/tick |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| H1R.8 flat Q | 0/9 | 0.0–29.9% | 0 | 0 | 20.90 | — | — |
| H1R.13 affordance teacher | 8/9 | 56.5–98.0% | 162 | 0 | 7.60 | 73.52 | 1.66 |
| H1R.13 BC | 0/9 | 0.0–29.9% | 0 | 26 | 15.20 | 101.39 | 180.09 |
| H1R.14 compass + balanced BC | 1/9 | 2.0–43.5% | 13 | 26 | 14.20 | 185.73 | 48.66 |
| H1R.14 unweighted DAgger | 3/9 | 12.1–64.6% | 153 | 25 | 7.80 | 73.91 | 45.92 |
| H1R.14 balanced DAgger | 5/9 | 26.7–81.1% | 171 | 26 | 6.70 | 202.16 | 159.21 |

Intervals are nominal. Fixtures sharing a seed are correlated. Raw counts and seed-level results are included in the evidence. The classifier timing includes the scoring callback and excludes the measured teacher label and compass/HMM costs. For the teacher arm the last column contains the cost of returning scores already computed by the teacher label call.

Balanced DAgger took 241.18 µs/tick for compass construction and 25.45 µs/tick for HMM updates, including feature preparation recorded by the respective timers. The evaluation used 295.35 s wall and 184.69 s CPU time, peaking at 860.6 MiB RSS. The reported paired R1 runs contributed 1728 ticks. Elapsed time also covers world resets, diagnostic reruns and turn-and-walk retention. A repeated student rollout reproduced all local decision rows and committed outcomes. Retention achieved 4/4 checks with the pinned movement policy.

| Stage | Status |
| --- | --- |
| R1 | FAIL |
| R2 | BLOCKED |
| O3 | BLOCKED |

[Raw evaluation and full confusion strata](performance/h1r14/dagger-evaluation.json) · [Summary](performance/h1r14/summary.json)

Balanced DAgger won 1/3 on seed 53 and 2/3 each on seeds 67 and 101. It proposed STOP on 171 of 288 closed-loop ticks, while H1R.13 BC proposed zero. On student-visited states the new candidate's STOP rate was 59.38%, WALK recall 49.19% and pooled turn recall 48.00%. It still attempted 26 blocked actions. The absolute paired R1 gains are specific to this small study. The matched comparison does not isolate a compass-only effect from H1R.13 because the new BC arm also uses a new fit.

[Iteration checkpoint and aggregated corpus](performance/h1r14/dagger.json) · [Compass-aware affordance fit](performance/h1r14/compass-affordance.json)
