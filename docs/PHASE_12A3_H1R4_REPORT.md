# Phase 12A.3-H1R.4 movement learning

Based on H1R.3 commit `2a6e4b6`, the head of PR #40. The exact baseline passed the Node 20.19.2 and 22 validation jobs, Dedicated Host, and browser P2P CI. [Baseline run](https://github.com/hg9-code/living-world-origins/actions/runs/51728570185)

[Action diagnostics](NPC_MOVEMENT_DIAGNOSTICS.md) · [Progressive learning](NPC_PROGRESSIVE_LEARNING.md) · [Evaluation](NPC_MOVEMENT_EVALUATION.md)

The motor experiment is opt-in and runs against the existing host engine without rendering. Training does not publish a model or change P2P messages, world rules, authority epochs, resources, reserve budgets or live checkpoints.

Physical Ethernet, Wi-Fi and mixed links are NOT TESTED. [Physical LAN/WLAN validation protocol](LAN_WLAN_PHYSICAL_VALIDATION.md)

## Runtime verification notes

The public Pages route and deployed JavaScript entry returned HTTP 200 over the verified command-line HTTPS path. The deployment is main commit `c580a94`. The local Chromium runner could not verify the public site's certificate chain and the public WebGL check stopped there. The separate CI browser suite runs the branch's Pages-base production preview, including real software WebGL, worker startup and checkpoint recovery. [Public deployment](https://github.com/hg9-code/living-world-origins/actions/runs/51693157638)

The first local baseline ecology-host run failed because port 18975 was already in use. Its exact-commit Dedicated Host CI job and the isolated local retry on port 19350 passed. A local branch host run passed transfer/recovery checks but the security subprocess returned a null exit status where 1 was expected. The isolated branch host retry passed on port 19330. Local branch ecology-host, P2P unit/relay and asset validation commands passed. The CI and final local results are reported separately.

## Default run profile

Measured on an AMD EPYC 9V74 Cloud executor with a two-CPU quota, Node 24.22.3 and concurrent validation workloads. The 240 default training ticks took 34.19 s inside episode loops, equivalent to 7.02 ticks/s and 52.64 episodes/min. Including seed construction, gate rollouts and writes, the instrumented windows totalled 226.83 s, or 7.94 training episodes/min. Those windows used 157.60 CPU seconds and peaked at about 526 MiB process RSS. Selected-actor averages were 330 µs for move validation, 7.2 µs for spherical integration and 202 µs for proposal inference. Training incurred 0.1081 positive normalized energy loss over 20.9 m, or 0.00517 per metre including stationary action costs.

H1R.3 recorded 7.38 training ticks/s in its episode loops and a 196 µs mean candidate proposal during evaluation. The different tasks and concurrent load prevent interpreting this comparison as a pure change in engine throughput. Matched policy timings are reported in the held-out comparison.

The [feature CI run on `f8b1066`](https://github.com/hg9-code/living-world-origins/actions/runs/51740327605) passed all four jobs. Node 22 ran 361 tests across 42 files. The P2P production-preview suite passed 19/19 scenarios. Observer and primary agreed on 11 NPCs and 29 wildlife at the compared committed tick. The observer rendered in SwiftShader at a sampled 1.45 FPS. Checkpoint repair succeeded and the audit found no committed fork or duplicate primary across 395 audited sequences. This is one controlled browser runner. [P2P run](https://github.com/hg9-code/living-world-origins/actions/runs/51740327605/job/159949485747)

The corridor run profiled 240 ticks in 15.04 s of episode loops (15.95 ticks/s), with about 512 MiB peak RSS and 80.36 CPU seconds over 101.09 s for the recorded training window. The selected-actor mean validation, spherical integration and inference times were 294, 4.1 and 68.2 µs. It accepted 231 of 240 proposals, moved 15.3 m, and logged nine blocked movement attempts. The run covered two exercises, so its throughput and outcome rates are descriptive.

| Area | Status | Evidence |
| --- | --- | --- |
| Stage 0 physics, walking and turning | PASS | 23 scripted ticks produced their expected committed movement or explicit rejection on four real terrain starts. |
| Walking gate | PASS on bounded corridor | 4/4. The default single-step clearance fixture stayed at 3/4. |
| Turn-and-walk gate | PARTIAL | 3/4 on the engineering cohort, below the 90% gate. |
| Obstacle learning, exploration and survival skills | BLOCKED | The turn gate remained closed. Collision and shoreline rejection were exercised in Stage 0. |
| Experimental checkpoints | PASS | Exact history preserved on resume. Modified checkpoint content failed checksum validation. |
| Physical LAN/WLAN | NOT TESTED | No physical peer devices available in the Cloud executor. |

The redundant local baseline suite was stopped while still running after the exact H1R.3 CI run had verified the baseline. The reported baseline pass comes from that CI run. The two frozen held-out studies completed 60 episodes total. H1R.4 walked in all four default tasks and matched the scripted control in all four corridor turn-and-walk tasks. The 3/4 turn result on the separate gate cohort remains the advancement decision. [Full comparisons](NPC_MOVEMENT_EVALUATION.md)

The [`6ec16d8` runtime validation](https://github.com/hg9-code/living-world-origins/actions/runs/51740565870) also passed all four jobs, including all 19 P2P browser cases and 389 audited committed sequences. The subsequent [`fcce7db` code run](https://github.com/hg9-code/living-world-origins/actions/runs/51741028902) passed Node 20.19.2 and 22 validation, production build, assets and Dedicated Host. The corridor change affected the isolated training scripts and fixture modules.
