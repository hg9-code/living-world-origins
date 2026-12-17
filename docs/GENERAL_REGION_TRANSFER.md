# Delegating a spherical face

The existing six cube directions are E, W, N, S, F and B. Use New session settings or `?planet&face=N` before connecting. The selected face is fixed for the session, with one remote worker and one optional viewer. Changing the menu starts a fresh page. F remains the default. Dynamic subdivision and multiple concurrent worker leases are outside this prototype.

WorldRegionManager looks up the face in the same canonical ordering used for migration. WorldClock partitions the worker batch by that index. RegionLink handshake v2 checks pinned model digest, seed, radius, role and selected face. Every request is scoped to the link session, world and face. The authority fence also checks sender, increasing epoch on assignment, and exactly the next tick for work. Older planet clients must reload. Existing Phase 06 training links are separate.

- Pause, wait for a current replica and press Assign. Return reverses the transfer.
- Add `&assignAt=10` to delegate at the first synchronized boundary at or after tick 10 during Run.
- Add `&balance` for an experimental load trigger. A barrier over 30 ms and at least two actors on the selected face can trigger a handoff. This uses elapsed time as a proxy. Admission still enforces consent, trial cost, lag, cooldown and latency. It does not choose a globally optimal placement.
- Lost worker authority pauses the entire barrier. Recover validates the latest commit and restores local ownership. Reconnect with a new invitation.

Handoffs are serialized between barriers. No pending entity migration can overlap an ownership change. The durable decision contains the regions, actor memory, resources, tick and recent migration keys. Provisional state is discarded on abort. No separate uncommitted queue is transferred. Spawning on a delegated E requires returning E first. See [migration](ENTITY_MIGRATION.md) and [verification](DISTRIBUTED_VERIFICATION.md).
