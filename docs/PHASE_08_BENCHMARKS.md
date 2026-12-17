# Phase 08 measurements

Linux cloud workspace, AMD EPYC 9V74, Node 24.22.3, Chromium 151.0.7922.34. One machine, headless browser, production Pages prefix. See [commands](PHASE_08_LOCAL_DEPLOYMENT.md). Samples vary with JIT, background tasks and software rendering.

## Matched CPU work

`npm run benchmark:scaling` builds 240 sequential F transitions with seed 73, radius 32, pinned Q1, Fern and deer. After warmup, ten repetitions alternate order. Mean thread CPU time per 240 transitions excludes transport, the rest of the planet, rendering, storage and worker startup.

| Task | CPU ms | Independent replays |
|---|---:|---:|
| STRICT verification | 22.84 | 240 |
| REMOTE_VALIDATED verification | 13.50 | 64 |
| Local simulation alone | 10.77 | 0 |

Sampled verification used 40.9% less CPU than strict verification. Verification alone still cost more than simulating this small region locally. Reduced replay cannot establish end-to-end speedup. Local simulation is a worker workload proxy. The browser does not expose per-worker CPU accounting. A 120-node synthetic observed route averaged 0.215 ms over 200 cache-invalidating runs. Process RSS was 113.5 MB including Vite.

`npm run benchmark:planet` produced 12 crossings and matching digest prefix 45cdc066dd95 in 360 ticks. Single batch, serial face calls and two threads respectively measured 2323, 2995 and 1333 ticks/s with 208–212 MB process RSS. Two threads lost time at this scale. The 120-step ideal circuit closed within 1.98e-14 m. The existing `npm run benchmark:workers` also ran separately with its own training workloads.

## WebRTC and failover

`scripts/check-scaling.py` connected six independent host/worker pairs in sequence using optional code pairing. Handoffs for E/W/N/S/F/B took 119.4/16.7/18.5/45.7/18.6/18.2 ms. The low mobile E sample advanced from tick 1 to 17 in 5.47 s including UI and pause wait, about 2.92 ticks/s. It reported 5 replays in 17 checks, zero failures, 12,907 B/s sampled, 103,463 B total, 0.4 ms worker elapsed on the last tick and 10.3 ms for the full crossing tick.

Three voting contexts recovered the committed tick in 1.81 s after closing the leader and 3.81 s after cutting off its network. These durations include detection, voting, restore and UI polling. A minority could not step. The former leader could not resume writing after reconnection. These observations cover one arbiter only.

The manual three-client check reached tick 19 in 6.42 s, measured 17,737 B/s, approximately 9.37/7.59/9.83 MB JS heaps and 16.5 ms worker recovery after detection. Browser heaps exclude GPU and native process storage.

## Visual smoke samples

`scripts/check-profiles.py` followed a survey scout after one step. Mobile touch emulation used 390×750 and desktop used 1000×750. Reported animation callback intervals include skipped frames, first-time shader work and competing browser tests. They do not measure sustained rendered FPS.

| Profile | Draw calls | RAF p50 / p95 ms |
| --- | ---: | ---: |
| LOW_MOBILE | 39 | 16.7 / 33.3 |
| MID_MOBILE | 75 | 16.7 / 50.0 |
| DESKTOP_INTEGRATED | 75 | 16.7 / 150.1 |
| DESKTOP_HIGH | 75 | 350.1 / 899.9 |
| AUTO | 75 | 16.7 / 416.6 |

High detail stalled significantly on the cloud renderer. Use LOW_MOBILE here. No performance gain over earlier rendering is established. Physical LAN, Android, iPhone, WAN, public TURN and native GPU measurements remain **NOT EXECUTED**.
