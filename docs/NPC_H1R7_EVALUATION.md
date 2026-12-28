# H1R.7 evaluation

The matched arms are frozen H1R.6, goal cue without recall, local memory without a goal cue, and goal cue with memory. The three trained arms have separate Q rows. They use the same H1R.5 obstacle motor prior. The cue arms can reuse the frozen turning table in a clear forward sector. The frozen H1R.6 comparator retains its own residual and feature encoding. All arms use the same 40-tick budget and authoritative starts. Seeds 73 and 11 are used for training and 5 and 19 are held out in this phase. These held-out seeds were used in earlier project phases.

```sh
npm run train:npc-goal-memory -- runs/h1r7 12
npm run train:npc-goal-memory -- runs/h1r7 48
npm run eval:npc-goal-memory -- runs/h1r7
```

Checkpoints are separate from H1R.6 and validate both their content digest and algorithm/base metadata. The numeric argument is the cumulative episode budget. Evaluation freezes the Q digest. An O3 success still requires later contact with the second blocker, another turn, and reaching the destination within the original collision cap. Unavailable fixtures count against the planned denominator. Advanced curriculum remains locked below 75%.
