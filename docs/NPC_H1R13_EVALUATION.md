# H1R.13 frozen evaluation

Compare H1R.8 flat Q, frozen H1R.12 affordance-only teacher, frozen H1R.12 predictive DDQN and BC. Each receives the same source seed, founder, local task, initial world and action horizon. The strict R1 criterion is arrival and an accepted stop. R2 requires arriving after cue loss and reacquisition. O3 additionally uses the inherited encounter and turn milestones. Gates require 90%, 75% and 75% of runnable cases. Invalid fixtures and not-runnable cases are listed separately.

The teacher actions used to calculate held-out imitation accuracy are never passed to the student as input. Navigation rollouts run independently under authoritative natural11 physics. R2 and O3 are frozen transfer checks, not additional training. The pressure to imitate well on open starts is insufficient evidence for policy promotion or RL fine-tuning.
