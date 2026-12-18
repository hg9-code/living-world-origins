# Architecture (proposed target, phased implementation)

## Module boundaries
1. `world`: seeded ecology and ground-truth state; plants, climate, water, terrain, population.
2. `perception`: line-of-sight/range/occlusion/noise + proprioception/physiology; serializable bounded observations.
3. `agent`: private memory, recurrent belief/policy for partial observability, actions, experience capture.
4. `safety`: authoritative action validator enforcing vegan diet and non-lethal conduct; denial does not leak hidden truth.
5. `simulation`: fixed 20 Hz initial target, deterministic step order, headless tests, snapshot log.
6. `render`: Three.js renderer, glTF assets, PBR, LOD, occlusion/instancing and adaptive pixel ratio.
7. `learning`: isolated train/evaluation, candidate registry, rollback; do not block render loop.
8. `network`: optional WebRTC channels and checkpoint verification; no network dependency for local play.

## Data flow
World truth -> sensor sampling (limited) -> Observation + agent-owned memory -> Policy proposed Action -> runtime safety gate -> accepted action applied by fixed-step simulator -> observed result/reward -> experience replay -> offline or budgeted training -> evaluation -> candidate promotion.

Safety validation may see ground truth but is NOT a sensor. Reward is computed by the environment, not guessed by NPC. Art, physics and NPC reasoning are separately versioned.

## Performance tiers (provisional targets, benchmark required)
- Low phone: 24–30 fps aspiration, fractional render resolution, no active training unless user opts in and budget permits.
- Integrated PC: 30 fps initial goal, bounded NPC detail, Web Workers for non-render workloads where beneficial.
- Desktop GPU: render scale / NPC detail increase; never subtly wider sensory range or altered ecological laws.

## Snapshots
Header: schemaVersion, worldSeed, tick, worldHash, contentVersion. Data: external environment, NPC physiology, memories, policy references separate from model blobs; checksum each transfer. Serialize deterministically and accept only validated schemas. Failing or incomplete checkpoint never becomes authority.

## Reliability
When peers leave, simulation stalls or a peer with validated snapshot and explicit lease resumes. No promise of globally continuous life if every peer offline. Support rollback and fork identification. A distributed authority mechanism requires separate adversarial testing.

## Phase 01 implementation
The browser checks WebGL 2 before loading the renderer. The seeded glade and
camera-relative motion are presentation code only. Distances use metres and
elapsed time uses seconds. No authoritative simulation runs on animation frames.

The policy signature in src/contracts.ts accepts an AgentObservation.
src/observation.ts copies only declared features from already-visible shapes
and freezes nested arrays. This does not implement visibility or occlusion.
Privileged TargetInfo belongs to src/world.ts. Only the validator receives it.
Its reasons are for simulator diagnostics and must stay outside policy input.
Action execution, audit logs, replay and sensor sampling remain future work.

## Phase 02 implementation
The [headless sandbox](PHASE_02.md) separates simulator-owned state and
sensory projection in src/simulation from private cognition in src/agent.
The browser imports neither the sandbox nor its supervisor. Observation,
experience and replay schemas start at version 1.

## Phase 03 implementation
src/simulation/survival.ts adapts the Phase 02 primitives for discrete survival
decisions. src/rl separates inference, collection, reward, episode management,
training, evaluation and checkpoint review. src/watch.ts reads a presentation
projection and runs only inference. scripts/npc.mjs owns training file I/O.
See the [Q-learning design](REINFORCEMENT_LEARNING.md).

## Phase 04
[MultiAgentEnvironment](MULTI_AGENT_SIMULATION.md) owns shared stock, clock,
bodies and conflict order. src/social/protocol.ts separates observation,
decision and personal step contracts. Only the supervisor and Three.js
viewer see the presentation projection. Social inference, exchange choices
and wildlife consume sensory DTOs. The headless study is separate from the
browser's frozen controllers.

## Phase 05
The [worker topology](WORKER_ARCHITECTURE.md) replaces the spectator's
frame-coupled simulation. Independent timers and bounded requests keep
training off the render path. [Scheduling](ADAPTIVE_TRAINING.md) changes
work allocation without altering the deterministic transition function.

## Phase 06
The optional [peer lab](P2P_ARCHITECTURE.md) adds a temporary coordinator,
a helper and [bounded messages](WEBRTC_PROTOCOL.md). The coordinator
retains sole control of its local simulation. The worker and safety
interfaces still mediate every decision. There is no replicated world.

## Phase 07 planet runtime

The [distributed world](DISTRIBUTED_WORLD.md) uses [spherical coordinates](PLANET_COORDINATES.md) and a single journaled barrier. src/planet separates mathematical geometry, region simulation, worker execution, ownership and storage, links, presentation and rendering. The generic peer envelope accepts a bounded region message without importing the planet UI. Old finite experiments retain their own schemas.

## Phase 08

[Generic delegation](GENERAL_REGION_TRANSFER.md) splits one face from the local worker batch. [Verification](DISTRIBUTED_VERIFICATION.md) runs before the existing migration barrier. A [three-seat voting option](COORDINATOR_ELECTION.md) replaces the session journal with a trusted HTTP arbiter. The optional [signaling endpoint](SIGNALING_AND_TURN.md) exchanges SDP only. [Survey navigation](GLOBAL_NAVIGATION.md) uses relative observations. [Rendering](ADVANCED_PLANET_RENDERING.md) consumes public actions and poses.

## Phase 09 · Optional cognition
The planet worker projects local observations and prior-tick gestures, gets a Q1 proposal, invokes the [personal controller](ADVANCED_NPC_COGNITION.md) and applies the existing safety gate. Internal and body sensors supply feedback after the step. The experiment worker is independent. Rendering receives projections, while the coordinator dashboard can inspect a cloned state. Only the coordinator writes final commits.

## Phase 10 · Independent authority

scripts/host/main.mjs loads src/host/engine.ts in Node 24. Each job advances all faces using prior borders, migrates once and seals one versioned world. Region ownership changes preserve actor data. The optional viewer polls a projection. The coordinator replays proposals and persists voting decisions in its own transaction. Protocol 2 is separate from the browser election relay. A maximum of 64 queued operations, bounded response bodies and skipped busy intervals limit load. SQLite writes and replay remain synchronous work on the host. See [authority](HOST_AUTHORITY.md) and [limitations](HOST_FAILOVER.md).
