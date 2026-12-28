# H1R.12 evaluation

Training uses worlds 73 and 11. Supervised held-out prediction and frozen navigation use 53 and 67, excluded from predictor fitting and DDQN updates. Curriculum checks use 83 and 97. These seeds are familiar from earlier phases, and the present comparison cannot establish broad generalization.

Stage A reports held-out sample counts, binary precision, recall and Brier, reliability bins, displacement and energy MAE, circular heading MAE and masked progress MAE. Stage B compares H1R.8, plain H1R.10 and H1R.11 HMM against the predictive alternatives. R1 requires arrival and accepted local stopping, R2 requires arrival after cue loss and reacquisition, and O3 uses the inherited movement and encounter criteria. Training gates remain 90%, 75% and 75% respectively. Frozen R2/O3 scoring does not unlock later training.

## Stage A held-out prediction

Collection produced 480 committed labels, with 240 training rows across 73 and 11 and 240 untouched test rows across 53 and 67. The held-out set contains 184 accepted and 56 blocked actions. Training resumed from epoch 20 to 100 with an exact saved history prefix and changed model parameters. Total supervised updates were 1,500.

| Metric | Held-out result |
| --- | ---: |
| Acceptance accuracy, precision, recall | 240/240, 1.000, 1.000 |
| Blocked accuracy, precision, recall | 240/240, 1.000, 1.000 |
| Acceptance Brier | 0.0000193 |
| Blocked Brier | 0.0000201 |
| Displacement MAE | 0.00295 m |
| Circular heading MAE | 0.02465 rad |
| Signed energy delta MAE | 0.000425 energy units |
| Local progress MAE | 0.0180 proxy-metres over 147 valid rows |

Both classifiers occupied only the two extreme reliability bins. The nominal Wilson 95% interval for 240/240 is 98.4–100%, ignoring shared episode/terrain dependence. Both worlds passed the predeclared gate. The simple local rule “forward proposal and forward probe is blocked” also matched all 240 blockage labels, so perfect classification does not demonstrate prediction beyond these sensors. Goal-relative progress was unavailable for 93 opportunities. The remaining rows estimate progress only from local observations and motion.

[Committed label corpus](performance/h1r12/transitions.json) · [Per-seed calibration and head errors](performance/h1r12/prediction.json)

## Stage B frozen evaluation

Training ran 30 R1 episodes and 1,200 authoritative ticks. Each of the five arms made 225 Double DQN minibatch updates. All online networks changed after resume. The first ten episodes stayed identical and the predictor digest stayed fixed. The combined arm failed both R1 curriculum fixtures at each of the three checkpoints. R2 and O3 training remained blocked. Their frozen transfer tests used eight verified layouts.

| Policy | R1 arrive and stop | R2 transfer | O3 transfer | O3 blocked |
| --- | ---: | ---: | ---: | ---: |
| H1R.8 flat Q | 0/2 | 5/8 | 4/8 | 2/320 |
| H1R.10 plain DDQN | 0/2 | 1/8 | 1/8 | 192/320 |
| H1R.11 HMM + DDQN | 0/2 | 0/8 | 0/8 | 320/320 |
| Affordance-only scorer | 2/2 | 1/8 | 1/8 | 0/320 |
| Pure DDQN, no predictive features | 0/2 | — | — | — |
| Acceptance only | 0/2 | — | — | — |
| Displacement only | 0/2 | — | — | — |
| Combined HMM + DDQN + affordance | 0/2 | 0/8 | 0/8 | 156/320 |
| Combined without HMM | 0/2 | — | — | — |

The combined arm travelled 1.1 m in O3. The affordance-only scorer travelled 24.2 m and avoided blocks on these fixtures, but completed only one. Its R1 result does not authorize the learned arm. All five trained variants were compared on R1; transfer measured only the three frozen baselines, the scorer and the full learned arm. A 40-tick trial replayed the same actions, beliefs, authoritative motor outcomes and distances. These two worlds do not establish broad generalization.

[Frozen evaluation](performance/h1r12/evaluation.json) · [Derived metrics](performance/h1r12/summary.json) · [Resumable checkpoint](performance/h1r12/affordance-policy.json)
