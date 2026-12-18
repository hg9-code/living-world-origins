# Living World: Origins roadmap

## Phases 01–09 · Delivered experiments

|Phase|Working scope|Evidence and open questions|
|---|---|---|
|01|Browser glade, movement, safety contracts and static Pages workflow|[Demo](../README.md#phase-01-demo) uses illustrative geometry. Device profiling remains open.|
|02|Seeded headless episodes, limited senses, private memory and replay|[Sandbox](PHASE_02.md) uses a finite environment.|
|03|Tabular Q-learning, evaluation and checkpoint review|[Held-out results](RL_EVALUATION.md) show less than half of combined trials succeeded.|
|04|Shared stock, herbivores, calls and observed actions|[Social trials](SOCIAL_EVALUATION.md) do not establish deliberate cooperation.|
|05|[Local workers](WORKER_ARCHITECTURE.md), adaptive budgets and model review|[Benchmarks](PERFORMANCE_BENCHMARKS.md) need sustained phone measurements.|
|06|[Trusted helper experiment](P2P_ARCHITECTURE.md) with bounded jobs|Short candidate updates regressed. Retain evaluation gates and test physical links.|
|07|[Six-face planet](DISTRIBUTED_WORLD.md), journal and first transferable region|[Circuit test](PLANET_CIRCUMNAVIGATION_TEST.md) controls movement. It does not measure learned navigation.|
|08|Any one face can be delegated, with optional trusted election service|[Measurements](PHASE_08_BENCHMARKS.md) leave concurrent delegation, adversarial verification and heterogeneous replay open.|
|09|Private cognition, planning, personal feedback and local reports|[Eight conditions](COGNITIVE_EVALUATION.md) cover controlled tasks. Longer survival, misleading advice and interrupted cognitive crossings need testing.|

## Phase 10 · PARTIALLY IMPLEMENTED

The dedicated host and corrections merged in PR #14. [Validation at de7eb2b](TEST_PLAN.md#phase-10-validation) establishes local operation. **Hold physical deployment approval.**

|Scope|Status|Evidence and remaining risk|
|---|---|---|
|Independent Node host and read-only viewer|Complete for local operation|Ticks, NPCs and ecology advance without clients. Pause, resume, save, stop, restart and viewer recovery passed.|
|Persistence and restore|Complete within the [local trust boundary](HOST_AUTHORITY.md)|Exact committed state recovered from redundant copies. A missing trust binding or loss of all current copies can prevent continuation.|
|Authority and migration|Partial|[Process tests](HOST_RECOVERY_TESTING.md) cover manual import, live handoff, election, partition and cancellation. The coordinator is a single point of failure. Remote durability is asynchronous.|
|Seasonal ecology and census|Complete for the [bounded model](ECOSYSTEM.md)|Stock accounting and deterministic season transitions passed. Fixed actors and replenishment rules cannot demonstrate demographic stability.|
|Cross-device readiness|Unverified|Native Windows/macOS, physical LAN, independent power loss, complete device loss and mobile performance were not tested in this review.|

### Failures and release gates

- The [original audit](PHASE_10_REVIEW_REPORT.md) reproduced duplicate solo authority after directory copying and an HTTP 409 for direct restore. Both regression checks now pass. This does not cover cloning the vault and credentials along with the installation.
- No failures in the current validation set. Before deployment, run the [two-PC procedure](DEDICATED_HOST_MIGRATION.md) in both directions. Compare every paused region, identity, memory and stock, verify stale writes fail, reconnect the viewer and record recovery times. Repeat partition and coordinator restart tests across independent failure domains.
- Exercise power interruption and loss of storage on disposable installations. Define the acceptable recovery point and outage budget before promising remote durability. Measure replay, synchronous storage, transfer and frame costs on [target hardware](CROSS_DEVICE_COMPATIBILITY.md).

## Phase 11 · PLANNED

Work has **not started**. Before changing the model, preserve a reproducible Phase 10 baseline and agree on the following acceptance checks.

|Area|Prerequisite and evidence required|
|---|---|
|Advanced ecology|Specify patch units, habitat inputs, competition and growth limits. Reconcile opening stock, production, intake and closing stock per region through a season change.|
|Evolutionary population systems|Define stable identities, birth, death, lineage and population limits. Budget for the current eight-actor limit per face. Specify how to reject duplicate identities across migration and restart.|
|Long-term environmental dynamics|Specify seeded climate transitions on the committed clock. Compare uninterrupted and restored runs across multiple years, including handoffs at season boundaries.|
|Population adaptation|Distinguish inherited traits, approved model versions, personal learning and observed culture. Test each separately with isolated memories and sensory-only decisions.|
|Ecosystem evaluation|Freeze training and unseen seed sets, controls, sample counts and uncertainty measures. Track survival, population change, depletion, safety denials, CPU, RSS and checkpoint size against the baseline.|

Require a versioned snapshot migration and recovery test before expanding state. Preserve the independent plant-only, non-lethal action gate, private memories and deterministic replay. Review each change on a feature branch with [validation](TEST_PLAN.md).
