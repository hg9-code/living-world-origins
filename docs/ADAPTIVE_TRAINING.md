# Adaptive training

In the CPU panel training starts off. Start uses manual mode. Choosing Auto permits background slices when measured load allows. Pause freezes optimizer progress, Resume continues it and Stop releases the worker. Off with an existing job withholds additional slices. Save before stopping. The separate scene pause stops simulation and redundant draws. It allows training when rendering would otherwise consume the available budget. Switching profiles resets the scene and replay. Automatic classification changes batch size immediately and allocates the ring on the next reset.

| Profile | Worker / trainer ceilings | ms per second | Replay rows | Inference batch | Model bytes | Save interval in episodes |
|---|---:|---:|---:|---:|---:|---:|
| LOW_MOBILE | 3 / 1 | 12 | 64 | 1 | 100000 | 50 |
| MID_MOBILE | 3 / 1 | 35 | 256 | 2 | 160000 | 125 |
| DESKTOP_INTEGRATED | 3 / 1 | 90 | 512 | 4 | 300000 | 300 |
| DESKTOP_HIGH | 4 / 2 | 180 | 1024 | 4 | 500000 | 500 |

The spectator caps actual use at three workers and one training job given the [measurements](PERFORMANCE_BENCHMARKS.md). AUTO starts conservative, considers frame time, active throughput and messaging cost and treats coarse pointers as a mobile hint. Overrides retain mobile limits. Every 100 ms an idle lane may take up to 8 ms or 24 episodes (3 ms or two episodes on mobile). This cooperative budget may overrun by one episode and message overhead. The scheduler charges elapsed time. Busy workers or elevated overhead reduce the window to 10 ms. Explicit evaluation and persistence run separately from optimization slices.

A hidden page, available heap above 80% used, frame intervals above 42 ms, queue pressure or slow active inference/simulation suspend new training. Mobile Auto also suspends above 25 ms. In-flight work may finish. Manual evaluation checks visibility, memory and frame pressure at admission. Stop can cancel a running evaluation. Metrics average the last 60 samples. Throughput measures active slices and worker use estimates time in handlers. RAF cadence while paused is not rendered FPS. Turning off telemetry retains frame and visibility guards. Hardware temperature, battery and total device memory are unknown.
