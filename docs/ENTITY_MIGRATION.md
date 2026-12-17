# Migration

A crossing uses session plus tick and actor ID as its logical key. Only one crossing per actor per tick is possible at the configured step sizes. Transfer messages batch the affected delegated population and use UUID request IDs. The last 32 crossings are retained. The source remains in the committed record throughout preparation. Staged arrays are private. Validation checks adjacency, pose, unique identities, required population and policy before journal commit.

A moves the entire actor including transported heading, age, body, contacts, vitals, action, policy version, previous visual bearing, meal count and eight recent private entries. Q1 weights are frozen. There are no additional learned per-actor weights in this mode. Nova and orbit scouts use a controlled movement policy with frozen needs. Neither debug information nor a neighbour's memory enters Q1.

If a face is delegated, B prepares a provisional replacement and acknowledges before A records the decision. Only the committed version can supply the next tick. Reapplying migration to reconciled arrays does nothing. The owner recognises matching prepare and commit retries within its 64-event window. Reused IDs with changed hashes fail. Transport sequence replays are rejected separately. After a lost acknowledgement use [journal recovery](REGION_RECOVERY.md), never replay a tick on speculation.
