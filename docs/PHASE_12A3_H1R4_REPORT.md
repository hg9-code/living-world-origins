# Phase 12A.3-H1R.4 movement learning

Based on H1R.3 commit `2a6e4b6`, the head of PR #40. The exact baseline passed the Node 20.19.2 and 22 validation jobs, Dedicated Host, and browser P2P CI. [Baseline run](https://github.com/hg9-code/living-world-origins/actions/runs/51728570185)

[Action diagnostics](NPC_MOVEMENT_DIAGNOSTICS.md) · [Progressive learning](NPC_PROGRESSIVE_LEARNING.md) · [Evaluation](NPC_MOVEMENT_EVALUATION.md)

The motor experiment is opt-in and runs against the existing host engine without rendering. Training does not publish a model or change P2P messages, world rules, authority epochs, resources, reserve budgets or live checkpoints.

Physical Ethernet, Wi-Fi and mixed links are NOT TESTED. [Physical LAN/WLAN validation protocol](LAN_WLAN_PHYSICAL_VALIDATION.md)
