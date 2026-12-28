# Phase 12A.3-H1R.14

Baseline is H1R.13 commit `2152e9b`. Its frozen student matched 92.01% of teacher-visited labels, completed 0/9 R1 tasks, and never proposed STOP in its self-controlled R1 runs. This phase introduces a local compass and collects teacher labels on states reached by the student during authoritative natural11 episodes.

- [Compass geometry and HMM](NPC_NAVIGATION_COMPASS.md)
- [Training, recovery collection and checkpoints](NPC_DAGGER_TRAINING.md)
- [Confusion matrix conventions](NPC_ACTION_CONFUSION_MATRIX.md)
- [Frozen evaluation and gates](NPC_H1R14_EVALUATION.md)

The experiment is headless and isolated from the live NPC policy, authority and checkpoint schemas. No experimental policy has been deployed. Physical Ethernet, Wi-Fi and mixed LAN/WLAN are NOT TESTED.

## Results and decision

The compass and HMM adapter, student-control labeling, replay, confusion diagnostics and versioned affordance fit passed the implemented checks. Both DAgger iterations reproduced model parameters, optimizer velocity and early-stopping history from saved data. A modified iteration artifact was rejected. The pinned turn-and-walk policy scored 4/4.

R1 results were 0/9 for H1R.8 and H1R.13 BC, 8/9 for the teacher, 1/9 for compass balanced BC, 3/9 for unweighted DAgger and 5/9 for balanced DAgger. R1 failed the 90% gate. R2 and O3 are BLOCKED. The executed recovery curriculum covered wrong turns, repeated turning, unnecessary stopping and cue recall/return within R1. It supplied no blocked-walk or dead-end recovery training examples. Held-out evaluation used three worlds excluded from model fitting, all previously used for H1R.13 evaluation. Broader generalization remains unverified.

Local typecheck, production build, Dedicated Host, ecology host, P2P protocol and relay tests, and asset validation passed. The public GitHub Pages P2P URL returned HTTP 200. Browser rendering, worker startup and checkpoint restore use the Chromium CI suite. [Coding revision CI](https://github.com/hg9-code/living-world-origins/actions/runs/52371291130)
