# NPC movement diagnostics

Run the historical replay with the checked-in H1R.3 checkpoint and its original evaluation starts. Run the scripted motor gate on seed 73.

```sh
npm run diagnose:npc-movement -- runs/h1r4
npm run validate:npc-movement -- runs/h1r4
```

The selector receives the original observation and, for the movement experiment, the signed forward slope and three short-range clearance flags. The diagnostic recorder receives the decoded survival proposal, resolved motor, proposed and accepted distance, local yaw delta, and refusal reason. Simulation-only telemetry records the cost of the existing position integration. The policy does not receive refusal strings, coordinates, resource identities or the snapshot.

| Motor command | Existing survival proposal | Authoritative result |
| --- | --- | --- |
| WALK_FORWARD | `move` | Requests 0.1 m per tick along the current transported tangent. |
| TURN_LEFT | `left` | Rotates the local tangent by +45°, with zero translation. |
| TURN_RIGHT | `right` | Rotates the local tangent by −45°, with zero translation. |
| STOP | `stop` | Zero translation and ordinary idle metabolism. |
| REST | `rest` | Zero translation and the existing physiological recovery. |

The survival resolver checks plant-only food and drinking interactions before motor execution. Movement validates a bounded displacement, checks the continuous elevation and environmental blockers, then applies ecology authorization. The region tick transports the pose on the existing sphere and commits the resulting position. Stage 0 independently compares the committed spherical displacement to the authorized distance and checks tangent alignment. It exercises flat ground, gentle slope, a tree obstruction and a shoreline. Unsupported command names are rejected before simulation. The existing health and energy model remains in effect. Energy affects physiology and the ecology authorization explicitly reports when terrain energy cost exceeds the actor’s energy.

Clearance sensing uses the same body radius and only a single 0.1 m movement increment at the current heading and ±45°. The flags reveal the availability of those local steps, with ecology authorization still required at execution. There is no route oracle. The CLI fixture search is privileged setup and never enters policy inputs.

## H1R.3 replay finding

The 12 original candidate starts reproduced the reported totals over 224 ticks. The policy proposed 96 harvests, 96 right turns, 11 left turns and 21 drinks. All 96 rejections were harvests with `no plant within reach`. On ordinary starts with reserves, all proposals were harvest. On ordinary starts without reserves, all proposals were right turns. There were zero forward or retreat proposals and therefore zero displacement requests. The reported rejections did not come from walk schema, heading, energy or terrain validation. The resolver converted invalid harvests to stop, so those ticks reached the motion integrator with zero displacement. No harvest produced an item for a later meal.

A separate scripted sequence on held terrain confirmed the existing walk and turn mapping through the committed world. Flat and gentle-slope walks each moved 0.1 m before and after a turn. Near the tree, attempted walks were rejected as `tree`. The shoreline test was rejected as `slope`. A separate automated natural11 probe confirmed `depth` rejection and invalid-distance handling. The corrective experiment narrows P0 exploration to five motor actions, so failed interactions cannot dominate that task.

[Scripted terrain trace](performance/h1r4/stage-zero.json) · [H1R.3 replay trace](performance/h1r4/h1r3-trace.json)
