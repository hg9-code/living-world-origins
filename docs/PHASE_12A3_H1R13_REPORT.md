# Phase 12A.3-H1R.13 policy distillation

Based on verified H1R.12 commit 5f6ab83. [Baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/52356938191)

[Teacher audit](NPC_TEACHER_AUDIT.md) · [Demonstration dataset](NPC_DISTILLATION_DATASET.md) · [Behaviour cloning](NPC_BEHAVIOUR_CLONING.md) · [Frozen evaluation](NPC_H1R13_EVALUATION.md)

The experimental modules are isolated from the live browser policy, natural11 authority and P2P protocol. Physical Ethernet, Wi-Fi and mixed LAN/WLAN are NOT TESTED. No experimental policy is deployed.

## Experiment implementation

The offline TypeScript policy contracts validate schema tags, action order, feature width and supplied belief normalization. The natural11 rollouts use the original motor validator and record decisions before execution and outcomes afterward. The checkpoint binds the recorded corpus to the teacher audit and H1R.12 model. Runtime student inference uses local sensory, HMM and private memory features directly and requires no predictor.

The code was validated on GitHub Actions with Node 20.19.2 and 22. Local typecheck, production build, P2P protocol and relay suite, Dedicated Host, ecology host and asset validation completed successfully. The public Pages P2P URL returned HTTP 200. The feature branch uses the repository's existing production build and routing. Browser rendering and recovery evidence comes from Chromium CI runs.

## Decision

The experiment pipeline and teacher audit passed. The student matched 92.01% of held-out teacher labels and completed 0/9 R1 tasks. The affordance teacher completed 8/9 and the previous combined DDQN completed 0/9. On the new seed 101 the teacher completed 3/3 and the student completed 0/3. The student completed 0/7 in each frozen R2 and O3 transfer measure. R2 and O3 training are BLOCKED by R1. No RL fine-tuning was run.

The corpus is limited to open fixtures on two training worlds, with 120 STOP labels and no REST labels among 192 training transitions. A future test would collect local recovery demonstrations from states visited after student errors and evaluate a predeclared curriculum on distinct terrain groups. The present evidence supports retaining the existing live policy.

Baseline local Vitest passed 390 tests. Both feature Node CI validation jobs passed. The first multi-browser CI attempt passed worker isolation, NPC and wildlife frame consistency, checkpoint repair and the no-fork audit. The two-voter pause and all-peer restart scenarios failed when the harness could not obtain a primary handle. The P2P retry passed, including two-voter fencing and all-peer restart. [CI run](https://github.com/hg9-code/living-world-origins/actions/runs/52363661033)
