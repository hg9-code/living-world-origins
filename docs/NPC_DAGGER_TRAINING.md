# DAgger training on natural11

Run `npm run train:npc-dagger -- runs/h1r14 2 80 32 32`. These arguments select the output directory, total iteration count, maximum epochs per fit, tick horizon, and hidden width. The same command resumes a completed iteration. Budget can increase independently of the pinned training configuration. Each save atomically commits teacher audit/source identities, groups, compass schema, demonstrations, both fitted networks, optimizer velocity, history, and aggregate SHA-256. Fitting starts from the same seeded weights in each ablation so the comparison isolates the accumulated examples and weighting. Resume restarts from the last complete iteration.

Collection begins with teacher-controlled R1 starts on 73 and 11. Every DAgger iteration deploys the latest balanced student into fresh training episodes using the same starts and calls the audited H1R.13 teacher on every pre-action input. The original student choice reaches the standard motor validator. The committed action counts are reconciled against recorded choices, and outcomes and terminal flags are attached only after simulation. Copied features, expert label and executed action are stored separately. Only the local features enter inference and only the expert action enters the cross-entropy loss.

The two DAgger fits share the same accumulated rows. One uses unit weights and the second uses inverse square-root label-frequency weights. Balanced BC uses only teacher-controlled rows. The learner reuses the dense ReLU classifier and clipped momentum optimizer. Fixed-seed minibatch permutations and loss-based early stopping are identical across fits. Closed-loop validation uses world 83 after each iteration. Held-out worlds 53, 67 and 101 are used for frozen analysis at the end. These worlds were used for evaluation in H1R.13 and are excluded from H1R.14 fitting.

The rollout tracks wrong and repeated turns, blocked walks, unnecessary stops, remembered cues, reorientation after blockage and restored visibility. Counts represent events actually seen. Dedicated obstacle, dead-end and occlusion curricula are gated stages, so R1 data do not establish recovery on those layouts.

`npm run verify:npc-dagger -- runs/h1r14 2 80 32 32` revalidates the loaded artifact and refits each iteration from its exact saved rows. It checks equality of model weights, optimizer velocities, best checkpoints and learning histories. The two recorded rounds passed.

| Corpus | Samples | WALK | LEFT | RIGHT | STOP | REST | Best weighted validation loss | Weighted updates | Closed-loop validation |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Teacher BC | 192 | 54 | 11 | 7 | 120 | 0 | 0.2208 | 468 | — |
| DAgger 1 | 384 | 106 | 72 | 15 | 191 | 0 | 0.1786 | 888 | 2/3 |
| DAgger 2 | 576 | 190 | 83 | 23 | 280 | 0 | 0.2943 | 1224 | 2/3 |

The 12 student-controlled episodes contributed 384 labels, including 12 wrong turns, 5 repeated-turn steps, 34 unnecessary stops, 76 steps with remembered but currently unavailable cues, and 62 visible cue returns. No blocked walks or post-block turns were observed in these episodes. Thus these recovery data cover mistakes during the visible-goal task and leave the dedicated obstacle and dead-end cases open.

The two student collection rounds took 16.57 s excluding initial teacher collection, about 23.18 labels/s. The corresponding CPU time was 16.10 s. The two pairs of supervised fits took 1.77 s wall time and 1.74 s CPU time, with peak RSS 668.3 MiB for the process, including cached worlds.
