# Phase 12A.3-H1R.12 action-conditioned affordance

Based on verified H1R.11 commit 1cc8a62. [Baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/52325806817)

[Model and calibration](NPC_AFFORDANCE_MODEL.md) · [Predictive navigation](NPC_PREDICTIVE_NAVIGATION.md) · [Evaluation](NPC_H1R12_EVALUATION.md) · [Performance](NPC_H1R12_PERFORMANCE.md)

The experiment preserves authoritative natural11 motor validation and the live browser, checkpoint and P2P protocols. The new models and commands are headless and experimental. Physical Ethernet, Wi-Fi and mixed network testing is NOT TESTED.

**PASS — Predictor and calibration.** Both held-out worlds passed the preregistered acceptance, blockage, displacement and heading limits. The local obstruction probe also matched every blockage label, so the perfect binary accuracy on these fixtures does not establish added predictive information. The predictor and DDQN checkpoints resumed, and a modified checkpoint was rejected. Frozen evaluation reproduced one complete 40-tick trial.

**FAIL — Learned R1, R2 and O3 completion.** The combined HMM + DDQN + affordance arm scored 0/2, 0/8 and 0/8 respectively. The affordance-only scorer scored 2/2, 1/8 and 1/8. The inherited motor benchmark passed 4/4. **BLOCKED — R2/O3 training and promotion.** Later results came from frozen transfer, with no policy deployed.

**Verification.** The local feature suite passed 390/390, as did both Node versions in CI. Typecheck, production build, assets, P2P protocol, dedicated host and ecology-host passed. Chromium P2P passed 19/19 including worker isolation and checkpoint repair. The public Pages P2P route returned HTTP 200; rendering was exercised in the CI production preview. The local baseline suite had one inherited embodiment test exceed the default timeout. [Code CI](https://github.com/hg9-code/living-world-origins/actions/runs/52329328065)
