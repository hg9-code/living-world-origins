# Phase 12A.3-H1R.5 turning and obstacle learning

This phase is stacked on PR #41 at `b9a82a9`. [Exact H1R.4 baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/51742033989) passed all four jobs. A preceding H1R.4 corridor commit had observer and replica timeouts on a separate P2P run. These earlier failures are recorded independently of the passing baseline. [Earlier browser run](https://github.com/hg9-code/living-world-origins/actions/runs/51741028902)

[Turn diagnostics](NPC_TURNING_DIAGNOSTICS.md) · [Obstacle curriculum](NPC_OBSTACLE_LEARNING.md) · [Terrain comparison](NPC_TERRAIN_GENERALISATION.md)

All experimental policy logic runs headlessly through the authoritative natural11 engine. The live policy loader, P2P protocol, world checkpoint schema, and Pages deployment are unchanged. Physical Ethernet, Wi-Fi and mixed links are NOT TESTED in the Cloud environment.
