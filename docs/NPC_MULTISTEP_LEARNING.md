# Multi-step residual learning

The study reads the immutable H1R.7 checkpoint as a motor/value prior and uses separate residual Q rows for state-only, reward-only, memory-only and combined variants. State-only uses compact bearing/contact/near/energy features. Memory-only adds six previous accepted-motion/turn/block summaries. Reward-only retains the original key and changes only the local reward. The combined arm uses all three switches.

```sh
npm run train:npc-multistep -- runs/h1r8 16
npm run train:npc-multistep -- runs/h1r8 48
npm run eval:npc-multistep -- runs/h1r8
```

The warm-up schedule moves from M1 open and M2 turning tasks to M3 first-detour and M4 sequential tasks. Forty-eight planned episodes use identical seed/layout order across arms. M5–M8 remain gated by the original O3 result. Replays for diagnosis used alternate founders on training seeds 73 and 11. Evaluation uses 5 and 19, held out in this phase and previously used for earlier-phase evaluation. Learning, motor replay, checkpoint schema and observed fixture status remain isolated from live P2P.
