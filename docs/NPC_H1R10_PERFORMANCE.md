# H1R.10 benchmark protocol

The headless runner measures episode and tick throughput including fixture setup, CPU time, peak RSS, replay sampling, neural inference and minibatch update time, HMM filter time, Huber loss and checkpoint bytes. Arm order and motor workload can affect measurement. Speeds from different workloads do not establish relative speedups.

## Training run

The two processes took 520.76 s wall and 344.81 s combined process CPU time. The end-to-end rates were 3.69 ticks/s and 5.53 episodes/min. Peak RSS was 683,520 KiB, about 668 MiB. Mean training Huber loss across updates was 0.00831 for local DDQN, 0.01030 for HMM + DDQN and 0.02189 for HMM + DDQN without private memory features. Loss and throughput do not measure task completion. [Initial profile](performance/h1r10/profile-16.json) · [Resume profile](performance/h1r10/profile-48.json)

Across its 480 training ticks, HMM + DDQN used 35.8 µs per belief update and 42.7 µs per neural action selection on average. Replay sampling averaged 15.5 µs and optimization 876.6 µs per minibatch. These timers measure separate runner operations on this CPU. The training jobs shared the host with validation tasks.

The frozen suite ran in 421.19 s including retention, fixture confirmation and a deterministic repeat. Peak RSS was 660,344 KiB. HMM + DDQN O3 measured 170.0 µs per filter update and 58.9 µs per neural selection. DDQN without HMM measured 43.1 µs per neural selection. Frozen H1R.8 averaged 96.9 µs per complete policy callback, compared with 356.4 µs for HMM + DDQN. The callback includes work outside neural inference and workloads differ by chosen action.

The compact committed checkpoint is 1,549,904 bytes. It contains the bounded replay, all learners and episode history, plus frozen evaluation. The standalone evaluation artifact is 461,415 bytes. The same checkpoint written with the CLI's indented JSON was 4,043,098 bytes.
