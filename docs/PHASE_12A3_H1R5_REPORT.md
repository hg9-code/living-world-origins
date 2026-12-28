# Phase 12A.3-H1R.5 turning and obstacle learning

This phase is stacked on PR #41 at `b9a82a9`. [Exact H1R.4 baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/51742033989) passed all four jobs. A preceding H1R.4 corridor commit had observer and replica timeouts on a separate P2P run. These earlier failures are recorded independently of the passing baseline. [Earlier browser run](https://github.com/hg9-code/living-world-origins/actions/runs/51741028902)

[Turn diagnostics](NPC_TURNING_DIAGNOSTICS.md) · [Obstacle curriculum](NPC_OBSTACLE_LEARNING.md) · [Terrain comparison](NPC_TERRAIN_GENERALISATION.md)

All experimental policy logic runs headlessly through the authoritative natural11 engine. The live policy loader, P2P protocol, world checkpoint schema, and Pages deployment are unchanged. Physical Ethernet, Wi-Fi and mixed links are NOT TESTED in the Cloud environment.

## Training and gate results

The first six episodes ended at 2/4 on the original turn gate. After checkpoint resume the next six produced 4/4, opening obstacle training. Level 1 initially went 0/4, then reached 4/4 on paired rock/tree cases. Level 2 reached 3/4, including the slope transfer on seed 73. Seed 11 had no matching O5 fixture in its bounded search. All four level-3 engineering cases and six attempted training episodes lacked a verifiable O3 start. No O3 transitions were collected and levels 4–6 remain locked. This is a fixture-coverage blocker, with no evidence about policy performance at level 3.

Across the two checkpoint sessions there were 36 attempted episodes, 30 runnable episodes, 240 authoritative ticks and 240 nonzero TD updates. The model retained 59 nonzero weights. Turn training moved 4.6 m across 96 ticks. Obstacle training moved 6.7 m across 144 ticks, with six blocked movements. Both sessions used the same recorded exploration schedule and the second retained the first six episode records and the failed initial gate.

## Training profile

The episode loops took 15.08 s (15.91 ticks/s). The two measured training windows took 119.58 s including gates and any world setup inside those windows (18.06 attempts/min; 15.05 runnable episodes/min). The initial scripted checks and forensic replay preceded these windows. Process CPU time was 98.11 s and peak RSS was about 448 MiB. Mean validation, spherical integration and proposal-path latency per training tick were 57.3, 4.8 and 53.3 µs. The proposal path includes Q lookup and updates during training. H1R.4's corridor run recorded 15.95 ticks/s and about 512 MiB peak RSS under a different workload. The measurements describe these runs and do not establish a runtime speedup.

## Delivery status

- **PASS** Original turn gate at 4/4, with 4/4 at each angle on held-out terrain. The scripted transport checks passed 23 ticks.
- **PARTIAL** Obstacle recovery reached 7/8 on the two runnable held-out levels. O3 was **BLOCKED** by fixture generation. Levels 4–6 and exploration stayed locked. A follow-up fixture search can test pairs separated along alternate approaches instead of requiring simultaneous near-field contacts.
- **PASS** All seven baseline commands passed locally. Node 20 and 22 validation, production build, assets, Dedicated Host and browser P2P passed on the [feature CI run](https://github.com/hg9-code/living-world-origins/actions/runs/51744283647). The browser job uses the production-preview route and includes rendered observer consistency, workers and checkpoint recovery.
- **PASS** Public GitHub Pages returned HTTP 200 for the P2P route. The [deployment](https://github.com/hg9-code/living-world-origins/actions/runs/51693157638) remains on main. Physical networking is **NOT TESTED**.

[Training profile, initial](performance/h1r5/training-performance-6.json) · [Training profile, resumed](performance/h1r5/training-performance-36.json)
