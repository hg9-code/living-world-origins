# Headless RL evaluation

The study uses disjoint training and evaluation seeds. On each held-out seed, run the pinned forage-2 controller, pinned Q1 policy and frozen residual Q candidate with identical initial settings. Repeat with and without two initial berries in conserved inventory. No carried water is configured. Evaluation covers short survival windows, which can hide longer-term deterioration and rare resource encounters.

The machine-readable report includes every episode's reward, survival, final health, rejected moves, loop ticks, first successful drink and meal, successful harvests, initial berries consumed before first harvest, inference time and elapsed time. A null first-event tick is right censored at the episode horizon. Drinking measures acquisition, and the reserve metric is a lower bound. These metrics exclude any assumption that a visual cue reveals nutritional properties. Inference time measures the policy callback and excludes simulation, network and rendering. The pinned forage-2 callback uses a precomputed baseline decision, so its callback time cannot be used to compare the full inference cost across all arms.

See [Phase 12A.3-H1 results](PHASE_12A3_H1_REPORT.md).
