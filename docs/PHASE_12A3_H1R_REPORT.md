# Phase 12A.3-H1R verification

H1R integrates the verified Safe Habitat and Emergency Reserves revision with H1 browser authority. It adds a trusted HTTPS option for local signaling and a natural11 headless policy comparison. The published workflow continues to deploy main with GitHub Pages.

[Natural11 source and integration](NATURAL11_INTEGRATION.md) · [LAN/WLAN setup and device matrix](LAN_WLAN_P2P_TESTS.md) · [Survival experiment](SURVIVAL_RL_EVALUATION_H1R.md)

Physical Ethernet, Wi-Fi, mixed interface testing and machine shutdown require physical devices. This run has one cloud computer. Internet P2P is outside the experimental matrix.

## Terrain CPU benchmark

Two cold runs per configuration used the H1 benchmark settings. The low-LOD ground view used seed 73, radius 32, the natural terrain workload and a box-part props stand-in. All six samples produced 1,663 instances and zero reported scheduler failures.

| Terrain workers | Median select call H1R (ms) | Median select call H1 (ms) | Convergence H1R (s) | Convergence H1 (s) |
| --- | --- | --- | --- | --- |
| 0 | 12.15–19.28 | 14.08–29.35 | 3.22–4.69 | 3.90–6.53 |
| 1 | 0.43–0.49 | 0.50–0.53 | 7.57–9.84 | 9.11–16.12 |
| 2 | 0.45–0.46 | 0.54–0.60 | 7.64–8.63 | 12.05–12.88 |

Workers lowered select-loop blocking, while total ground convergence took longer than the fallback on this cloud machine. CPU contention and the sample size limit comparison between phases. The workload measures CPU terrain and props placement. It does not measure GPU throughput.

[H1R CPU recordings](performance/h1r/terrain-cpu.json) · [H1 reference](MULTIWORKER_RENDERING_TESTS.md)

## Controlled browser and validation results

[CI run 51640216117](https://github.com/hg9-code/living-world-origins/actions/runs/51640216117) passed typecheck, assets, build and unit validation on Node 20.19.2 and 22. Node 22 ran 353 tests. The Dedicated Host job passed the standard, CLI and ecology checks. Local Node 24 passed typecheck, assets, the P2P protocol and relay suite, and the Pages-base build. The local full suite reported a prop-worker reference case failure during concurrent benchmarking. The separate natural11 reserve and observation checks passed.

The [natural11 browser job](https://github.com/hg9-code/living-world-origins/actions/runs/51640216117/job/159620768994) passed all 19 controlled scenarios. Two standby browsers joined in 6.6 s and 8.3 s. Committed hashes matched across all voters and the observer frame matched 11 NPCs and 29 wildlife. Manual transfer took 1.37 s and 1.99 s, crash failover 2.67 s, and the quorum audit found no committed forks or duplicate primaries across 511 sequences. The suite also exercised network loss, interrupted peers, reconnect, storage failure, verified checkpoint repair and training isolation.

| Browser measurement | H1 natural9 | H1R natural11 |
| --- | --- | --- |
| Primary ticks/s | 2.89 | 2.79 |
| Primary outbound KiB/s | 46.6 | 44.9 |
| Primary renderer-main-thread task share from CDP | 5.5% | 4.9% |
| First reported checkpoint install payload | 31,019 B | 30,687 B |
| Recorded install timing | 0.6 ms | 1.9 ms |

The simulation worker and software WebGL observer ran concurrently on the same runner. The [browser evidence artifact](https://github.com/hg9-code/living-world-origins/actions/runs/51640216117/artifacts/17791215854) contains the renderer FPS, worker timing, network statistics and JS heap sizes. CDP task share measures renderer main-thread work and does not aggregate all worker processes. The two CI runs used different worlds and are not a controlled performance regression comparison. The current [GitHub Pages route](https://hg9-code.github.io/living-world-origins/?p2p) returned HTTP 200. Its deployment remains attached to main.

The follow-up browser run that verified model labels started and replicated natural11 successfully, but timed out on one requested manual handoff. It still passed crash failover, partition fencing and its no-fork audit. The branch now waits for the previous commit to finish persisting inside the serialized consensus handler before admitting a new term. A delayed-persistence regression test targets that ordering. Further browser CI evidence is tracked on the PR. [Follow-up browser job](https://github.com/hg9-code/living-world-origins/actions/runs/51640578955/job/159621968328)

The headless natural11 study completed 12 held-out episodes. Every NPC survived the short horizon, no controller successfully drank from a world resource, and the residual candidate did not improve resource acquisition. It remains experimental. [Evaluation detail](SURVIVAL_RL_EVALUATION_H1R.md)

## Handoff recheck

The first browser job after the serialization fix failed. The rerun of the same commit passed [19/19 browser scenarios](https://github.com/hg9-code/living-world-origins/actions/runs/51641997444/job/159774162376), including the two directions of manual handoff (1.08 s and 1.51 s), crash failover (2.78 s), and the no-fork audit over 355 committed sequences. The primary recorded a median simulation step of 35.5 ms and median commit latency of 110.6 ms. The software WebGL observer recorded 4.37 FPS and 19.6 MiB of JavaScript heap. A separate cloud-local Chromium smoke test started a natural11 host, then timed out joining the first replica. No physical Ethernet or Wi-Fi pairing was tested.

The concurrent local full suite timed out in two terrain/props reference cases. Both passed in an isolated rerun. Typecheck, production build, P2P unit and relay tests, the standard host suite, and ecology-host checks passed locally. [Validation checks](https://github.com/hg9-code/living-world-origins/actions/runs/51641997444)
