# Predictive navigation

Stage A collects and fits committed natural11 data. The collector uses seeded actions with extra forward coverage on open and obstacle fixtures. This is motor supervision and does not advance the RL curriculum. Stage B requires the independent predictor check, pins the predictor digest and then trains Double DQN. Predictor weights are frozen through every policy update and evaluation.

All five candidate actions are queried in the existing motor-index order. Policy arms append no predictions, acceptance only, displacement only, or all six normalized outcomes. A combined variant omits HMM features in both policy and predictor inputs while keeping private goal memory. An affordance-only comparator ranks predicted progress, acceptance and risk, with a local near-goal stop incentive. The scorer is an ablation and does not override authoritative validation.

Use the same directory and dimensions in each command:

    npm run collect:npc-affordance -- runs/h1r12 20 5 40 32
    npm run fit:npc-affordance -- runs/h1r12 20 5 40 32
    npm run fit:npc-affordance -- runs/h1r12 100 10 40 32
    npm run train:npc-affordance -- runs/h1r12 10 5 40 32
    npm run train:npc-affordance -- runs/h1r12 30 5 40 32
    npm run eval:npc-affordance -- runs/h1r12 30 5 40 32

The ordered arguments are directory, epoch or episode budget, checkpoint interval, tick horizon and hidden width. The checkpoint contains predictor weights, optimizer, schema, transition digest, calibration, HMM and cognitive-policy settings, model weights and target, optimizer and bounded DDQN replay. Loading validates the checksum, model dimensions and training seed membership. Existing checkpoints are separate inputs or comparators. They are not migrated or overwritten.

An optional trailing comma-separated argument provides the six head weights in documented order. The default is 1,1,1,2,0.35,1. Keep the weights the same on resume.

The collector and learned HMM arms use the same frozen H1R.10 belief parameters. Beliefs still update after every committed action. Keeping those parameters fixed lets Stage B learn on the same belief representation that the predictor saw in Stage A. The no-HMM ablation zeroes those belief features and therefore also tests a change in predictor input distribution.
