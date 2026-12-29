# DAgger recovery training

Run `npm run train:npc-recovery -- runs/h1r15`. Training uses the archived H1R.14 teacher-controlled and student-controlled episodes. For recovery collection, a single declared WALK probe obtains real blocked feedback, then the frozen student controls the rest of the episode. The blocked arm collects with H1R.14. The pocket arm collects with the student fitted on the blocked aggregate. The audited teacher model remains frozen. A recovery labeler supplements it with choices based only on the current local probes, prior label and local cue. It does not receive the witness path or the authoritative destination.

Arms reuse the 37-input network and optimizer, with width 32 and a shared cap of 60 epochs, 36 minibatches per epoch, batch size 16, and patience 12. Deterministic permutations and inverse square-root class weights are used in each arm. Validation remains world 83. Set `RECOVERY_LR` to change the default 0.035 for a new experiment. Completed family boundaries save the exact corpus, settings, world groups and digest. The final artifact retains optimizer state, best model and training loss histories.

Run `npm run verify:npc-recovery -- runs/h1r15` to validate the restored checkpoint and compare deterministic refits of every model against the saved networks, optimizer velocities and training histories.
