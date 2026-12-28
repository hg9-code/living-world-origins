# Phase 12A.3-H1R.10 probabilistic navigation

Based on verified H1R.9 at a4b01bf. [Baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/52266395739)

[HMM model](NPC_HMM_BELIEF_MODEL.md) · [Double DQN and checkpoints](NPC_DOUBLE_DQN_TRAINING.md) · [Evaluation](NPC_H1R10_EVALUATION.md) · [Performance](NPC_H1R10_PERFORMANCE.md)

The existing headless natural11 environment remains authoritative. The browser, P2P protocol, live checkpoint schemas and worker startup paths remain as before. Physical Ethernet, Wi-Fi and mixed LAN/WLAN are NOT TESTED.

H1R.9's combined controller spent 101 of 120 motor ticks resting in its primary cohort and 255 of 320 in its supplemental cohort. H1R.10 therefore tests a flat motor value function, temporal belief and a local unnecessary-idling cost independently of the hierarchy. The experiment measures completion separately from raw reward, weight changes and cue reacquisition.

## Learning and checkpoint status

The final 26-feature experiment ran 1,920 ticks. It resumed exactly at the episode-16 history boundary, and a modified checkpoint was rejected. An interrupted earlier 24-feature development attempt was excluded from the reported results. Neural weights and HMM parameters changed. The HMM + DDQN candidate still failed both visible-goal validation worlds at all three checkpoints. R2 and O3 were evaluated on frozen policies while their training stages remained locked.

## Verification

Local typecheck, production build, asset validation, P2P protocol and relay, dedicated host and ecology-host passed. The implementation with strict R2 arrival ordering passed all four CI jobs, including both supported Node versions and Chromium multi-browser natural11. The browser scenarios cover matching NPC and wildlife frames, worker isolation, host failover and checkpoint repair. The public GitHub Pages P2P route returned HTTP 200. Rendering and worker behavior were checked on CI's production preview. The feature branch and policy artifacts have not been deployed. [Code CI](https://github.com/hg9-code/living-world-origins/actions/runs/52303402965)

**FAIL — R1, R2 completion and O3 for the full model.** R1 held-out curriculum validation stayed at 0/2. Under the separate frozen evaluation, HMM + DDQN scored 0/8 on R2 and O3 despite reacquiring the cue in all eight layouts. It turned right throughout. Plain Double DQN scored 1/8 on each task, below frozen H1R.8 at 5/8 R2 and 4/8 O3. **BLOCKED — Dedicated R2, O3 and advanced training.** No candidate was promoted. The inherited turning benchmark passed 4/4.

The local H1R.9 baseline ran all requested commands. Its full suite passed 376/378, with inherited terrain and embodiment tests both exceeding the five-second timeout on this host. The exact H1R.9 baseline CI passed. No test sources or default timeouts were modified.

The two baseline files passed 18/18 when rerun with one Vitest worker and the default timeout. The final code CI passed 381/381 tests on Node 20.19.2 and Node 22 and 19/19 Chromium P2P scenarios.
