# H1R.10 evaluation protocol

Frozen H1R.8 flat Q and H1R.9 hierarchical Q are compared against HMM + tabular Q, DDQN without HMM, HMM + DDQN, and HMM + DDQN without private cue/route features. Removing memory from features preserves the shared reward and physics. No arm uses frame stacking. DDQN arms share initial weight seeds.

Training seeds are 73 and 11. Curriculum validation uses 83 and 97. Final evaluation uses 53 and 67, previously validated in H1R.9 and excluded from this phase's fitting. R2 requires reaching the goal after losing and reacquiring visual contact. Loss can result from terrain occlusion or camera orientation, which the current metric does not distinguish. O3 uses the inherited second encounter and turn proxies, at least 0.65 m travelled, goal distance up to 0.18 m and at most three blocks. The O3 threshold is 75% of planned fixtures. Frozen cross-stage evaluation cannot unlock training.
