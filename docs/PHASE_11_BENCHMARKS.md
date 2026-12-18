# Phase 11 measurements

Linux cloud CPU reported AMD EPYC 9V74 80-Core Processor, Node 24.22.3. Single observations subject to host contention. No dedicated GPU, mobile, native Windows/macOS or physical LAN measurements.

## In-memory batch

Run `npm run benchmark:ecology -- 20` and repeat with 100 and 500. Each sequential barrier advances all independent five-actor replicas once. Seeds start at 73. The 40 barriers finish before recruitment. CPU is process time over all advances. RSS is sampled after restoration. Restore time is mean per replica. Size is maximum final serialized data length in bytes.

|Actors across replicas|Worlds|Barriers/s|CPU ms|RSS bytes|Restore ms|Bytes|
|---:|---:|---:|---:|---:|---:|---:|
|20|4|121.19|461|120967168|0.448|8162|
|100|20|24.83|1924|141508608|0.505|8164|
|500|100|4.55|9806|227000320|0.326|8171|

This measures aggregate throughput. The actual ecology world limit is 20 records. A shared world with 100 or 500 actors was **NOT EXECUTED**.

## Two cycles

`npm run test:ecology-soak` took 24.61 s for 4,800 seed-73 ticks including extra restoration and accounting checks. Eight season-boundary advances matched replay hashes. There were 74,220 actor records before updates, 137 consumed portions excluding births, 133 recruits, 118 removals and 20 final records. The largest snapshot data was 19,357 bytes. Intake reconciliation allows one last intake per retiring actor. The run counted 15 planning attempts including initial searches.

Isolated mean timings were 10.50 µs per census, 305.53 µs per known-corridor search and 0.39 µs per terrain evaluation. One serialized journey used 350 bytes. These exclude heap overhead. Separate turnover-only duration and worker CPU utilization were not measured.

## Coordinator and viewer

On loopback the ecology handoff at tick 129 reported 253 ms handoff, 381 ms observed with checks, 9,489 bytes of snapshot and 62,575 application bytes/s at B. B used 190 ms process CPU and 128,352,256 bytes RSS in that sample. Crash recovery took 2.56 s. Coordinator-only CPU and wire overhead remain unmeasured.

Headless Chromium at 1280 × 920 delivered 58.1 requestAnimationFrame callbacks/s over three seconds while the local chart advanced to tick 22. The chart redraws on decisions (~150 ms timer). This is a scheduling sample, not Three.js rendering FPS. Native device frame rates remain open.
