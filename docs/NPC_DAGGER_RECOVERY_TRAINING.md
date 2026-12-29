# DAgger recovery training

Run `npm run train:npc-recovery -- runs/h1r15`. Training uses the archived H1R.14 teacher-controlled and student-controlled episodes. For recovery collection, a single declared WALK probe obtains real blocked feedback, then the frozen student controls the rest of the episode. The blocked arm collects with H1R.14. The pocket arm collects with the student fitted on the blocked aggregate. The audited teacher model remains frozen. A recovery labeler supplements it with choices based only on the current local probes, prior label and local cue. It does not receive the witness path or the authoritative destination.

Arms reuse the 37-input network and optimizer, with width 32 and a shared cap of 60 epochs, 36 minibatches per epoch, batch size 16, and patience 12. Deterministic permutations and inverse square-root class weights are used in each arm. Validation remains world 83. Set `RECOVERY_LR` to change the default 0.035 for a new experiment. Completed family boundaries save the exact corpus, settings, world groups and digest. The final artifact retains optimizer state, best model and training loss histories.

Run `npm run verify:npc-recovery -- runs/h1r15` to validate the restored checkpoint and compare deterministic refits of every model against the saved networks, optimizer velocities and training histories.

## Collected evidence

Four of six blocked fixtures and all six pocket fixtures passed motor preflight. They added 128 and 192 committed transitions respectively, including 41 blocked outcomes. The 576 existing H1R.14 rows remain available to the DAgger arms. The combined corpus has 896 rows, comprising 417 WALK, 143 LEFT, 56 RIGHT and 280 STOP teacher labels. REST had zero support in the source data.

| Arm | Optimizer updates before early stop | Best validation epoch | Validation loss |
| --- | ---: | ---: | ---: |
| Balanced BC | 648 | 6 | 0.2351 |
| Matched DAgger | 864 | 12 | 0.2637 |
| DAgger + blocked | 900 | 13 | 0.2564 |
| DAgger + blocked + pocket | 540 | 3 | 0.5907 |

Exact refit reproduced all four networks and optimizer states. A modified checkpoint failed checksum verification. [Checkpoint and demonstrations](performance/h1r15/recovery.json)

Recovery collection used 138.94 s wall and 65.77 s process CPU for a rate of 2.30 labels/s, including world and witness setup. The three fits timed together after the blocked fit took 1.72 s wall and 0.85 s CPU for 2,052 updates, with peak process RSS 540.3 MiB. These times include shared-runner contention. The earlier blocked fit's independent duration was not retained.
