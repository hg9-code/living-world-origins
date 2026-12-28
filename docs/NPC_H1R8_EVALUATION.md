# H1R.8 evaluation

Frozen H1R.6, H1R.7 and four intervention arms are compared on matched O3 starts and a 40-tick budget. The policy gate stays at 75% of planned layouts. Invalid layouts are reported separately from failed policy runs. The original four turn-and-walk cases are replayed. Two world seeds and a small number of layouts limit generalization.

The six runnable fixtures were evaluated under both frozen baselines and all four interventions (240 motor ticks per arm). The O3-B layout exhausted fixture search on both seeds 5 and 19. They count toward the eight-case engineering gate but are excluded from runnable-only and motor metrics. Six engineering layouts passed the reachability check. All four inherited turn-and-walk cases passed.

| Policy | Completions / planned | Completions / runnable | Blocked actions | Loops | Distance (m) |
| --- | ---: | ---: | ---: | ---: | ---: |
| H1R.6 | 0/8 | 0/6 | 0 | 2 | 22.10 |
| H1R.7 | 0/8 | 0/6 | 12 | 10 | 21.10 |
| State only | 1/8 | 1/6 | 0 | 13 | 12.40 |
| Reward only | 0/8 | 0/6 | 0 | 11 | 17.30 |
| Memory only | 0/8 | 0/6 | 12 | 14 | 21.00 |
| Combined | 1/8 | 1/6 | 1 | 16 | 18.80 |

State-only succeeded on seed 5 O3-A; combined succeeded on seed 19 O3-D. The nominal 95% Wilson intervals over planned layouts are 0–32.4% for 0/8 and 2.2–47.1% for 1/8. These are descriptive because layouts share two seeds and can share physical geometry. Combined reached the second-encounter and subsequent-turn milestones on six runnable cases versus two under H1R.7. Its loop count increased. This is evidence of more encounters in this cohort, with insufficient evidence of reliable completion or broad transfer.

State-only had 0/240 missing residual lookups; combined had 25/240, reward-only 69/240 and memory-only 115/240. For inherited policies this counter addresses the new residual table and is not comparable. Combined used about 0.0053 energy units/m compared with 0.0054 for H1R.7. Mean combined per-tick timings were 86.15 µs encoding, 21.52 µs cognitive-memory update, 133.15 µs policy callback, 110.77 µs movement validation and 4.68 µs spherical integration. H1R.7 under the same workload measured 60.20, 11.76, 109.57, 141.63 and 3.26 µs respectively. Timers overlap, and fixed arm order and host contention constrain timing comparisons.

The 12.5% planned rate missed the 75% O3 gate. M5–M8 and the advanced obstacle/exploration stages remain blocked. A future controlled experiment should examine goal-proximal oscillations after the second encounter and expand the independently validated layout cohort, using fresh held-out seeds.

[Frozen evaluation](performance/h1r8/evaluation.json) · [Resumable experimental checkpoint](performance/h1r8/multistep-policy.json)
