# Private navigation memory

The sequential task maintains an episode-private heading and local position integrated from committed yaw and movement. It records up to 128 visited cells and 32 failed bearings attached to local cells. Each episode and policy arm starts with its own memory. New local cells earn one novelty credit, stationary turns incur a cost, opposite turns and repeated blocked moves incur additional costs, and revisits earn no novelty credit. The observation path does not carry an absolute position, global coverage or other NPC memories.

This is the memory and reward foundation for autonomous exploration. The standalone exploration exercise requires successful held-out validations for sequential obstacles, corridors, dead-end recovery and mixed terrain. Exploration success should be measured as distinct locally visited cells, with a fixed step budget and a separate cap on blocked and repeated moves. Until the preceding gates are demonstrated, no autonomous exploration training is authorized.

The proposed first exploration trial uses a 40-tick window. A run succeeds if the NPC commits movement into at least 12 distinct local odometry cells with at most two blocked movements and eight revisiting steps. It must pass at least 70% of a separate held-out cohort. This specification is recorded before any exploration trial and remains unvalidated in this phase.
