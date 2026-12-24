# Phase 12A.3-H1 verification

This change starts from main commit `755cba8`, which includes the browser P2P host from PR #36. The headless experiment reuses the same planetary engine as the existing host. The checkout's world registry ends at `natural9`. Compatibility with `natural10` or `natural11` requires a revision containing those models.

| Area | Status | Evidence and scope |
| --- | --- | --- |
| Headless learning | PASS | Real planetary ticks, a local observation adapter and a saved residual Q table. [Training](HEADLESS_NPC_TRAINING.md) |
| Curriculum | PARTIAL | Ten seeded starts were run with needs and inventory variations. Independent proficiency gates, hill and plateau skills and cross-continent survival are unverified. |
| Policy promotion | PARTIAL | Three-way held-out pilot with finite berry reserves and empty inventory. The experimental table is excluded from active worlds. [Evaluation](HEADLESS_RL_EVALUATION.md) |
| Browser authority and replication | PARTIAL | Existing browser worker, IndexedDB replicas and quorum-based handoff. See existing [P2P failure test evidence](P2P_FAILURE_TEST_REPORT.md) for one-machine coverage. |
| Public Pages | PASS | The official workflow published `755cba8` in [run 50878873056](https://github.com/hg9-code/living-world-origins/actions/runs/50878873056). Chromium loaded the released P2P route with a secure context and Web Crypto. The feature branch build is separate. |
| Real device and network matrix | NOT TESTED | Multi-PC LAN, cross-network and TURN, production device suspend/resume and mobile hardware. |
| natural11 compatibility | NOT TESTED | World model absent from the evaluated revision. |

The browser peers use WebRTC DataChannels and validated envelopes. A persistent host can advance the world while render-free, subject to browser scheduling and the established quorum rules. Rendezvous signaling and STUN/TURN may be required for discovery and transport. A partition without quorum cannot commit. Local single-machine evidence is documented separately from any physical network claims. [Browser world](P2P_BROWSER_WORLD.md) · [Migration](BROWSER_HOST_MIGRATION.md) · [Replication](P2P_CHECKPOINT_REPLICATION.md)

The P2P training changes validate the result schema, cap retained candidates and pending requests, expire pending requests and reject a response from the wrong peer. Reviewed metadata cannot install a policy through this path. Existing authority and checkpoint integrity validation remain in force. [Peer result tests](../tests/p2p-training.test.ts)

[Public P2P entry point](https://hg9-code.github.io/living-world-origins/?p2p) · [Deployment](GITHUB_PAGES_P2P_DEPLOYMENT.md) · [Worker measurements](MULTIWORKER_RENDERING_TESTS.md)
