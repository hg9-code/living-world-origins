# Codex milestone plan

## PHASE 01 (first PR): runnable foundation
Vite/TypeScript/Three.js scaffold, basic procedural natural glade, keyboard/camera/touch fallback, explicit visual placeholder notice, strict typecheck, unit safety-interface tests, CI and Pages. Acceptance: builds/tests locally and CI; low-tech browser scene loads without external backend. **No RL or P2P claimed.**

## PHASE 02: headless sensory POMDP
Seeded toy forest, bounded occluded observations, action schema, memory, physics-independent simulator and replay, hidden-state leak tests. Acceptance: blind policy cannot access resource ground truth.

## PHASE 03: plant foraging RL
Select small baseline algorithm, collect rollouts, train/eval split, measure held-out water/plant foraging, plant-only action shield, reproducible metrics and rollback.

## PHASE 04: social learning and animals
Observer-limited demonstrations, private memory isolation, herbivore behaviour, ecological resource loops; compare isolated vs observed trajectories.

## PHASE 05: local multi-worker learning
Separate inference, experience and training in workers; performance caps on phone, checkpoint storage and model registry. Prove no frame starvation.

## PHASE 06: P2P experiment
Two peers with manual signaling + schema validation, snapshots, unreliable connections, privacy, gates and training job scheduling. STUN/TURN requirements documented.

## PHASE 07: scalable distributed coherence
Authority lease, failover, partition consistency, adversarial inputs, candidate evaluation, rollback, transparent limitations of no permanent backend.

## PHASE 08: visual fidelity and ecology expansion
Licensed photorealistic assets and LOD, richer terrain and seasons, profiling across phone + integrated GPU, measure asset size and bandwidth.

For each phase, Codex must create a reviewed branch/PR, run checks, include demos and measurements, and update README/checklist. No untested massive batch generation.

## Phase 03 progress
Implemented [short-horizon Q-learning and evaluation](RL_EVALUATION.md).
The combined task still fails more than half the time. Before Phase 04,
benchmark repeated feeding and hydration, longer memory and regression
gates across changed visual cues. Social observation and animals are pending.

## Phase 04 progress
The [observational learning study](SOCIAL_EVALUATION.md), shared habitat,
finite resources, calls, scripted wildlife and spectator are implemented.
Communication semantics and deliberate cooperation remain open. Before
Phase 05, benchmark on physical mobile devices, define worker message
validation and backpressure, and test replay equivalence at a worker
boundary. No worker pool or distributed aggregation has been started.

## Phase 05 progress
[Local workers](WORKER_ARCHITECTURE.md), adaptive budgets, model review,
persistence and [benchmarks](PERFORMANCE_BENCHMARKS.md) are implemented.
Before Phase 06, test physical phones, profile sustained foreground load
and resolve the [external trust requirements](DISTRIBUTED_PREPARATION.md).
Peer networking has not started.

## Phase 06 progress
The [single-authority peer lab](P2P_ARCHITECTURE.md) passed independent
same-machine Chromium context tests. Before Phase 07, verify physical
LAN and mobile behavior, authenticate invitations, establish consent
and abuse limits across sessions, evaluate relay costs and design
region failover. Both short candidate updates regressed. Investigate
retention across curriculum changes before promoting new weights.

## Phase 07 prototype

[Meridian](DISTRIBUTED_WORLD.md) delivers a spherical six-face barrier, one transferable region, one viewer and journal recovery for trusted sessions. [Measurements](PHASE_07_BENCHMARKS.md) cover one machine. Before Phase 08 verify physical LAN and mobile use, test heterogeneous numeric replay, strengthen invitation authentication, budget larger snapshots and design coordinator restart and general multi-region scheduling. Phase 08 has not started.

## Phase 08 prototype

All six faces now support delegation one at a time. Optional recovery uses a trusted ledger. See [measurements](PHASE_08_BENCHMARKS.md). Before Phase 09 run the [physical device matrix](CROSS_DEVICE_COMPATIBILITY.md), verify relay behavior and secure deployment, improve high-detail frame pacing, address adversarial verification, validate concurrent leases and broaden route integration. No Phase 09 implementation is included.

## Phase 09 · Experimental cognition
[Paired comparisons](COGNITIVE_EVALUATION.md) and [local demo](PHASE_09_LOCAL_TESTING.md) are ready for review. Before Phase 10 test longer survival across varied layouts, misleading demonstrations, memory drift, physical phones and live multi-peer cognitive crossings with interrupted connections. No reproductive model or cross-generation conclusions.

## Phase 10 · Dedicated host candidate
[Local tests](HOST_RECOVERY_TESTING.md) cover unattended simulation, authority binding, corruption recovery and coordinated migration. Pending physical validation includes TLS between separate PCs, independent failure domains, storage loss and cross-platform replay. Do not treat the single coordinator as replicated consensus.
