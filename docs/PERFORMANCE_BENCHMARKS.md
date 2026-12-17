# Phase 05 measurements

Run `npm run benchmark:workers` for [Node samples](measurements/node.json). Use `npm run dev`, open /benchmark.html and click Run benchmark with the tab visible for [Chromium intervals](measurements/chromium.json). The development harness deliberately runs a blocking control and stays outside the production entry points.

AMD EPYC 9V74 cloud host, two CPU equivalents under cgroup quota, Node 24.22.3 and headless Chromium 156.0.8078.79 on Linux. Each mode ran three times in fixed order with a warm pool. Each run simulated 24 seeded habitats (510000000–510000023), four social NPCs and four animals for 80 decisions each. Training adds 1000 water episodes with seed 713 and 19846 updates. The direct control runs these sequentially. Worker modes use a separate trainer. Simulation snapshots matched the control. Node also checked identical checkpoint hashes.

| Simulation workers | Train | Rounds/s | Updates/s | RSS MiB | RAF intervals | Mean ± population SD ms | Max ms |
|---:|---|---:|---:|---:|---:|---:|---:|
| 0 | Off | 2687 | 0 | 499 | 6 | 213.9 ± 205.6 | 516.6 |
| 0 | On | 2128 | 21992 | 514 | 6 | 333.3 ± 329.7 | 800 |
| 1 | Off | 3204 | 0 | 524 | 97 | 16.7 ± 0.1 | 16.8 |
| 1 | On | 2837 | 29328 | 549 | 129 | 17.8 ± 4.7 | 49.9 |
| 2 | Off | 4127 | 0 | 575 | 92 | 17.4 ± 3.4 | 33.4 |
| 2 | On | 2758 | 28509 | 596 | 103 | 19.7 ± 8.9 | 66.7 |

Rates average Node work divided by total wall time including training when enabled. RSS samples cover the whole process including idle threads and Vite loaders. Fixed order, garbage collection and warmup confound memory differences. Validated Node round trips averaged 0.184, 0.159 and 1.873 ms for 0, 2560 and 262144 bytes respectively over 32 probes per size. The browser test pools animation intervals through two frame callbacks after work. These measure main-thread scheduling without Three.js. Direct blocking left only six intervals. Neither rendered hardware FPS nor general speedup follows from this microbenchmark. Two simulation workers helped simulation alone here. With training, one gave the highest average total-work rates and steadier frames.

## Local candidate experiment

`npm run train:local` runs two independent jobs for the first 1500 episodes of the 12000-episode curriculum. Candidate files and reviews go to runs/local. [Seed 713](measurements/seed713.json) made 29370 updates and scored 100/5/51/1 percent on water, food, rocks and combined tasks. [Seed 714](measurements/seed714.json) made 25707 and scored 100/5/50/1. Q1 scored 100/100/70/40. All recorded zero violations. Both water-only candidates failed review as expected. This verifies concurrent training and rejection. Learning improvement across tasks remains unproven for these jobs.

Chromium software WebGL checks covered desktop and touch layouts, individual NPC and ecosystem scenes, exploration and the no-WebGL fallback. The persistence check paused rendering, restored episode 3 after navigation, advanced to 151, corrupted the latest checksum and recovered episode 3. Counts depend on scheduling. Physical Android, iOS, integrated GPU, battery and long-session thermal performance remain unmeasured.
