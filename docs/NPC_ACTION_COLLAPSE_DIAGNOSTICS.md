# H1R.11 collapse diagnostics

The frozen H1R.10 combined checkpoint selected right turn on all 40 ticks of a new authoritative R1 replay and on all 40 ticks of the repeated O3 fixture. All actions were accepted and displacement was zero. Average winning margins were 0.0328 and 0.0230. Initial, online and target outputs are examined separately.

On its 384 saved replay inputs, the original seeded but untrained network preferred right turn on all 384. The final HMM network still preferred right turn on all 384. In contrast, the local DDQN changed to walk on 222 inputs. Both began from the same biased head. The first HMM training episode chose right 30/40 times under epsilon exploration, the 12 training episodes 272/480 times, and the final replay contained 200 right turns, 113 walks, 21 left turns, 19 stops and 31 rests.

The HMM replay had ten terminal, 84 moving, 29 blocked, 164 visible and 192 remembered transitions. The mean undiscounted reward was roughly −0.0080 for right turns and −0.0699 for walks, an observational comparison with distinct contexts. The existing reward penalized blocked walking and reversals but did not distinguish a series of unnecessary same-direction turns. Mean posterior entropy was 0.695, and replacing the belief inputs with zeros or rotating them between adjacent replay rows changed zero greedy choices. This does not imply the posterior had no effect on numeric Q-values.

Peak online absolute Q was 0.1575 and peak activation 0.399. Mean absolute one-step TD error was 0.0826. Online and target weight norms were 1.218 and 1.217, and the target was 17 updates old. These data point to a strong initialization preference reinforced by the sampled action and reward distribution. They do not demonstrate exploding outputs or an incorrectly implemented Double DQN target. Turning, belief change, cue reacquisition and successful movement are tracked separately.

[Archived replay checks](performance/h1r11/historical.json) · [Frozen reruns](performance/h1r11/diagnosis.json)

Swapping beliefs between saved observations while holding their other feature values fixed changed each action value by 0.00100 on average, with no greedy flips. The two frozen right-turn trajectories accrued only per-step and effort costs, approximately −0.201 and −0.216 over 40 steps. Online and target outputs remained finite throughout those probes.
