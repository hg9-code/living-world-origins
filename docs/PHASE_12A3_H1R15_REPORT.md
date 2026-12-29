# Phase 12A.3-H1R.15

The study starts from H1R.14 commit `7a55982`. The fresh cohort was committed in `c9388d7` before fitting. It uses seeds absent as standalone values in the prior tracked navigation sources and evidence, and keeps the same cohort when a world fails habitat or fixture validation.

- [H1R.14 failure replay](NPC_R1_FAILURE_ANALYSIS.md)
- [Recovery fixtures](NPC_RECOVERY_CURRICULUM.md)
- [DAgger collection and checkpoints](NPC_DAGGER_RECOVERY_TRAINING.md)
- [Fresh evaluation](NPC_H1R15_EVALUATION.md)

The experiment remains isolated from live NPC authority and browser checkpoints. Physical Ethernet, Wi-Fi and mixed LAN/WLAN are NOT TESTED.

## Verification

The exact H1R.14 baseline passed its Node and Chromium jobs. H1R.15 revision `5f4ab5e` passed 401 tests on each of Node 20.19.2 and 22, plus Dedicated Host and Chromium P2P. Chromium checked natural11 NPC and wildlife observer consistency, training-worker isolation, checkpoint repair and no committed fork. The public Pages P2P endpoint returned HTTP 200. That response covers the deployed route, while rendering and recovery evidence comes from CI. [H1R.14 baseline](https://github.com/hg9-code/living-world-origins/actions/runs/52371745440) · [H1R.15 CI](https://github.com/hg9-code/living-world-origins/actions/runs/52430752578)

The concurrent local baseline run flagged the terrain-worker reference-byte case. Its isolated retry with `--testTimeout=30000` passed. The baseline CI passed without that override.

## Decision

The combined recovery candidate completed 2/14 fresh R1 cases versus 10/14 for the archived H1R.14 student and 14/14 for the teacher. Coverage passed with five valid worlds. Four preflight exclusions remain in the original 18-layout cohort. R1 failed the 90% policy threshold, so R2 and O3 training remained blocked.

The blocked-only fit showed local recovery gains on the small world-83 cohort but fell to 3/14 on fresh R1. The combined fit spent 82.14% of fresh R1 ticks proposing STOP. No H1R.15 student qualifies for promotion. The replay and checkpoint refit checks passed, including 4/4 pinned turn-and-walk checks. The compact checkpoint is about 1.1 MiB and contains the exact demonstration rows and optimizer state. [Full measured comparison](NPC_H1R15_EVALUATION.md)
