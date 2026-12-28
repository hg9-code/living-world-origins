# Phase 12A.3-H1R.7 goal navigation

Based on H1R.6 PR #43 at `a21965d`. [Exact baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/52196312199) passed all four jobs.

[Goal sensing and root cause](NPC_GOAL_DIRECTED_NAVIGATION.md) · [Private memory](NPC_COGNITIVE_SPATIAL_MEMORY.md) · [Frozen evaluation](NPC_H1R7_EVALUATION.md)

The headless experiment reuses the natural11 host and its motor checks. No policy is published by the training commands. The Pages deployment and live P2P authority and replication remain intact. Physical Ethernet, Wi-Fi and mixed links are NOT TESTED.

## Training and recovery

Forty-eight episodes were attempted and 45 ran. Three attempts at the same O3-B combination exhausted fixture search. The experiment committed 1,800 ticks and 1,800 nonzero TD updates, with 252 visited Q rows and 384 nonzero weights. Each trained arm contributed 600 ticks and attempted every motor action. The full arm used 111 visible and 232 remembered cue ticks. Across all arms, the NPC moved 134.4 m, with 19 blocked attempts and 147 revisiting steps. These are training outcomes across G1–G6, not the held-out gate.

The two atomic checkpoint sessions preserved the first 12 records exactly. A modified checkpoint was rejected before evaluation. The actor-bound episode test serializes, restores and replays physical state and private cue memory. A regression on signed zero in the centered marker bearing was corrected and the focused tests passed.

Measured training episode loops took 91.69 s, giving 19.63 ticks/s. The recorded windows took 196.16 s wall time, about 14.68 attempts/min or 13.76 runnable episodes/min. The processes used 174.50 CPU seconds and peaked at roughly 541 MiB RSS. Per training tick, proposal path averaged 86.6 µs; sensor and memory processing averaged 100.7 and 9.1 µs; movement validation and spherical integration averaged 96.7 and 3.2 µs. These windows include different exercises and setup from H1R.6. Matched frozen proposal latency is recorded separately.

## Decision and validation

- **PASS** Bounded experimental goal sensing, private memory decay and actor-bound episode replay.
- **PASS** Headless training, resume, frozen ablation and the inherited 4/4 turn-and-walk gate.
- **FAIL** O3 completion. All four arms scored 0/8 planned and 0/6 runnable. Goal cues helped one simple angled case in the cue-only arm. The full arm's recall did not produce an O3 completion and it had more blocked steps than H1R.6.
- **BLOCKED** Levels 4–6 and autonomous exploration. The held-out O3 threshold remains 75%.
- **PASS** [Feature CI](https://github.com/hg9-code/living-world-origins/actions/runs/52199692857) passed both Node validation jobs, 369 tests, builds, assets, Dedicated Host and 19/19 browser P2P scenarios. The browser audit covered 386 committed sequences without a fork, observed 11 NPCs and 29 wildlife on the matched frame, and exercised recovery. That run precedes the evaluation-only minimum-distance guard, which leaves shared runtime and the measured outcomes intact.
- **PASS** The public Pages P2P route returned HTTP 200. The [published deployment](https://github.com/hg9-code/living-world-origins/actions/runs/51693157638) remains on main.
- **NOT TESTED** Physical LAN/WLAN.

[Initial profile](performance/h1r7/profile-12.json) · [Resumed profile](performance/h1r7/profile-48.json)
