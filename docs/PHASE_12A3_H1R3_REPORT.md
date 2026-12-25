# Phase 12A.3-H1R.3 verification

This branch is based on H1R.2 PR #39, commit `6c77e49`. It adds an experimental headless training and evaluation pipeline for authoritative natural11. The experimental checkpoint has no path into the browser authority runtime.

[Training and checkpoints](NPC_RL_TRAINING_H1R3.md) · [Evaluation](NPC_RL_EVALUATION_H1R3.md) · [P2P policy compatibility](P2P_POLICY_COMPATIBILITY.md)

## Runtime and production checks

The [H1R.2 baseline](https://github.com/hg9-code/living-world-origins/actions/runs/51696411815) passed all four CI jobs before the branch was created. The H1R.3 local production build used the GitHub Pages base path. Local typecheck, asset validation and P2P unit and relay checks passed. Public `?p2p` returned HTTP 200 and remains the [deployment from main](https://github.com/hg9-code/living-world-origins/actions/runs/51693157638).

Same-machine Chromium measured 3.61 ticks/s with rendering disabled and 1.61 ticks/s with software WebGL. Median step latency was 34.7 and 184 ms, respectively. Median commit latency was 61.3 and 293.5 ms. JavaScript heap was approximately 6.7 and 21.5 MiB. Renderer main-thread task share was 6.6% and 45.8%. These short CPU-contended samples exclude renderer worker and GPU memory from the heap figures and are unsuitable for inferring a device-wide performance regression. [Local measurements](performance/h1r3/browser-local.json)

Physical Ethernet, Wi-Fi and mixed links are NOT TESTED. The existing trusted LAN signaling setup and runbook remain available. [Physical validation protocol](LAN_WLAN_PHYSICAL_VALIDATION.md)

The supplementary rendered run reported 114 draws and a sampled RAF interval of roughly 2.8 s under software WebGL and concurrent workload. It observed no terrain-job latency sample. The local standby and observer measurements timed out waiting for role assignment and the first frame, respectively. These failures leave local connected-mode throughput unavailable. The branch CI passed its separate P2P regression job and Dedicated Host job. [Rendered diagnostics](performance/h1r3/browser-render-stages.json) · [Connected-mode attempts](performance/h1r3/browser-peer.json) · [Code validation run](https://github.com/hg9-code/living-world-origins/actions/runs/51727818276)

## Acceptance status

| Area | Status | Evidence |
| --- | --- | --- |
| Headless learning and checkpoint/resume | PASS | 288 authoritative training ticks, 279 nonzero updates, checkpoint replay and rejection of tampered input. |
| Natural drinking | PARTIAL | Reproduced at a reachable bank in 4/4 holdout starts per arm. Ordinary starts yielded 0/8 per arm. |
| Natural food and navigation | FAIL | No held-out harvest or meal in any arm. The candidate logged no moving ticks and 96 rejected ticks. |
| Extended curriculum | BLOCKED | The stage-two fixture could not place a standable founder outside initial sensory range. Field rollouts continued. |
| P2P regression | PASS | Branch P2P CI and local unit/relay checks passed. |
| Local connected-mode benchmark | FAIL | Standby and observer readiness timed out. |
| Physical LAN/WLAN | NOT TESTED | Physical devices unavailable. |

The candidate remains experimental. [Held-out comparisons](NPC_RL_EVALUATION_H1R3.md)

The tested code commit `24e7e78` passed all four CI jobs. The Node 22 job ran 358 tests across 41 files and built the production bundle. The multi-browser job passed 19/19 scenarios, including transfer, majority failover, minority fencing, checkpoint repair and isolated training, and audited 372 committed sequence numbers without a fork. The same-run automated transfer took 1.06 s A→B and 1.62 s B→A. These are controlled browser tests on one runner. [Validation logs](https://github.com/hg9-code/living-world-origins/actions/runs/51727818276)
