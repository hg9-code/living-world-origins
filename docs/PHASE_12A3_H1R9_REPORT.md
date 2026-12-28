# Phase 12A.3-H1R.9 goal recovery

H1R.9 branches from verified H1R.8 (`b552ae5`). The baseline passed all four jobs, including Node 20 and 22 validation, dedicated-host and multi-browser P2P. [Baseline checks](https://github.com/hg9-code/living-world-origins/actions/runs/52242282342)

[Root-cause evidence](NPC_GOAL_RECOVERY.md) · [Local temporal controller](NPC_HIERARCHICAL_NAVIGATION.md) · [Training and evaluation](NPC_H1R9_EVALUATION.md)

The experiment uses the natural11 authoritative movement, collision and spherical integration path. Policy inputs contain relative observations and private feedback. Browser authority, P2P wire protocol and live checkpoint schemas remain unchanged. No experimental checkpoint has been deployed. Physical Ethernet, WLAN and mixed LAN/WLAN remain NOT TESTED.

## Verification

Local typecheck, asset validation, P2P protocol/relay tests, production build, host and ecology-host passed. The exact implementation at `65d9cf2` passed both Node validation jobs, the dedicated-host job and Chromium multi-browser natural11 P2P including worker isolation and checkpoint recovery. Public Pages returned HTTP 200 for the P2P route. Browser rendering and checkpoint scenarios were exercised on CI's production preview. Public route availability is the extent of the deployed Pages check. [H1R.9 CI](https://github.com/hg9-code/living-world-origins/actions/runs/52263931494)

A tampered training checkpoint was rejected before evaluation. The resumed checkpoint retained the first 12 episode records without modification. **PASS — R1 (2/2). FAIL — R2 (0/2 after both checkpoints). BLOCKED — R3–R7 training.** Frozen O3 transfer evaluation uses a separate cohort and can run without advancing training.

The local H1R.8 suite passed 372 of 373 tests with the default timeout. Its inherited hierarchical geometry-release test exceeded five seconds on this host, including an isolated retry. A diagnostic rerun of the file passed 5/5 with a 20-second timeout. Test sources and the default timeout were left intact. The verified H1R.8 baseline CI passed with the default configuration. H1R.9's first complete CI also passed 378/378 tests on both supported Node versions and 19/19 Chromium P2P scenarios.

**FAIL — O3 (0/8 planned and 0/3 runnable for every H1R.9 arm).** Frozen H1R.8 reached 2/8 planned and 2/3 runnable. Five primary cases were unavailable, including four due to an invalid founder habitat. **PASS — inherited turn-and-walk (4/4) and one frozen deterministic H1R.9 repeat.** Both hierarchical arms spent 101 of 120 ticks resting in primary evaluation. No H1R.9 arm achieved a near-goal stop in the primary cohort. The measured failure warrants a future experiment targeting skill initiation and off-goal idling with independent seeds.

Supplemental seeds 53 and 67 produced eight valid layouts. With the same checkpoint, H1R.8 reached 4/8, recovery-only 1/8 and both hierarchical arms 0/8. Combined rested on 255/320 ticks, confirming the primary cohort's idling pattern. The supplemental cohort is diagnostic and cannot override the primary gate or advance training.
