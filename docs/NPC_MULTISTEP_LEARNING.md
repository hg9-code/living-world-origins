# Multi-step residual learning

The study reads the immutable H1R.7 checkpoint as a motor/value prior and uses separate residual Q rows for state-only, reward-only, memory-only and combined variants. State-only uses compact bearing/contact/near/energy features. Memory-only adds six previous accepted-motion/turn/block summaries. Reward-only retains the original key and changes only the local reward. The combined arm uses all three switches.

```sh
npm run train:npc-multistep -- runs/h1r8 16
npm run train:npc-multistep -- runs/h1r8 48
npm run eval:npc-multistep -- runs/h1r8
```

The warm-up schedule moves from M1 open and M2 turning tasks to M3 first-detour and M4 sequential tasks. Forty-eight planned episodes use identical seed/layout order across arms. M5–M8 remain gated by the original O3 result. Replays for diagnosis used alternate founders on training seeds 73 and 11. Evaluation uses 5 and 19, held out in this phase and previously used for earlier-phase evaluation. Learning, motor replay, checkpoint schema and observed fixture status remain isolated from live P2P.

The first process completed 16 episodes and 640 TD updates. The resumed process preserved those 16 records exactly and extended the history to 48 planned episodes, 44 runnable, 1,760 TD updates and 464 state rows. Compared with the 16-episode checkpoint, 346 rows were new or had changed values. Four planned runs were skipped when their fixture exhausted the search budget. No live world policy was overwritten.

The trainer writes checkpoints between episodes. Resuming reconstructs episode-local observations and memory from the deterministic initial state for the next episode. A process stopped in the middle of an episode reruns that episode. The experiment does not restore a mid-tick world or install a new live policy. A payload modified without recomputing its digest was rejected by the evaluation command.

The checkpoint metadata identifies `residual-tabular-1`, `planet-motor-1`, `local-marker-compact-1`, `private-detour-1` and `local-detour-1`. It pins the prior checkpoint digests and stores the training and evaluation seeds, schedule, residual rows, episode metrics and frozen evaluation. The exploration probability starts at 0.32 and decays with episode index. The learning rate is 0.26, the discount is 0.94 and each trial has at most 40 ticks.

All arms use `WALK_FORWARD`, `TURN_LEFT`, `TURN_RIGHT`, `STOP` and `REST` through the existing authoritative motor contract. Inputs come from egocentric bearings, slope and nearby obstruction cues, physiology, locally observed or recalled markers, and the actor's own motion feedback. The training host uses terrain, collision and destination geometry to validate fixtures and score the frozen policy. Those coordinates stay in the evaluation record.
