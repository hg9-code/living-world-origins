# Phase 07 measurements

Linux cloud workspace, AMD EPYC 9V74, two CPU quota, Node 24.22.3. One sample of `npm run benchmark:planet`, 360 steps, seed 73 and radius 32. The isolated F microbenchmark costs 0.106 ms/tick without a barrier or migration. Its workload is smaller. For matched comparisons all rows below run the same six cells, five actors, 12 migrations and final SHA-256 prefix 45cdc066dd95. Final snapshot data was 5,919 bytes.

| Execution | ticks/s | ms/tick | validation and migration ms/tick | process RSS MB |
|---|---:|---:|---:|---:|
| One batch | 2291 | 0.436 | 0.246 | 214 |
| Six serial calls | 2552 | 0.392 | 0.217 | 214 |
| Two Node threads | 1329 | 0.752 | 0.212 | 216 |

The process includes Vite and both initialized workers in every row. Order, warmup and cloud contention affect timings. Worker messaging outweighs parallelism here. These figures exclude IndexedDB, networking and rendering. At 120 geodesic steps the closure error was 1.98e-14 m.

## Browser sample

[Production prefix check](PHASE_07_LOCAL_TESTING.md) with Chromium 151.0.7922.34 in three isolated contexts on one machine. A reached 20 ticks in 4.21 s including UI and pause wait, about 4.75 ticks/s under deliberate pacing. The paused RAF estimate was 59 Hz. Unchanged frames skip drawing, so this does not measure sustained GPU throughput. A sampled 41,162 B/s combined traffic and 138,702 bytes total. B and C showed zero lag and last update ACK times of 1.4 and 1.2 ms. The tick 20 public snapshot ACK times were 5.1 and 3.1 ms. The private 4,946-byte manual save took 11.5 ms. Handoff took 19.3 ms. The full crossing tick took 8.7 ms and the last pre-pause step 54.5 ms. Recovery after detection took 18.1 ms. JS heaps sampled at 6.82, 6.95 and 4.68 MB for A, B and C, excluding GPU memory.

No two-PC, mobile, WAN, cross-engine or sustained frame-rate result is available. These samples do not demonstrate distributed acceleration.
