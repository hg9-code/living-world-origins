# Phase 12A.3-H1 verification

This change starts from main commit `755cba8`, which includes the browser P2P host from PR #36. The headless experiment reuses the same planetary engine as the existing host. The checkout's world registry ends at `natural9`. Compatibility with `natural10` or `natural11` requires a revision containing those models.

| Area | Status | Evidence and scope |
| --- | --- | --- |
| Headless learning | PASS | Real planetary ticks, a local observation adapter and a saved residual Q table. [Training](HEADLESS_NPC_TRAINING.md) |
| Curriculum | PARTIAL | Ten seeded starts were run with needs and inventory variations. Independent proficiency gates, hill and plateau skills and cross-continent survival are unverified. |
| Policy promotion | PARTIAL | Three-way held-out pilot with finite berry reserves and empty inventory. The experimental table is excluded from active worlds. [Evaluation](HEADLESS_RL_EVALUATION.md) |
| Browser authority and replication | PASS | Controlled one-machine CI passed 19 scenarios spanning separate browser profiles, IndexedDB replication, handoff, fencing and automatic failover. [CI browser job](https://github.com/hg9-code/living-world-origins/actions/runs/51633956181/job/159599881306) |
| Public Pages | PASS | The official workflow published `755cba8` in [run 50878873056](https://github.com/hg9-code/living-world-origins/actions/runs/50878873056). Chromium loaded the released P2P route with a secure context and Web Crypto. The feature branch build is separate. |
| Real device and network matrix | NOT TESTED | Multi-PC LAN, cross-network and TURN, production device suspend/resume and mobile hardware. |
| natural11 compatibility | NOT TESTED | World model absent from the evaluated revision. |

The browser peers use WebRTC DataChannels and validated envelopes. A persistent host can advance the world while render-free, subject to browser scheduling and the established quorum rules. Rendezvous signaling and STUN/TURN may be required for discovery and transport. A partition without quorum cannot commit. Local single-machine evidence is documented separately from any physical network claims. [Browser world](P2P_BROWSER_WORLD.md) · [Migration](BROWSER_HOST_MIGRATION.md) · [Replication](P2P_CHECKPOINT_REPLICATION.md)

The P2P training changes validate the result schema, cap retained candidates and pending requests, expire pending requests and reject a response from the wrong peer. Reviewed metadata cannot install a policy through this path. Existing authority and checkpoint integrity validation remain in force. [Peer result tests](../tests/p2p-training.test.ts)

[Public P2P entry point](https://hg9-code.github.io/living-world-origins/?p2p) · [Deployment](GITHUB_PAGES_P2P_DEPLOYMENT.md) · [Worker measurements](MULTIWORKER_RENDERING_TESTS.md)

## Verification runs

- [GitHub CI run 51633124726](https://github.com/hg9-code/living-world-origins/actions/runs/51633124726) passed validation on Node 20.19.2 and 22, including 344 tests on Node 22, the asset checks and production build. The Node 24 Dedicated Host job passed. The P2P test and build steps passed, but the multi-browser step failed to connect to its Chromium DevTools endpoint. A follow-up change pins the browser runner OS, captures Chromium startup errors and explicitly tests the Pages base path.
- Local Node 24 passed typecheck, asset validation, pose validation, the experiment and peer-review tests, and the Pages-base production build. A local full-suite run reported terrain and props test failures, and the local host CLI run hit a subprocess timeout. The corresponding GitHub validation and host jobs passed.
- In the local multi-browser run, the render-free browser became primary and advanced at about 0.91 ticks/s over the 30 s sample. The duplicate tab correctly used a separate temporary identity. Signaling discovery saw both browsers, but the first standby timed out. The observer received no matching frame, and the benchmark observed zero outgoing P2P traffic. This run does not verify checkpoint replication, migration, failover or P2P load. The follow-up GitHub runner verified these paths separately.
- The Pages workflow uses official actions and scoped deployment permissions. This branch adds pose validation and verifies the published artifact layout before upload. Only the existing main build has been published.

The local multi-browser run was stopped after the initial replica failed to join, so its later scenarios could not establish migration or failover. A separate local browser diagnostic saw zero ICE candidates in its initial three-second window. [Local browser results](performance/h1/browser-local.json)

Chromium also created a natural9 R128 world on the published Pages site with software WebGL, advanced the primary beyond tick 6 and populated 40 camera targets. The first R32 attempt timed out waiting for the renderer. The branch now starts one GLB library load per P2P page, preventing overlapping loads during checkpoint-driven redraws. [Published Pages planet screenshot](performance/h1/pages-planet.png)

Local `test:p2p` passed 22 consensus, protocol and peer-review tests plus 7 relay checks. Local `test:host` passed its migration and fencing scenarios before its security script hit a CLI subprocess timeout. The local ecology-host run failed at standby control. These are separate from the passing GitHub Dedicated Host job.

## Follow-up browser CI

The [Ubuntu 22.04 browser job](https://github.com/hg9-code/living-world-origins/actions/runs/51633956181/job/159599881306) passed **19/19** scenarios. Independent Chromium processes joined in approximately 5 s each, matched committed hashes, and rendered the primary's frame containing 11 NPCs and 29 animals. The primary ran at 2.89 ticks/s and 46.6 KB/s outbound in the 30-second benchmark. The initial reported checkpoint install sent 31,019 bytes. Both directions of manual transfer took 1.42 s, and crash failover took 2.7 s. A lost quorum paused commits, a corrupted checkpoint was quarantined and repaired, and the test found no forks or duplicate primaries per term across 459 committed sequence numbers. This is a controlled same-runner result.

Browser rendering uses WebGL on the presentation side. The simulation worker ran concurrently with presentation in that CI test. Offscreen GPU worker rendering, physical LAN or internet peer pairs, and mobile performance remain unverified.
