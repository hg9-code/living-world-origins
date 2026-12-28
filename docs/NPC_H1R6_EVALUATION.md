# H1R.6 evaluation

The four arms are scripted local movement, the frozen H1R.4 walking table, the frozen H1R.5 obstacle table, and H1R.6 residual Q-learning over H1R.5. Each policy sees the same starts, action budget and physics. The inherited H1R.5 checkpoint is checksum-verified and is read-only. H1R.6 stores only residuals. Evaluation verifies the parameter digest before and after the experiment. Seeds 73 and 11 are used for training and alternate-founder engineering fixtures. Seeds 5 and 19 are held out of this phase's training, although they were used in previous phases' benchmarks.

```sh
npm run check:npc-sequential -- runs/h1r6
npm run train:npc-obstacles -- runs/h1r6 8
npm run train:npc-obstacles -- runs/h1r6 32
npm run eval:npc-obstacles -- runs/h1r6
```

The numeric argument is a cumulative episode budget. Checkpoints are atomic and written after every episode. Training rewards accepted motion to new local cells. Scoring the destination is separate from the policy and the TD target.
