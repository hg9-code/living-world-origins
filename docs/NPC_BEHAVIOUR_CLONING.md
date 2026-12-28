# Behaviour cloning student

The student reuses the Double DQN dense ReLU forward pass, gradient accumulation and clipped momentum optimizer. The five outputs are logits, normalized with a stabilized softmax in frozen inference. The scorer selects argmax and consumes only the fixed local observation vector, with the included HMM and private memory features. The student has no inference dependency on the teacher or affordance model.

Supervised training uses weighted cross-entropy on the recorded teacher action. Square-root inverse-frequency weights reduce domination by repeated STOP frames while retaining the actual examples. The validation metric is unweighted. Minibatch shuffling is deterministic per epoch. The best validation checkpoint is kept separately from resumable current weights and momentum. The default patience is 20 epochs, learning rate 0.035 and minibatch size 16. The last two can be set with STUDENT_LEARNING_RATE and STUDENT_BATCH_SIZE. Checkpoints pin these settings and the source dataset checksum.

    npm run audit:npc-teacher -- runs/h1r13 2 5 32 32
    npm run collect:npc-demonstrations -- runs/h1r13 3 5 32 32
    npm run train:npc-student -- runs/h1r13 20 5 32 32
    npm run train:npc-student -- runs/h1r13 120 10 32 32
    npm run eval:npc-student -- runs/h1r13 120 10 32 32

Arguments specify directory, collection budget per seed or total epoch budget, checkpoint interval, maximum tick horizon and hidden width. The student schema is independent from live and previous policy checkpoints; the previous teacher checkpoint is used only as a frozen source. RL fine-tuning is optional and is outside the present BC experiment.
