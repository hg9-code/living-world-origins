# Progressive NPC movement learning

The headless experiment reuses natural11, committed snapshots, the survival observation hook and the spherical movement validator. Each group of trials restores a sealed initial world for its seed. The policy reads local terrain and body signals plus episode-private odometry. The turn exercise supplies a relative ±45° instruction anchored to the initial body frame. The observation encoder discretizes own energy, forward slope, near-field clearance flags, contact history, direction and relative heading error.

```sh
npm run validate:npc-movement -- runs/h1r4
npm run train:npc-movement -- runs/h1r4
npm run eval:npc-movement -- runs/h1r4
```

An optional JSON file after the run directory overrides the default training configuration. The defaults are 30 eight-tick episodes, training seeds 73 and 11, an alternate founder on each of those two seeds for frozen engineering gates, and final evaluation seeds 5 and 19. An earlier gate pilot on seed 7 was blocked because natural11 found no safe habitat on continent C. Final holdout seeds are disjoint from training and gate seeds. The Q table is sparse and stage-specific, with deterministic epsilon-greedy exploration, alpha 0.35, gamma 0.85 and initial epsilon 0.30. The exploration decay is anchored to the initial episode budget, which is recorded separately so extending a checkpoint does not reset the schedule. TD uses the last reward without bootstrapping at the finite task horizon. Frozen evaluations verify unchanged parameter hashes.

Reward includes accepted displacement and improvement in personal radial progress. The turn exercise credits reducing relative heading error and moving at the instructed angle. The exploration exercise adds bounded credit for new local odometry tiles. Rejections, repeated failures, unnecessary turning, time and energy expenditure incur a cost. Natural consumption credit is reserved for the final exercise. Physical execution and ecological authorization are independent of this reward.

| Gate | Criterion |
| --- | --- |
| 0 | Scripted motor, committed displacement and rejection checks pass before training. |
| 1 | At least 90% of validation episodes meet both the 90% valid movement-attempt rate and the minimum moving-tick count. |
| 2 | At least 90% of validation episodes end aligned to the relative instruction and traverse at least 0.19 m while aligned. |
| 3 | At least 75% of validation episodes turn, walk at least 0.2 m and block at most once on near-obstacle starts. |
| 4 | At least 70% of validation episodes reach four distinct local odometry tiles with at most one block. |
| 5 | Report accepted natural drinks separately from harvest followed by a meal. The initial engineering gate requires both tasks across their validation scenarios. The existing survival proposal becomes an additional policy action at this stage. The episode starts outside interaction reach with a sensor-visible candidate and a bounded, validated approach, and credits success only after physical movement. A missing fixture counts against the gate. |

Gate validation freezes the model and treats fixture failures as unsuccessful attempts. A failed gate keeps training on the same stage. No stages borrow experience from later stages. The per-stage tables separate task contexts. Transfer across exercises, longer passages, dead ends and safe route retention need further experiments.

`movement-policy.json` stores policy ID, algorithm, observation/action/reward schemas, pinned baseline bindings, seeds, configuration, stage, gate history, parameters and evaluation. The writer replaces only the named experimental file, atomically. Resume validates the checksum, sizes, schemas, finite parameters and configuration. Increase only the episode budget to continue training. The browser and Dedicated Host have no loader for this policy format.

## Default pilot and terrain-controlled follow-up

The initial six episodes and 24 resumed episodes generated 240 authoritative training ticks and 240 nonzero TD updates. They moved 20.9 m across 209 ticks. Only two training walk proposals were blocked. Twenty-six weights in eleven rows were nonzero. The first six records persisted exactly after resume. A checksum-modified copy was rejected before evaluation.

All five frozen engineering checks reached 3/4 on the first walking gate. The failed gentle-slope start allowed the first 0.1 m step and then met an impassable slope. Seven subsequent actions attempted the same blocked step. The default pilot never advanced to the turn exercise. This failure exposed a confound in using a single clear step to choose the basic walking fixture.

The follow-up sets `walkwayMetres` to 0.8. It tests 0.8 m along the initial tangent and 0.3 m along either turned tangent in the privileged fixture setup, using existing clearance, slope and water checks. The NPC still decides each action and every step still passes through authority. The gate thresholds are identical. The corridor cohort measures locomotion skill under a controlled setup and cannot demonstrate general navigation in unconditioned terrain.

The corridor run trained six walking episodes and 24 turn-and-walk episodes, with 240 ticks and 240 nonzero updates. Its walking gate passed 4/4. All four turn-and-walk gate checks achieved 3/4. Successful cases turned in either direction and moved 0.7 m while aligned. On the remaining gentle-slope start, the policy moved 0.8 m but never performed the instructed turn, retaining a 45° error. No obstacle, local exploration or resource-approach training was unlocked.

For a fresh reproduction, save `{"episodes":30,"walkwayMetres":0.8}` to a JSON config and pass it after a new run directory to the training command. Evaluation takes the fixture configuration from the checkpoint.

A next experiment should share relative-heading features across slope and clearance bins and explicitly sample the currently missing slope/cue combinations during training. Evaluate that change on a new holdout cohort after fixing the experiment design. The current small holdout is evidence about this version and should remain frozen.
