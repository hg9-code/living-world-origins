# Headless RL evaluation

The study uses disjoint training and evaluation seeds. On each held-out seed, run the pinned forage-2 controller, pinned Q1 policy and frozen residual Q candidate with identical initial settings. Repeat with and without two initial berries in conserved inventory. No carried water is configured. Evaluation covers short survival windows, which can hide longer-term deterioration and rare resource encounters.

The machine-readable report includes every episode's reward, survival, final health, rejected moves, loop ticks, first successful drink and meal, successful harvests, initial berries consumed before first harvest, inference time and elapsed time. A null first-event tick is right censored at the episode horizon. Drinking measures acquisition, and the reserve metric is a lower bound. These metrics exclude any assumption that a visual cue reveals nutritional properties. Inference time measures the policy callback and excludes simulation, network and rendering. The pinned forage-2 callback uses a precomputed baseline decision, so its callback time cannot be used to compare the full inference cost across all arms.

See [Phase 12A.3-H1 results](PHASE_12A3_H1_REPORT.md).

## Recorded pilot

Node 24.22.3 ran 640 training ticks at approximately 4.9 ticks/s including the simulation and inference loop, with 630 TD updates and 126 nonzero parameters. The candidate checkpoint was 8,785 bytes. The assessment used seeds 1301 and 1303, four 64-tick episodes per controller.

| Controller | Mean reward without / with reserve | Survived | Drinks | Meals without / with reserve | Blocked moves | Loop ticks |
| --- | --- | --- | --- | --- | --- | --- |
| forage-2 | −0.579 / 0.299 | 4/4 | 0/4 | 0/2 · 2/2 | 30 | 0 |
| Pinned Q1 | −1.194 / −1.194 | 4/4 | 0/4 | 0/2 · 0/2 | 62 | 0 |
| Residual Q | −0.579 / 0.299 | 4/4 | 0/4 | 0/2 · 2/2 | 30 | 0 |

The two seed outcomes varied widely. Both candidate reserve meals began on tick 1 and used the opening berries. The candidate's four episode mean callback latencies ranged from 46 to 354 µs under shared CPU load. The tiny reward difference from forage-2 does not establish better resource acquisition, navigation or survival. The candidate remains experimental. The next study needs longer episodes, more seeds, and resource encounters frequent enough to observe successful acquisition in an empty-inventory cohort.

[Per-episode results](performance/h1/survival-study.json)

Reloading the checksummed candidate with `eval` reproduced all 12 recorded episode outcomes. Timing fields were excluded from the comparison.
