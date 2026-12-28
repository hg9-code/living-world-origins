# H1R.11 evaluation

The experiment retains the frozen H1R.8 flat and H1R.10 neural comparators. Comparative trials run on natural11 under one tick budget. R1 evaluation requires reaching the goal and subsequently stopping within the visible arrival region. R2 requires reacquiring the cue before reaching the goal, and O3 requires the inherited encounter and movement criteria. The diagnostic transfer runs do not authorize training. Curriculum thresholds are 90% R1, 75% R2, 75% detour and 75% O3.

Training uses seeds 73 and 11. Curriculum tests use 83 and 97. Final study uses 53 and 67. These final worlds have appeared in earlier evaluation and are excluded from this phase's fitting. The current sample is small and paired by fixture.

Run npm run train:npc-action-recovery -- runs/h1r11 20 10 40 24, resume to 60 episodes with the same arguments other than the total, then run npm run eval:npc-action-recovery -- runs/h1r11 60 10 40 24. The fields are working directory, total episode count, checkpoint interval, maximum ticks and hidden layer width.
