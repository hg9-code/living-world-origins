# Balanced exploration

The bounded experiment compares the original epsilon schedule, slower decay, a 0.20 exploration floor, action-stratified replay, and their combination. Additional arms test removing the random Q-head output biases at initialization, local alignment shaping with and without HMM, normalized TD rewards, and a 128-update target interval. These arms start with the same weight seed and are matched by terrain seed and episode round. Target selection remains online argmax with evaluation through the target network and no terminal bootstrap.

Stratified replay first samples uniformly across occupied action bins and then across entries within the chosen bin. The update receives inverse probability weights relative to uniform replay. Each diagnostic minibatch records the probability range, loss, absolute TD error, gradient clipping and target-copy event. No action quotas constrain frozen inference.

Alignment shaping rewards turns that reduce the bearing error of an already sensed or personally remembered cue. A repeated unhelpful turn has a bounded cost. Useful accepted displacement also receives local projection credit. The shaping and fixed normalization arms alter learning targets only. All checkpoints are scored under the same original reward and authoritative motor contract. No policy receives fixture proofs, global coordinates or a scripted path.

The 60-episode budget is shared among ten matched arms. The 0.20 floor did not bind over the six sampled rounds, so the floor-only arm is a reproducibility control in this run. It cannot estimate a behavioral effect of a binding exploration floor.
