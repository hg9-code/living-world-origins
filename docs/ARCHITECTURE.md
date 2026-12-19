# Living World: Origins architecture

## IMPLEMENTED ARCHITECTURE

### Which process owns the clock?

|Entry point|Authority and storage|Presentation|
|---|---|---|
|[Browser client](../src/main.ts) with no query|Local exploration and camera motion|Three.js glade with a WebGL 2 check|
|Browser with `?npc`, `?ecosystem` or `?peers`|Separate finite experiments with local controllers and optional worker or peer jobs|Policy comparison, shared habitat or [peer lab](P2P_ARCHITECTURE.md)|
|Browser with `?planet` or `?COGNITIVE_LEARNING_DEMO`|[Browser clock](../src/planet/clock.ts), region workers, IndexedDB or an optional trusted service|Interactive planet with optional personal cognition|
|`npm run headless`|[Finite sandbox](../scripts/headless.mjs) runs ten episodes and exits|Terminal output|
|`npm run sim:host`|[Node 24 entry point](../scripts/host/main.mjs) owns a solo world or runs a coordinated role with local storage for stateful roles|Terminal controls and an optional [read-only browser](../src/host/view.ts) at `?host`|

The static Pages build serves the client. The dedicated process loads the [TypeScript engine](../src/host/engine.ts) through Vite, closes the loader and runs without DOM, Three.js rendering or WebGL. It needs a full dependency installation. Browser-only worlds remain independent when the host is offline.

### Spherical planet and distributed regions

[Geometry](../src/planet/geometry.ts) maps positions on a sphere to six faces. Local tangent motion crosses face boundaries. [Nova's controlled circuit](PLANET_CIRCUMNAVIGATION_TEST.md) exercises continuity over 120 ticks. Each step reads the previous border observations, [simulates regions](../src/planet/simulation.ts), then [migrates actors and validates a single snapshot](../src/planet/state.ts). A committed frame has one tick and unique actor identities.

The browser can [delegate one selected face](GENERAL_REGION_TRANSFER.md) over WebRTC. The coordinator [checks the result](../src/planet/verification.ts) before committing. The [browser election option](COORDINATOR_ELECTION.md) uses a trusted [relay](../scripts/relay.mjs). [Signaling and TURN](SIGNALING_AND_TURN.md) have separate deployment requirements. The dedicated leader computes all six faces locally. Its protocol 2 coordinator and ledger are independent of browser voting and discovery.

### NPC cognition, reinforcement learning and ecology

The [headless sandbox](PHASE_02.md) separates sensors from private memory. [Tabular Q-learning](REINFORCEMENT_LEARNING.md) separates collection, optimization, evaluation and checkpoint review. [Workers](WORKER_ARCHITECTURE.md) can schedule bounded learning jobs outside rendering. The [multi-agent field](MULTI_AGENT_SIMULATION.md) has its own shared stock and observation experiments.

The dedicated engine verifies the pinned [Q1 model](../public/models/q1.json). Both Ferns use [private cognition](ADVANCED_NPC_COGNITION.md) with local observations, remembered cues, planning and individual feedback. Visible actions and audible reports can inform decisions. A shared table never grants access to another mind. The [safety gate](../src/safety.ts) checks proposals before execution. Humanoid nutrition is plant-only. Hunting, deliberate killing and lethal defense are prohibited. Rewards cannot override the gate. Diagnostic state stays outside policy inputs.

The initial population also includes Nova and two scripted grazers. Each face has finite plant and water stock capped at three per patch. [Dedicated seasons](../src/host/ecology.ts) derive from seed, face and committed tick. Four 600-tick phases alter temperature and plant renewal. Water replenishes every 30 ticks. The [census](ECOSYSTEM.md) counts living actors, stocks and cumulative intakes. Offline planet sessions retain their own renewal schedule.

### World persistence and checkpoint recovery

The [store](../scripts/host/store.mjs) commits a format-2 record and external authority head in one SQLite transaction. The world v1 snapshot contains session, revision, events and six regions with seed, tick, ownership epochs, actors, vitals, memories where present and patches. Seasonal phase is derived. Keep the matching model available separately.

The vault binds the canonical path and authority scope. Recovery checks the expected sequence and digest against primary, mirror and vault payloads, then validates the enclosed state. Losing all current copies blocks continuation even if older rows exist. [Solo restore](HOST_AUTHORITY.md) uses this bound head. A detached fork receives a new identity. Graceful shutdown writes a final record for stateful roles. There is no catch-up during downtime.

### Coordinator election, host migration and network communication

1. A and B can lead. W only votes. The [coordinator](../scripts/host/election.mjs) requires two fresh seats, including the candidate, matching votes and a current committed hash. The 2.2-second freshness window alone cannot promote a host.
2. The coordinator verifies leader, boot, term, majority and predecessor, replays the proposal and durably commits before [members](../scripts/host/member.mjs) finish replication. Loss of quorum stops progress after detection. Coordinator recovery requires the original ledger and vault.
3. [Manual migration](DEDICATED_HOST_MIGRATION.md) exports a private file before fencing. Verify the pending target and digest before stopping A. The operator transfers the file securely. B must import the matching state and obtain ownership. Live migration uses replication. A pending transfer blocks tick commits. Activation changes term and face epochs while preserving the tick. [Cancellation](HOST_FAILOVER.md) requires another election.
4. [Transport controls](../scripts/host/security.mjs) require TLS outside IPv4 loopback, separate member secrets and authenticated local commands. The viewer polls the same origin's public `/state` projection with a 500 ms delay between requests. The [client](../src/host/client.ts) checks session, seed, radius, monotonic term, revision and tick, face order and unique actors. It retries the configured endpoint. Moving the coordinator URL requires operator action.

### Performance monitoring

The host requests a 250 ms interval by default and skips busy intervals. The queue is bounded at 64 operations. Status reports CPU time, RSS, tick, queue and step diagnostics, with transfer counters on members. [Measurements](HOST_RECOVERY_TESTING.md) separate in-memory advancement from process recovery. Rendering quality and [worker budgets](ADAPTIVE_TRAINING.md) must preserve sensory and safety semantics.

### Phase 11 ecology mode

The [local chart](../src/biosphere/demo.ts), headless trials and dedicated ecology model use the same advance function. Region simulation receives the optional private life extension. Prior borders, local decisions, [physical authorization](../src/biosphere/navigation.ts), region fencing, [turnover](../src/biosphere/population.ts) and migration occur before sealing. Directed travel uses separate bounded landmarks. The public view adds aggregate ecology only. See [model and persistence](ADVANCED_ECOLOGY.md).

## KNOWN LIMITATIONS

- The trusted coordinator serializes writes. Voting does not guarantee synchronous storage on two devices. Full installation cloning, malicious administrators and loss of all current payloads exceed the recovery contract.
- Private snapshots require trusted storage and transport. A checksum cannot authenticate a sender. Restrict public state access at the network boundary.
- Synchronous replay and SQLite writes compete with tick execution. Legacy validation caps each face at eight actors and the serialized world data at 64,000 JavaScript string units. Ecology allows up to 20 records across all faces and keeps the same serialization bound.
- Local tests cover processes and loopback TLS. Physical LAN, platform-specific locking, heterogeneous replay and sustained mobile rendering remain unverified.

## PLANNED ARCHITECTURE

Replicated coordinator storage, concurrent ecology face delegation and automatic endpoint discovery remain open designs. See [remaining gates](ROADMAP.md).

## Planet exploration renderer

The 12A.1R route partitions presentation meshes over the authoritative cube-sphere grid. Camera input drives display-only patches and a separate terrain-grounded observer. Read the [exploration contract](PHASE_12A1R_TESTING.md).

Since 12A.1R.2 the patches are a quadtree over continuous face coordinates. They are sampled from `src/biosphere/relief.ts`, a headless deterministic elevation field anchored to the ecological cells. Vegetation and rocks come from `src/biosphere/flora.ts`, a headless seeded placement that also provides collision proxies. `src/biosphere/library.ts` loads and instances the catalog GLBs in the browser.

Relief and flora are deterministic functions of the seed, the radius and the world model, so camera LOD cannot change them. See [12A.1R.2](PHASE_12A1R2_TERRAIN.md).

Since OPT.2, patch geometry comes from the pure, Three-free builder `src/biosphere/patch-build.ts`. In the browser, terrain module workers (`src/biosphere/terrain-worker.ts`, role `terrain` in the worker protocol, no Web Crypto requirement) build patches. The event-driven priority scheduler `src/biosphere/patch-scheduler.ts` dispatches them through `WorkerManager`, independently of the frame rate. The render loop only updates the wanted set and commits finished arrays under a per-frame budget. Without workers, the same builder runs on the main thread. Worker output is presentation only and byte-identical to the main-thread build. See [OPT.2](performance/PHASE_12A_OPT2_REPORT.md).

Since OPT.2R, props of shown patches travel through the same queue and workers.
- **Builder.** The pure prop builder (`src/biosphere/prop-build.ts`) runs the unchanged `flora.within` placement query and packs column-major instance matrices, grouped by GLB asset. It is byte-identical to the former Three.js arithmetic.
- **Priority.** Prop jobs (protocol job `props`) rank after refinement terrain: P2 near, P3 far.
- **Main thread.** It only creates `InstancedMesh`es over the shared library geometry and materials, under the same commit budget. Old props stay shown until their replacement commits.
- **Shader warm-up.** `src/planet/shader-warmup.ts` prepares every terrain, water, GLB-instanced, skinned and shadow-depth program before the first visible frame. It calls `renderer.compile()`, waits on a WebGL2 fence without blocking, then does one 1×1 canvas render. `?warmup=off|sync|async` selects the mode for A/B measurement.

See [OPT.2R](performance/PHASE_12A_OPT2R_REPORT.md).

Since OPT.3, LOD transitions are geomorphed and patch seams are continuous. All of it is render geometry; relief, flora, collision and the builder's arrays are unchanged.
- **Render-only patch data.** `src/biosphere/patch-morph.ts` derives three arrays from each built patch, in the worker next to the patch:
  - seam-continuous border normals (central differences over one extra row of relief samples, taken on the neighbouring face's grid beyond a cube-face edge);
  - per-vertex parent-surface targets, with side bits on odd border vertices;
  - the matching normals.

  It also provides a nested-phase render index. The builder's alternating diagonal does not nest between levels, so the renderer draws the opposite phase, in which every child lies exactly in its parent's triangles.
- **Vertex shader.** The terrain shader blends position and normal towards the target by a per-patch factor (`uMorph`) and a per-side factor (`uSide`). Patches in different states use separate materials that share one GL program.
- **Quadtree (`mesh.ts`).**
  - The split test works on projected size, scaled to the viewport (`setView`). Merges use hysteresis (`mergeFactor` 1.25).
  - The wanted tree is 2:1 balanced, so every coarser-neighbour side is stitched exactly by the one-level edge morph.
  - Refinement steps through every level: children are inserted at their parent's shape (morph 1) once the parent shows its own unstitched shape, then settle to 0.
  - Coarsening keeps the finer patches shown while they morph to 1, then swaps them for their parent, requesting missing intermediate parents and the target's props ahead.
  - Side factors ease over time.

  `?geomorph=0` restores the pre-OPT.3 instant swaps. See [OPT.3](performance/PHASE_12A_OPT3_REPORT.md).

### Versioned world model

Since the 12A.1R.2 authority migration, a version 2 checkpoint names its rules in `world = { geography, terrain, collision }`:

- **Geography:** `fixture-1` or `continents-1`.
- **Terrain:** `cells-1` or `relief-1`.
- **Collision:** `cells-1` or `trunks-1`.

`src/biosphere/authority.ts` is the only lookup for these rules. It serves the simulation, navigation, body placement, the migration and the renderer.

Version 1 checkpoints keep the legacy rules: fixture cells with cell-only collision.

Migration is explicit and reported (`npm run world:migrate`), and a radius is chosen per world from fixed presets. See [authority migration](PHASE_12A1R2_AUTHORITY_MIGRATION.md).
