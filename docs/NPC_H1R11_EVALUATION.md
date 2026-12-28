# H1R.11 evaluation

The experiment retains the frozen H1R.8 flat and H1R.10 neural comparators. Comparative trials run on natural11 under one tick budget. R1 evaluation requires reaching the goal and subsequently stopping within the visible arrival region. R2 requires reacquiring the cue before reaching the goal, and O3 requires the inherited encounter and movement criteria. The diagnostic transfer runs do not authorize training. Curriculum thresholds are 90% R1, 75% R2, 75% detour and 75% O3.

Training uses seeds 73 and 11. Curriculum tests use 83 and 97. Final study uses 53 and 67. These final worlds have appeared in earlier evaluation and are excluded from this phase's fitting. The current sample is small and paired by fixture.

Run npm run train:npc-action-recovery -- runs/h1r11 20 10 40 24, resume to 60 episodes with the same arguments other than the total, then run npm run eval:npc-action-recovery -- runs/h1r11 60 10 40 24. The fields are working directory, total episode count, checkpoint interval, maximum ticks and hidden layer width.

## Training and gates

The experiment completed 60/60 episodes and 2,400 authoritative ticks across ten variants. All ten networks changed their online weights after the initial checkpoint. There were 2,250 minibatch updates. The resumed run retained the first 20 training records exactly, and the evaluation command rejected an altered checkpoint.

The pre-training inherited turn/walk check passed 4/4. The aligned HMM candidate went 0/2 on the R1 arrive-and-stop check at 20, 40 and 60 episodes. All training stayed at R1. R2, detour and O3 training are BLOCKED. Frozen R2/O3 transfer uses the historical eight verified layouts and cannot advance the curriculum.

The original schedule and non-binding floor controls took identical sampled motor sequences. Action-only replay balancing changed training right turns from 128/240 in the control to 71/240 and walks from 65/240 to 117/240. Combined exploration and replay yielded 73 right turns and 112 walks. Centering the output biases reduced right turns to 15, but shifted the distribution toward walking (160/240). No causal conclusion about task quality follows from these action counts alone.

No minibatch activated clipping in this bounded run. The highest observed mean-gradient norm across all arms was about 0.343, below the cap of 2. The target-interval arm retained the same action counts as the aligned HMM arm in training. Target-copy instrumentation and the known-target regression test verify the two schedules separately.

## Frozen held-out results

All 13 policies ran both R1 cases under the same 40-tick horizon. None met the full arrive-and-stop criterion. H1R.8 reached the arrival zone in 1/2, H1R.10 local in 2/2, and the combined exploration/replay arm in 1/2, without a valid stop. The inherited motor retention benchmark passed 4/4.

All eight transfer fixtures had verified routes. The same committed trajectory is scored against R2 cue reacquisition before arrival and the stricter O3 movement/encounter criteria. The 90% R1 and 75% O3 thresholds remain unchanged.

| Policy | R1 arrive and stop | R2 transfer | O3 transfer | O3 metres | O3 blocked steps |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frozen H1R.8 flat Q | 0/2 | 5/8 | 4/8 | 25.4 | 2/320 |
| Frozen H1R.10 local Double DQN | 0/2 | 1/8 | 1/8 | 8.3 | 192/320 |
| Frozen H1R.10 HMM + DDQN | 0/2 | 0/8 | 0/8 | 0.0 | 0/320 |
| H1R.11 aligned local | 0/2 | 0/8 | 0/8 | 7.2 | 237/320 |
| H1R.11 aligned HMM | 0/2 | 0/8 | 0/8 | 0.0 | 320/320 |

The aligned HMM moved from all-right to all-walk behavior on the O3 fixtures. The engine blocked every proposed walk. The aligned local network took 309 walks and 11 right turns over the same 320 ticks. Both remained below the frozen H1R.8 baseline. On R1 the combined exploration/replay variant mixed 39 walks and 41 right turns, yet failed both strict goals. The normalized and slower-target variants likewise failed. Better training replay coverage and different selected actions did not produce context-appropriate frozen navigation in this study.

A repeat of the aligned HMM's first R1 trial reproduced the 40 action/value/belief records, authoritative motor outcomes, rewards and goal-distance trajectory. The evaluation did not change the model, optimizer or replay digest. The small cohort uses only two worlds and cannot establish stability across terrain. The floor did not bind at this budget. Belief, replay and target ablations are isolated with respect to their indicated controls; comparing H1R.11 with H1R.10 is not a single-factor causal comparison.

[Evaluation](performance/h1r11/evaluation.json) · [Derived statistics](performance/h1r11/summary.json) · [Experimental checkpoint](performance/h1r11/action-recovery-policy.json)
