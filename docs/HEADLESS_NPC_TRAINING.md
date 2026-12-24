# Headless NPC survival training

`npm run train:survival -- /tmp/origins-survival study` runs the Node study. Use `smoke` for a shorter check, or `eval` to load the checksum-validated candidate from the same directory and repeat held-out evaluation. The output includes `candidate.json` and `report.json`. Run with an explicit output directory to keep experiment outputs separate. The policy file binds its schema, action order, world version and pinned baseline digest to the Q-table.

Each episode creates a seeded natural9 world through the Dedicated Host engine. A single selected humanoid gets a proposed-action override. Other agents and ecological updates use the normal engine. The same regional barrier, terrain movement validator, safe resource interactions and physiological updates execute each tick. No renderer, browser or network peer participates in this loop.

The policy uses bounded discrete bins derived from local needs, sensory cues and the agent's own loop recovery signal. It can defer to the existing controller or attempt forward motion, turns, rest, harvest, eat, drink or stop. TD updates use observed outcomes with a learning rate of 0.18 and discount of 0.92. Action selection is seeded. Training reduces exploration over ten labelled short scenarios. The labels identify experimental starts and needs profiles, with finite berry reserves in the last three starts. They are not independent proficiency gates or ten implemented continuous curriculum levels.

Frozen evaluation reads the learned table and retains the simulation's normal validation. This candidate stays in the experiment; the browser and Dedicated Host still use the pinned default policy. The legacy browser peer training protocol does not exchange or install this residual table.

See [evaluation protocol](HEADLESS_RL_EVALUATION.md).
