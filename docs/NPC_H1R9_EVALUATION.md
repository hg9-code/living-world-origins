# H1R.9 frozen evaluation

The comparison evaluates one frozen H1R.8 policy and three H1R.9 intervention arms against identical validated natural11 O3 starts. The simulator checks walkability and reachability with its existing fixture witness; only the local marker sensor and motor feedback reach the policy. All arms have a 40-tick budget. Seeds 29 and 41 are held out from training and curriculum validation. Fixture failures are accounted for separately.

The original O3 gate uses the inherited encounter/turn proxies, at least 0.65 m travelled, goal distance no more than 0.18 m, and at most three blocked actions. The 75% threshold uses planned cases. An accepted STOP near the visible destination, cue reacquisition and post-encounter progress are separate metrics. Frozen evaluation does not move an arm to the next training stage by itself.

```sh
npm run train:npc-goal-recovery -- runs/h1r9 12
npm run train:npc-goal-recovery -- runs/h1r9 36
npm run eval:npc-goal-recovery -- runs/h1r9
```

A stage advances after the combined arm passes on at least 75% of the fixed curriculum validation cases. R1 is the angled open marker. R2 uses natural O3 layouts and requires loss and return of visibility. R3 uses the intermediate landmark and requires recovery and movement. R4 reduces sight range and requires recall. R5 uses the full sequential gate. R6 and R7 require O3 authorization and accepted stopping. R7 reuses the mixed O3 variants; there is no additional terrain generator.
