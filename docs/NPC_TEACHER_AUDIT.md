# H1R.13 teacher audit

The H1R.12 affordance-only teacher scores each existing action with learned progress, acceptance, blockage and energy estimates, plus a local STOP incentive at a visible goal. The DDQN comparator learned a value function from sparse and imbalanced experience and did not complete the R1 arrival-and-stop trials. The teacher encodes the stopping convention directly. Its advantage in H1R.12 does not establish general navigation or a causal effect of any one feature.

The typed adapter copies and validates the existing 26-feature egocentric observation, four-state HMM and two private route-memory indicators. It receives no world object, coordinates, fixture witness or collision validator. An independent probe checks deterministic decisions, rejection of invalid feature vectors, and equality when an unknown future/world field is added. Hashing before and after rollouts checks that predictor parameters are read-only. The action score is not itself a probability; reported confidence is softmax of the score vector.

Audit arms use the same starts and physics. They compare full teacher, current obstacle probes masked, goal observations and goal belief masked, and learned predictions removed. Masking current probes does not remove historical effects represented by motor feedback. The initial audit is necessary before collection, and checks only the documented inputs and fixtures.

The audit passed on both selected natural11 starts. It completed 2/2 R1 tasks with full inputs and 2/2 with current obstacle probes masked. Removing goal cues or the predictor each yielded 0/2. The full teacher selected six walks, one turn in each direction and 56 stops over 64 ticks.

A separate decision-sensitivity probe used 240 archived H1R.12 local observations. Masking current obstacle cues changed 94 decisions, including 93 of 107 observations with a blocked forward cue. Masking goal cues changed 76 decisions. Removing the predictor changed 155. These are paired input perturbations of recorded observations. They measure action sensitivity, while the open R1 rollouts measure end-to-end completion. [Probe data](performance/h1r13/probe.json)
