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

## Phase 11 · Experimental implementation

|Area|Delivered|Open work|
|---|---|---|
|Ecology|[Stock and recruitment](POPULATION_DYNAMICS.md), seasonal capacity, two-cycle replay|Larger founder sets, calibrated demand and prolonged scarcity|
|Evolution|[Selection](NATURAL_SELECTION.md), [drift](GENETIC_DRIFT.md), bounded lineage and diversity|Repeated environments and confidence estimates beyond the toy cohorts|
|Movement|[Segment validation](TERRAIN_TRAVERSABILITY.md), crossings, exposure, private route memory|More layouts, occlusion fidelity, long-range routing and movement calibration|
|Host|[Local recovery and transfer](TEST_PLAN.md#phase-11-validation), backward loading of old worlds|Remote delegated ecology faces, independent LAN and heterogeneous replay|
|Evaluation|[Local demo](PHASE_11_LOCAL_TESTING.md) and [benchmarks](PHASE_11_BENCHMARKS.md)|Single-world scaling above 20, physical phones and GPU profiling|

Before considering Phase 12, resolve the deployment gates above, measure larger shared-world budgets and test schema evolution, seasonal replays and safety on independent devices. Phase 12 has not started.

## Phase 12A.1R · Partial implementation

Planetary exploration, patch LOD and browser diagnostics are available. See the [acceptance gaps](PHASE_12A1R_TESTING.md#remaining-acceptance-gaps) for terrain realism, physical interaction and scale.

## Phase 12A.1R.2 · Partial implementation

Continuous relief, streamed quadtree terrain, catalog GLB vegetation and rocks, and skinned NPCs are in place for the E-face vertical slice. They come with tests, before/after screenshots and software-rendering measurements. The gate remains open:

- large-scale coastlines still follow the authored fixture;
- host NPC collision does not use the trunk proxies;
- no GPU or mobile measurements exist;
- there is no geomorphing or worker streaming.

See the [gate assessment](PHASE_12A1R2_TERRAIN.md#gate-assessment).

The authority migration adds versioned world rules. New `natural` worlds use authoritative relief and trunk collision, procedural continents and a configurable radius. Old checkpoints migrate explicitly with a report. See [authority migration](PHASE_12A1R2_AUTHORITY_MIGRATION.md).

Since then, the performance and LOD work has added:

- worker terrain and prop streaming ([OPT.2](performance/PHASE_12A_OPT2_REPORT.md), [OPT.2R](performance/PHASE_12A_OPT2R_REPORT.md));
- geomorphed, seam-continuous LOD ([OPT.3](performance/PHASE_12A_OPT3_REPORT.md));
- OPT.4 ([report](performance/PHASE_12A_OPT4_REPORT.md)):
  - incremental LOD selection;
  - level-independent materials;
  - radius-aware depth;
  - the `natural2` world (`continents-2`, `relief-2`, `trunks-2`), with natural oceans and ocean-centred faces;
  - versioned migration with rollback and interruption recovery.

- OPT.4R ([report](performance/PHASE_12A_OPT4R_REPORT.md)):
  - the `natural3` world: exactly three continents (`continents-3`) on a 60/20/20 ocean, mountains and plains split;
  - continent-specific terrain, hydrology and ecosystems (`ecosystems-1`);
  - a species table (`species-1`);
  - spawn regions prepared for future independent populations, without new RL;
  - continent records verified in checkpoints, migration and distributed hosts;
  - second brief, the `natural4` world:
    - highlands (plateaus, mesas, valleys, meadows, tarns) inside the 20 % mountain/hill class;
    - levelled rivers and lake surfaces with waterfalls and rapids, and authoritative fords and deep water (`relief-3`);
    - slope-aware vegetation (`trunks-3`);
    - host-authoritative ibex, hares and 3D birds with skinned GLBs (`wildlife-1`).
  - The second brief is partially accepted:
    - B and C have no humanoid founders;
    - there is no flower asset;
    - some views are weak;
    - SwiftShader only.

- OPT.4R.4-M1 ([report](performance/PHASE_12A_OPT4R4_M1_REPORT.md)):
  - wildlife and collision queries about 2.7× cheaper on the host (natural4), with identical replay;
  - the `natural5` world: founder groups on all three continents (`founders-1`, B on a plateau), broader B grassland plateaus (`continents-5`), alpine flowers, shrubs, cushions and tussocks (`trunks-4`);
  - refined deer, ibex, hare and bird GLBs;
  - natural4 ⇄ natural5 migration and distributed host checks.
  - Not started: vehicles, M2, OPT.5, Phase 12A.2.

- OPT.4R.4-M2 ([report](performance/PHASE_12A_OPT4R4_M2_REPORT.md)):
  - the `natural6` world: rafts, boats and sailboats (`vessels-1`) with seats, animal pens and cargo (`cargo-1`);
  - capacity checked before loading; deterministic hull physics; range exhaustion and drift;
  - voyages planned on real water (sailboat A → B → C → A, coastal boat, river raft);
  - fenced commands, region transfer, mid-voyage checkpoints and host recovery;
  - raft, boat, sailboat and cargo GLBs.
  - Open: synchronous voyage planning, hull-outline planning, landing reservation, no NPC vehicle decisions (no vehicle RL).
  - Not started: OPT.5, Phase 12A.2.

- OPT.4R.4-M2R ([report](performance/PHASE_12A_OPT4R4_M2R_REPORT.md)):
  - the `natural7` world (`vessels-2`): voyage routes planned off the tick (worker threads on the Dedicated Host, time slices in the browser), accepted only for the vessel state they were planned for;
  - hull-aware planning and route following (the physics hull outline, loaded draft and clearance); the sailboat A → B → C → A runs with 0 held moves (M2: 26);
  - berth, landing and cargo reservations; quantity-aware cargo, store piles, seated passengers and boarding transitions;
  - natural6 ⇄ natural7 migration, pending plans in checkpoints, host SIGKILL mid-search and recovery.
  - Open: worker memory (~230 MB per worker with its module loader), inline slices up to ~65 ms in the browser, no vehicle RL, no physical GPU or device measurements.
  - Not started: OPT.5, Phase 12A.2.

- OPT.4R.4-M2R.1 ([report](performance/PHASE_12A_M2R1_REPORT.md)):
  - bundled planner workers (about a quarter of the memory per worker, start 73 ms);
  - plan acceptance at a tick computed from the search's own work (`work-1`); two hosts with worker and inline executors made identical decisions;
  - browser planner in a module Web Worker with main-thread fallback;
  - `npm run demo:lan`: one world, read-only 3D viewers on the local network, host and viewer metrics, worker monitor.
  - Open: no physical second device, phone or GPU tested (all viewers ran on one machine with software WebGL); late results (slower than the work budget) are accepted when they arrive.
  - Not started: OPT.5, Phase 12A.2.

- Phase 12A-S1 survival audit ([audit](FOOD_SURVIVAL_AUDIT.md), [S2 plan](FOOD_SURVIVAL_S2_PLAN.md)): audit only. Food and water are abstract region patches, not the visible plants or terrain water; animals need no food.
- Phase 12A-S2 ([report](PHASE_12A_S2_REPORT.md)): natural8 with `survival-1`, `forage-1`, `fauna-diet-1`.
  - What it adds: food sources are the visible edible plants; harvest, carry, eat and drink are validated by the authority; drinking uses fresh terrain water; animals have diets, grazing biomass and bird feeding; transported food is edible; natural7 ⇄ natural8 migration; bare bushes are drawn without fruit.
  - Open: NPC survival under natural8 is partial: 4 of 11 actors alive after 2400 ticks, the others dead of thirst, all of continent C (fresh water 50–52 m away). The scripted touch-and-hearing forager cannot plan around steep banks. The cold first tick (2.3 s) is close to the 2.2 s host lease. No real-device GPU test.
- Phase 12A-S2R ([report](PHASE_12A_S2R_REPORT.md)): natural9 with `forage-2`. Status: **partial**.
  - What it adds: private spatial memory from the actor's own experience; loop detection and recovery; remembered water before heard water; exact query caches; `engine.warm`, used by the Dedicated Host before its first tick and on standby installs; natural8 ⇄ natural9 migration.
  - Results: 20/33 alive against 16/33 on natural8 (seeds 73, 11, 5); continent C 3/9 against 1/9.
  - Open:
    - seed 73 continent C still dies (the actors end in pockets where the host-truth probe finds no route);
    - two per-actor regressions against natural8;
    - the cold first tick without a warm-up is still 1.8–2.6 s;
    - software GL evidence only.
- Phase 12A-S2R.1 ([report](PHASE_12A_S2R1_REPORT.md)): natural10 (`habitat-1`) and natural11 (+ `reserve-1`). Status: **partial**.
  - What it adds:
    - safe initial habitats on A, B and C (A* paths ≤ 20 m to food and ≤ 25 m to water) and for animals;
    - structured refusal when no safe habitat exists;
    - finite species reserves that are never refilled and are fenced by the authority;
    - natural9 → natural10 → natural11 migration.
  - Results: 22/33 alive on both, against 20/33 on natural9.
  - Open:
    - NPCs still fail to reach water 3–25 m away in some cases;
    - cold creation takes 13–19 s;
    - R512 refused for seed 73;
    - no policy training.
  - OPT.5 and 12A.2 are not started.
  - Not started: OPT.5, Phase 12A.2.

R = 128 is the primary candidate scale for new worlds and R = 512 stays experimental. Existing worlds change only through an explicit migration.

The gate remains open: there are no physical GPU or mobile measurements and no texture maps, and R = 512 performance is unproven on real hardware. **OPT.5 and Phase 12A.2 have not started.**

## Phase 12A.3-H1-P2P · Partial implementation

Started at the owner's explicit request, ahead of the 12A.2 gate.

**Delivered:**
- browser P2P worlds with Raft-style replication, automatic and manual host migration, fencing, IndexedDB checkpoints and a training-worker role;
- tests on one PC: 19/19 multi-browser scenarios, 14 consensus tests, 7 protocol tests, 7 relay tests.

**Open:**
- LAN, internet, STUN/TURN and mobile tests;
- the Pages deployment, which follows a merge;
- long background-throttling soak;
- deploying approved policies through a versioned world rule;
- more than 3 voters in browsers.

See [the failure report](P2P_FAILURE_TEST_REPORT.md).
