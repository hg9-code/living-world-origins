# H1R.5 obstacle curriculum

The experimental CLI uses the same natural11 environment, snapshot cache and authoritative motor as H1R.4. It imports the previous recorded walking gate and must pass the original turn gate at 90% on the original four engineering cases before starting any obstacle episode. Checkpoints record the current level and the passed gate history. Inference receives short-range left, forward and right contact-clearance samples and its own previous turn and energy band. Local slope, contact and displacement remain available in the observation and outcome adapters. The proof pose, terrain object identities and route candidates stay in the fixture builder.

| Level | Candidate fixtures |
| --- | --- |
| 1 | O1 single rock and O2 single tree |
| 2 | O1 side-step transfer and O5 traversable side at a slope barrier |
| 3 | O3 two different solid blockers |
| 4 | O4 clear forward step between blocked diagonals across adjacent samples |
| 5 | O6 locally closed front and diagonals with a wider turn exit |
| 6 | O7 unsafe shoreline water and O8 mixed rock and vegetation |

The fixture builder searches bounded natural starts. It verifies a four-step escape or corridor against the terrain and standing validators before accepting the start. O5 and O6 describe local geometry and do not certify a long ridge crossing or enclosed global dead end. The episode repeats real authority validation at every step. Fixture failures count as unsuccessful cases and are reported separately. A level requires at least 75% successful frozen engineering trials to advance. Later levels remain locked until the corresponding earlier validations pass.

The default obstacle task requires 0.35 m of cumulative accepted motion, 0.15 m of net lateral displacement (0.3 m of forward displacement for O4), and at most one blocked move. This measures short-range detours or recovery in an eight-tick window. A positive reward requires improvement in committed displacement from the original body frame. Stationary turns, immediate reversals, energy loss and repeated blocked actions incur costs. The running progress maximum prevents oscillation around a previously reached position from generating further credit.

The same process and checkpoint resume handle both exercises. No candidate is published to the browser or host.

```sh
npm run train:npc-turning -- runs/h1r5
npm run eval:npc-turning -- runs/h1r5
```

Provide a JSON configuration after the run directory to change the episode budget, seed groups or checkpoint interval. Increase only the episode budget when resuming a run. Evaluation freezes the parameters and compares their digest before and after.
