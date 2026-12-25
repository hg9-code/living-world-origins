# H1R.3 headless NPC training

Run the authoritative natural11 engine in Node with the existing experiment hook. The experiment selects one humanoid and proposes actions through the same physics and interaction checks. It does not initialize WebGL or rendering. `delegate` uses local forage-2 exploration. Other actions are walk, turn, stop, rest, harvest, eat and drink.

The residual value function sums seven small tables of categorical terms. This shares updates across related observations without adding a neural runtime. Terms use local plant and water bearings, water at hand, local sound, recent touch and movement, own physiology, recall and personal reserve bins. Raw coordinates, route planner output, exact stocks, other actors' memories and diagnostic checkpoints are outside the inference interface. Exact measured slope and obstacle direction are not new observations in this version. Touch and recent movement supply obstruction feedback.

TD(0) uses a fixed discount with linear epsilon and step-size schedules. Rewards are scaled and clipped, and credit requires natural authorized drinks, meals or harvests, successful local movement or bounded novelty of local cues. Rejections, collisions, loops and health/energy loss are penalized. Emergency reserve depletion and passive thirst relief earn no reward. Novelty tracks observed categories with a per-episode cap. It is not access to geographic map coverage.

```sh
npm run train:npc-headless -- runs/h1r3
npm run eval:npc-headless -- runs/h1r3
```

A third positional argument to the script, after mode and output directory, is a JSON config. Through npm this means a second argument after the output directory. It can override `episodes`, `ticks`, `evalTicks`, `trainSeeds`, `evalSeeds`, `epsilonStart`, `epsilonEnd`, `alphaStart`, `alphaEnd`, `gamma`, `scheduleEpisodes`, `checkpointEvery`, and `evalEvery`. The default budget is six curriculum episodes plus six matched field rollouts, each up to 32 ticks. Training uses 73 and 11, while the evaluation uses 5 and 19. Seed overlap is refused. A matching training restart continues from the last committed episode. To extend training, keep other settings identical and increase `episodes`.

The ordered gates are mapped to actual accepted drinks, recall, return, plant harvest, meals, physiology and survival. Stage 10 requires success from all three founder groups. Blocked fixture attempts do not advance a gate. Each iteration also runs an ordinary founder rollout for unrestricted survival experience. These field rollouts do not advance the curriculum. Checkpoints are atomically written, versioned, bound to the pinned baseline and integrity checked. Evaluation is frozen and verifies that the parameter digest stays unchanged.

## Recorded execution

The six-round run saved a checkpoint after each round. A second invocation loaded that checkpoint and extended the budget to seven rounds. All six prior records were preserved exactly. The combined run advanced 288 ticks across nine runnable training episodes, performed 279 nonzero TD updates and left 221 nonzero weights across 50 rows. Simulation and inference inside the episode loops took 39.05 s, about 7.38 ticks/s, excluding fixture creation and checkpoint I/O.

The nearby freshwater stage passed on both training seeds. The outside-sensory-range stage was blocked by fixture generation, so later curriculum gates were not advanced. Ordinary founder rollouts continued independently, producing four harvests and one meal. Two training episodes included a real natural drink. A tampered checkpoint was rejected by the loader.
