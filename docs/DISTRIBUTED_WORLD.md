# Meridian distributed world

Open [the lab](PHASE_07_LOCAL_TESTING.md) with `?planet`. All six spherical cells can run in one browser. A owns the session journal, runs a module worker and has separate ordered WebRTC links to an optional F worker B and viewer C. B must explicitly consent. Only A schedules decisions. C never supplies simulation inputs. The static Pages host has no role after asset loading.

Each tick A sends B the relevant neighbour observations for simulation. B computes F from its private committed state. A independently recomputes F as a safety check, requires an exact serialized match and commits the accepted result with the local cells. This intentionally duplicates CPU work. No peer can submit JavaScript, choose a model, inject an unverified outcome or use the viewer to request private memory. A and the selected B are trusted with private F data. An operator can inspect or copy it. Pair only with trusted operators.

- [Planet geometry](SPHERICAL_WORLD.md) and [cell contents](REGION_PARTITIONING.md)
- [Authority and eligibility](REGION_AUTHORITY.md), [clock](DISTRIBUTED_CLOCK.md), [migration](ENTITY_MIGRATION.md)
- [Replication](REGION_REPLICATION.md), [failure handling](REGION_RECOVERY.md), [measurements](PHASE_07_BENCHMARKS.md)

The earlier glade, learning scenarios and peer trainer remain isolated experiments. The planet prototype reuses sensors, physiology, Q1 and the independent action validator. It does not import historical saves or run online training, full social simulation or a general distributed game server.
