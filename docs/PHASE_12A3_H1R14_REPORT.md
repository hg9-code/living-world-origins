# Phase 12A.3-H1R.14

Baseline is H1R.13 commit `2152e9b`. Its frozen student matched 92.01% of teacher-visited labels, completed 0/9 R1 tasks, and never proposed STOP in its self-controlled R1 runs. This phase introduces a local compass and collects teacher labels on states reached by the student during authoritative natural11 episodes.

- [Compass geometry and HMM](NPC_NAVIGATION_COMPASS.md)
- [Training, recovery collection and checkpoints](NPC_DAGGER_TRAINING.md)
- [Confusion matrix conventions](NPC_ACTION_CONFUSION_MATRIX.md)
- [Frozen evaluation and gates](NPC_H1R14_EVALUATION.md)

The experiment is headless and isolated from the live NPC policy, authority and checkpoint schemas. No experimental policy has been deployed. Physical Ethernet, Wi-Fi and mixed LAN/WLAN are NOT TESTED.
