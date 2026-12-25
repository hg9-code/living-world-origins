# Natural11 integration

The source is commit [e8ace78](https://github.com/hg9-code/living-world-origins/commit/e8ace787552f644a740f128576f1dd583743708d) on the upstream Safe Survival branch. H1R cherry-picks it onto the H1 P2P revision. README and changelog conflict resolution kept both histories. The P2P world selector retains its previous default and offers natural10 and natural11.

Natural10 applies Safe Habitat on creation. Natural11 adds one bounded emergency reserve per entity. An invalid habitat produces a structured refusal. The browser worker uses the same model registry and engine as the dedicated host. P2P simulation still uses the existing checkpoint and consensus path.

The existing explicit checkpoint migration supports natural9 → natural10 → natural11. It preserves identities and positions and grants emergency reserves once. The checkpoint suite checks that used reserves cannot be refilled by an authority update and that natural8 and natural9 trajectories retain their pinned digests. Migrations and new-world creation have different habitat semantics. Creating a new world can reject a seed, while migrating an existing world never relocates its entities.

[Safe Habitat](SAFE_HABITAT_INITIALISATION.md) · [Emergency Reserves](EMERGENCY_SURVIVAL_RESERVES.md) · [Source revision report](PHASE_12A_S2R1_REPORT.md)

## Focused migration and replay check

A natural9 checkpoint at tick 8 went through natural10 and natural11 on Node 24. All 11 NPCs and 29 wildlife retained identity and state, with one reserve per entity. The migration's existing terrain re-seating adjusted wildlife altitude by at most 0.0000184 m. The check also rejected same-rule migration, replayed the next tick to an identical checkpoint hash and transferred authority with every regional epoch incremented and entity state unchanged.

The migration CLI suite passed checkpoint validation, rollback, interrupted writes and the natural9 → natural10 → natural11 conversion. Its final host startup probe reached its original ten-second deadline during the concurrent run. An isolated retry imported the same migrated file and paused at tick 10 in eight seconds. The probe now allows up to 60 seconds for startup and checks the paused state explicitly.
