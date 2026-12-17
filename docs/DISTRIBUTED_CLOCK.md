# Logical time

A schedules one barrier every 150–300 ms depending on quality while running. Step executes one barrier. Pause lets an in-flight decision settle. All faces pause together. Logical time advances by exactly one per accepted step, independent of RAF and wall-clock offsets. Slow peers slow the simulation. No tick is skipped to catch up.

At t, collect border inputs from t. Compute provisional t+1 in workers. Resolve outgoing actors in E W N S F B order, then append arrivals and validate the entire population. Persist revision + 1 and publish t+1. Spawn and ownership decisions can increment revision without advancing time. The coordinator journal snapshot tick equals the committed tick. A tracks replica acknowledgements and snapshot progress separately.

Replay targets the same code, Q1 and JS numerical implementation. Last-bit differences in trigonometry across engines can cause strict verification to pause. Different browsers have no lockstep guarantee.
