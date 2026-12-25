# Phase 12A.3-H1R.4 movement learning

Based on H1R.3 commit `2a6e4b6`, the head of PR #40. The exact baseline passed the Node 20.19.2 and 22 validation jobs, Dedicated Host, and browser P2P CI. [Baseline run](https://github.com/hg9-code/living-world-origins/actions/runs/51728570185)

[Action diagnostics](NPC_MOVEMENT_DIAGNOSTICS.md) · [Progressive learning](NPC_PROGRESSIVE_LEARNING.md) · [Evaluation](NPC_MOVEMENT_EVALUATION.md)

The motor experiment is opt-in and runs against the existing host engine without rendering. Training does not publish a model or change P2P messages, world rules, authority epochs, resources, reserve budgets or live checkpoints.

Physical Ethernet, Wi-Fi and mixed links are NOT TESTED. [Physical LAN/WLAN validation protocol](LAN_WLAN_PHYSICAL_VALIDATION.md)

## Runtime verification notes

The public Pages route and deployed JavaScript entry returned HTTP 200 over the verified command-line HTTPS path. The deployment is main commit `c580a94`. The local Chromium runner could not verify the public site's certificate chain and the public WebGL check stopped there. The separate CI browser suite runs the branch's Pages-base production preview, including real software WebGL, worker startup and checkpoint recovery. [Public deployment](https://github.com/hg9-code/living-world-origins/actions/runs/51693157638)

The first local baseline ecology-host run failed because port 18975 was already in use. Its exact-commit Dedicated Host CI job passed. A local branch host run passed transfer/recovery checks but the security subprocess returned a null exit status where 1 was expected. Local branch ecology-host, P2P unit/relay and asset validation commands passed. The CI and final local results are reported separately.

## Default run profile

Measured on an AMD EPYC 9V74 Cloud executor with a two-CPU quota, Node 24.22.3 and concurrent validation workloads. The 240 default training ticks took 34.19 s inside episode loops, equivalent to 7.02 ticks/s and 52.64 episodes/min. Including seed construction, gate rollouts and writes, the instrumented windows totalled 226.83 s, or 7.94 training episodes/min. Those windows used 157.59 CPU seconds and peaked at about 526 MiB process RSS. Selected-actor averages were 330 µs for move validation, 7.2 µs for spherical integration and 202 µs for proposal inference. Training incurred 0.1081 positive normalized energy loss over 20.9 m, or 0.00517 per metre including stationary action costs.

H1R.3 recorded 7.38 training ticks/s in its episode loops and a 196 µs mean candidate proposal during evaluation. The different tasks and concurrent load prevent interpreting this comparison as a pure change in engine throughput. Matched policy timings are reported in the held-out comparison.
