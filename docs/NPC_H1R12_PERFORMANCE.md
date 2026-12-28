# H1R.12 performance

Report dataset collection, supervised fit and navigation separately. The benchmark measures CPU and wall time, process peak RSS, simulator ticks, episodes, inference and optimizer timings, replay sampling cost and serialized checkpoint bytes. Fixed fixture and arm order means comparable workloads do not by themselves remove host load or timing variance.

Stage A collected 480 labels in 203.91 s wall and 159.89 s process CPU, with 714,752 KiB peak RSS. Collection throughput was 2.35 ticks/s and 3.53 episodes/min including the world resets. The 80-epoch resume fit and frozen calibration took 0.81 s wall and 0.67 s process CPU with 275,592 KiB peak RSS. This excludes collection.

Stage B training took 463.49 s wall time and 301.55 s process CPU across both processes. Including fixture setup and gates, it ran at 2.59 ticks/s and 3.88 episodes/min. Peak RSS was 757,644 KiB (740 MiB). The frozen evaluation ran in 171.92 s, with 158.55 s CPU and 622,604 KiB peak RSS. During matched O3 evaluation, full predictive feature construction (five action predictions) averaged 88.3 µs per observation and neural action scoring averaged 50.0 µs per tick. The frozen plain DDQN averaged 36.9 µs for action scoring. The compact combined checkpoint is 3,821,023 bytes.

[Initial navigation profile](performance/h1r12/navigation-profile-10.json) · [Resume profile](performance/h1r12/navigation-profile-30.json)
