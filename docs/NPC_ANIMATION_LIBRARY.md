# Humanoid clip inventory

All three LODs export the same 22 in-place skeletal clips. See the [baseline audit and added clips](ASSET_ANIMATION_COMPLETION.md).

| Use | Clips |
|---|---|
| Idle and attention | IDLE, LOOK_AROUND, OBSERVE |
| Ground locomotion | WALK, RUN, SPRINT, CROUCH, CRAWL, STEP_OVER |
| Jump stages | JUMP_PREPARE, JUMP_TAKEOFF, JUMP_AIRBORNE, JUMP_LANDING, RUNNING_JUMP_APPROACH |
| Climb and ledge | CLIMB_TREE, CLIMB_ROCK, CLIMB_CLIFF, HANG, PULL_UP, DESCEND |
| Recovery | REST, RECOVER |

The keys use 30 frames per second with in-place locomotion and local pelvis movement. The asset viewer crossfades poses and supports a head-only observation layer. Contact timing and physical action acceptance remain responsibilities of later simulation work.
