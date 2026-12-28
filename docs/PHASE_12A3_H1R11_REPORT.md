# Phase 12A.3-H1R.11 action collapse recovery

Based on verified H1R.10 commit 130ec6d. [Baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/52304821494)

[Collapse diagnosis](NPC_ACTION_COLLAPSE_DIAGNOSTICS.md) · [Exploration variants](NPC_BALANCED_EXPLORATION.md) · [Evaluation](NPC_H1R11_EVALUATION.md) · [Performance](NPC_H1R11_PERFORMANCE.md)

The headless experiment retains natural11 authoritative terrain, action validation and energy accounting. The browser runtime and live P2P wire formats are unchanged. Physical LAN and WLAN are NOT TESTED. No experimental policy was deployed.

The frozen H1R.10 diagnosis reproduced 40 accepted right turns and zero displacement in each of two authoritative scenarios. The matched study completed 60 headless episodes, updated all ten neural models, resumed from an exact 20-episode prefix and rejected an altered checkpoint. R1 validation reached 0/2 at each check, which kept later training locked. The separate frozen transfer suite measures generalization without unlocking stages.

**FAIL — Reliable action recovery and curriculum gates.** The aligned HMM replaced right-turn collapse with blocked forward actions. Neither aligned arm completed R1, R2 or O3 on the frozen evaluation. The evaluation retained 4/4 results for the inherited turn-and-walk motor policy. No advanced training or promotion occurred.

**Verification.** Local typecheck, production build, asset checks, P2P protocol/relay, dedicated host and ecology-host passed. The code commit passed 386/386 on both Node versions and 19/19 production-preview Chromium P2P cases, including worker and checkpoint recovery. A later run on the same runtime code initially passed 18/19 with a two-voter readmission timeout. The public Pages P2P route returned HTTP 200. The code and candidate policies were not deployed. [Code CI](https://github.com/hg9-code/living-world-origins/actions/runs/52323127310)

The default local H1R.10 baseline suite passed 380/381, with an inherited terrain reference test exceeding its timeout. The exact baseline CI passed. The default timeout and source remained unchanged.

The baseline terrain file passed 13/13 when rerun with one worker and the default timeout.
