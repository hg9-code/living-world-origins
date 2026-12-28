# Phase 12A.3-H1R.8 multi-step navigation

Based on PR #44 at `124d412`. [Exact baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/52200535070) passed its four jobs.

[Replay schema and viewer](NPC_O3_REPLAY_SCHEMA.md) · [Baseline diagnosis](NPC_O3_FAILURE_ANALYSIS.md) · [Reward findings](NPC_O3_REWARD_DIAGNOSTICS.md) · [Learning](NPC_MULTISTEP_LEARNING.md) · [Evaluation](NPC_H1R8_EVALUATION.md)

This experimental branch reuses natural11 movement and leaves live policy publication, P2P authority, and Pages deployment untouched. Physical Ethernet, Wi-Fi and mixed links are NOT TESTED.

## Experimental evidence

The frozen-policy replay reproduced 240 authoritative ticks. Two of six playable engineering cases completed, two passed both obstacle milestones before wandering away, one repeatedly tried a blocked action, and one made no useful progress past the first obstacle. Two other layouts exhausted fixture search. This engineering cohort was used for diagnosis, with separate frozen evaluation on seeds 5 and 19.

Training was resumed from 16 to 48 planned episodes. Of the 48, 44 ran and produced 1,760 TD updates. The first 16 records matched exactly after resumption. See the [training profile](performance/h1r8/profile-16.json) and [resumed profile](performance/h1r8/profile-48.json). Their combined wall time was 295.95 s, approximately 5.95 ticks/s and 8.92 runnable episodes/min including fixture search. Process CPU time totaled 206.11 s and peak RSS was 551,516 KiB. The logs use the same host and settings across arms. No causal speed comparison to H1R.7 is available for the full training processes.

## Runtime checks

The Node 24 local run passed typecheck, production build, P2P protocol/relay tests, dedicated-host tests and asset validation. Local ecology-host hit a coordinator heartbeat timeout during the parallel run and passed on an isolated rerun. The dedicated-host CI job on the code commit independently passed the host, host CLI and ecology-host commands. [Code validation](https://github.com/hg9-code/living-world-origins/actions/runs/52240819691)

The public GitHub Pages `?p2p` route returned HTTP 200. The browser replay viewer was tested locally in Chromium. Automated multi-browser P2P uses one runner and cannot validate physical Ethernet, WLAN or mixed links. The experiment was not used to publish a new live policy.

The [last successful Pages deployment](https://github.com/hg9-code/living-world-origins/actions/runs/51693157638) was from `main`, commit `c580a94`. HTTP availability alone does not verify all renderer and worker behavior on that public deployment. H1R.8 was tested using local/CI builds.

All four jobs passed on code commit `2bdc130`. Node 20.19.2 and 22 each passed 373 tests in 47 files and built the production app. The P2P job passed 23 protocol and consensus tests and 19/19 browser scenarios, including natural11 NPC/wildlife consistency, primary crash and checkpoint repair. The local ecology-host rerun also passed. [GitHub Actions evidence](https://github.com/hg9-code/living-world-origins/actions/runs/52240819691)

## Curriculum decision

**FAIL — O3.** The combined arm reached 1/8 planned cases (12.5%) and 1/6 runnable cases. State-only tied the count on a different layout. H1R.6, H1R.7, reward-only and memory-only reached 0/8. The inherited turn-and-walk check passed 4/4. **BLOCKED — M5–M8 and advanced obstacle/exploration training.** The release gate remains 75%, and these experimental checkpoints remain outside live inference. The [evaluation report](NPC_H1R8_EVALUATION.md) contains matched ablations, sample uncertainty and timing comparisons.
