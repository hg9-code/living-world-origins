# H1R.11 benchmark

Training profiles include fixture startup, CPU time, peak RSS, replay sampling, filter latency and neural inference and update costs. Checkpoints include the bounded replay, target and online weights, optimizer, HMM, configuration, episode diagnostics and the frozen evaluation. The checkpoint is versioned separately from H1R.10. It validates shape and permitted replay seeds, and the evaluator checks the model digest before and after frozen execution.

The two training processes took 532.42 s wall time and 372.43 s combined process CPU. They averaged 4.51 ticks/s and 6.76 episodes/min including simulation initialization and gate checks. Peak RSS was 772,824 KiB, approximately 755 MiB. In the aligned HMM arm, measured mean filter and neural selection times were 50.8 and 18.5 µs, and replay sampling and optimization averaged 51.7 and 858.4 µs per minibatch. The host was running regression tasks concurrently. Throughput is descriptive for this workload.

[Initial profile](performance/h1r11/profile-20.json) · [Resume profile](performance/h1r11/profile-60.json)

Frozen evaluation took 382.32 s wall, 247.10 s CPU and 711,416 KiB peak RSS. Over the matched O3 attempts, aligned HMM averaged 22.5 µs per neural action selection and 38.2 µs per filter observation. Frozen H1R.10 HMM averaged 22.4 and 35.2 µs respectively, with a substantially different selected motor workload. The figures do not imply improved execution speed.

The published compact checkpoint is 8,100,652 bytes including step diagnostics and frozen evaluation. The separate evaluation file is 2,691,434 bytes. The checkpoint and evaluation shared the verified frozen parameter digest.
