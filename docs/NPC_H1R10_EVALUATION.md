# H1R.10 evaluation protocol

Frozen H1R.8 flat Q and H1R.9 hierarchical Q are compared against HMM + tabular Q, DDQN without HMM, HMM + DDQN, and HMM + DDQN without private cue/route features. Removing memory from features preserves the shared reward and physics. No arm uses frame stacking. DDQN arms share initial weight seeds.

Training seeds are 73 and 11. Curriculum validation uses 83 and 97. Final evaluation uses 53 and 67, previously validated in H1R.9 and excluded from this phase's fitting. R2 requires reaching the goal after losing and reacquiring visual contact. Loss can result from terrain occlusion or camera orientation, which the current metric does not distinguish. O3 uses the inherited second encounter and turn proxies, at least 0.65 m travelled, goal distance up to 0.18 m and at most three blocks. The O3 threshold is 75% of planned fixtures. Frozen cross-stage evaluation cannot unlock training.

## Training and gates

The inherited walk/turn policy passed its four retention trials. The bounded study completed 48/48 episodes and 1,920 motor ticks. The first 16 training records in the resumed checkpoint exactly match the saved checkpoint. All three neural arms made 465 minibatch updates and ended with 384 replay entries. Online weights changed after resume, and the estimated HMM changed for each HMM arm. Each HMM observed 492 update opportunities, including episode-initial and terminal observations.

| Arm | R1 training arrivals | Evaluation-world R1 gate | Optimization |
| --- | ---: | ---: | --- |
| HMM + tabular Q | 11/12 | Not the gate candidate | 480 tabular updates |
| DDQN without HMM | 1/12 | Not the gate candidate | 465 minibatches |
| HMM + DDQN | 0/12 | 0/2 at 16, 32 and 48 episodes | 465 minibatches |
| HMM + DDQN without private memory features | 4/12 | Not the gate candidate | 465 minibatches |

Only R1 training was authorized by the measured gates. R2 and O3 below are frozen transfer tests. Dedicated occlusion, detour, O3 and advanced training are blocked. Training arrivals refer to the training poses and do not establish generalization.

## Frozen held-out results

Both worlds generated all eight valid layouts. Each policy ran each layout for 40 motor ticks and was scored under each task definition. R2 reports arrival after cue reacquisition. O3 reports the inherited sequential milestones plus arrival. One 40-tick HMM + DDQN trial repeated with identical actions, beliefs, reward and movement totals. The frozen model and replay digest remained unchanged.

| Policy | R2 completion | O3 completion | R2 reacquired visual contact | O3 second encounter | O3 idle ticks | O3 blocked ticks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frozen H1R.8 | 5/8 | 4/8 | 8/8 | 6/8 | 0/320 | 2/320 |
| Frozen H1R.9 hierarchy | 0/8 | 0/8 | 1/8 | 0/8 | 255/320 | 0/320 |
| HMM + tabular Q | 0/8 | 0/8 | 0/8 | 0/8 | 0/320 | 320/320 |
| Double DQN without HMM | 1/8 | 1/8 | 4/8 | 2/8 | 0/320 | 192/320 |
| HMM + Double DQN | 0/8 | 0/8 | 8/8 | 0/8 | 0/320 | 0/320 |
| HMM + Double DQN without memory inputs | 0/8 | 0/8 | 2/8 | 1/8 | 0/320 | 235/320 |

The full HMM + DDQN chose TURN_RIGHT on all 320 O3 ticks, resulting in zero displacement. The cue returned as the actor rotated. This explains why high reacquisition, low collision and zero idle counts failed to indicate progress. Tabular walk actions were blocked on every tick. The neural-only arm advanced 8.30 m across O3 cases and completed one layout, while the no-memory arm moved 6.80 m and completed none. H1R.8 travelled 25.40 m. These outcomes do not support a beneficial effect of HMM or memory on completion at this training budget.

Nominal 95% Wilson intervals are 30.6–86.3% for 5/8, 21.5–78.5% for 4/8, 2.2–47.1% for 1/8 and 0–32.4% for 0/8. The intervals are descriptive because layouts share worlds. The same fixtures are scored under two criteria, so those results are not independent samples. The 75% O3 gate failed and dedicated R2/O3 training remained locked after the R1 failures. A follow-up can test turn accumulation and a local locomotion prior on fresh evaluation seeds.

[Evaluation](performance/h1r10/evaluation.json) · [Derived metrics](performance/h1r10/summary.json) · [Experimental checkpoint](performance/h1r10/hmm-ddqn-policy.json)
