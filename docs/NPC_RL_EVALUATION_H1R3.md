# H1R.3 evaluation

Frozen forage-2, pinned Q1, H1 residual and H1R.3 are compared on the same seed, initial founder, reserve status and budget. The matrix includes a reachable-bank fixture and ordinary founders with balanced and food-focused starts on held-out seeds 5 and 19. No candidate output is fed into the world host. Stratify the near-bank results from ordinary starts when interpreting acquisition.

A success requires authoritative natural drinking or an accepted meal from carried natural food. Reserve relief is reported separately. Missing first-event times are censored at termination or the tick budget. Wall-clock and inference figures may vary with system load. The small cohort and paired starts limit generalization.

## Observed results

All 48 episodes ran. Each arm had 12 episodes across the same two seeds, three starts and two reserve settings. All episodes reached their time cap. Each arm logged 224 ticks.

| Policy | Natural drink at bank | Natural drink from ordinary starts | Harvests / meals | Moving ticks | Blocked / rejected ticks | Return mean ± sample SD | Mean inference |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Forage-2 | 4/4 | 0/8 | 0 / 0 | 172 | 0 / 0 | 1.01 ± 1.50 | 4.04 µs |
| Q1 | 4/4 | 0/8 | 0 / 0 | 58 | 6 / 26 | 0.16 ± 0.80 | 151.01 µs |
| H1 residual | 4/4 | 0/8 | 0 / 0 | 126 | 0 / 0 | 1.01 ± 1.50 | 50.65 µs |
| H1R.3 | 4/4 | 0/8 | 0 / 0 | 0 | 0 / 96 | 0.20 ± 2.33 | 196.03 µs |

Both reserve strata gave the same discovery and meal counts. At the bank, H1R.3, Forage-2 and H1 residual drank on tick 1 without moving. Q1 drank on ticks 2 and 5 depending on seed. Each arm observed water recall after drinking. No arm completed a return to the bank after leaving. The candidate changed 153 proposals relative to its underlying Forage-2 baseline and logged 96 rejected outcomes (42.9% of ticks). Its absence of collisions is explained by its absence of movement. These outcomes provide no evidence of improved natural resource acquisition or navigation. The parameter digest was unchanged after evaluation. Mean inference measures the timed proposal path, including its encoder, and excludes the world step. Total measured episode-loop time was 89.46 s.

The next experiment should establish reproducible standable starts outside sensation range, add progress in small stages from detectable water and plants toward unaided acquisition, and log rejected proposals by action and local feasibility. Compare observation-only action eligibility and exploration settings on validation seeds before repeating the frozen holdout experiment.

[Episode-level results](performance/h1r3/evaluation.json) · [Experimental checkpoint and training history](performance/h1r3/experimental-policy.json)
