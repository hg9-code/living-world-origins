# Humanoid clip inventory

All three LODs export the same nine skeletal clips. The keys use 30 frames per second with in-place locomotion and local pelvis movement.

| Use | Clips |
|---|---|
| Idle and attention | IDLE, LOOK_AROUND, OBSERVE |
| Locomotion | WALK, RUN, SPRINT |
| Pose transitions | CROUCH, REST, RECOVER |

**Unsupported:** CRAWL, STEP_OVER, JUMP_PREPARE, JUMP_TAKEOFF, JUMP_AIRBORNE, JUMP_LANDING, RUNNING_JUMP_APPROACH, CLIMB_TREE, CLIMB_ROCK, CLIMB_CLIFF, HANG, PULL_UP and DESCEND. These names are recorded in the catalog independently of exported animation data. The clips have not been retargeted to a runtime NPC controller or validated against foot contact.
