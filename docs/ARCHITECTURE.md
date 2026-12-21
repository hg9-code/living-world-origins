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

- **Geography:** `fixture-1`, `continents-1`, `continents-2` (OPT.4), `continents-3` or `continents-4` (OPT.4R).
- **Terrain:** `cells-1`, `relief-1`, `relief-2` (OPT.4) or `relief-3` (OPT.4R highlands).
- **Collision:** `cells-1`, `trunks-1`, `trunks-2` (OPT.4) or `trunks-3` (OPT.4R highlands).

A `continents-3` world also names `ecosystem` (`ecosystems-1`) and `species` (`species-1`); these two keys exist exactly when the geography is `continents-3` or `continents-4`. The `natural4` preset (`continents-4`, `relief-3`, `trunks-3`, `ecosystems-2`, `species-2`) adds `fauna: wildlife-1`; that key exists only on natural4 worlds, and hosts refuse any other mix.

Released rule ids are frozen: a change in output gets a new id (for example `continents-4`), never an edit of an existing one. Hosts reject ids they do not know, so an older host refuses a newer world instead of misreading it.

`src/biosphere/authority.ts` is the only lookup for these rules. It serves the simulation, navigation, body placement, the migration and the renderer.

Version 1 checkpoints keep the legacy rules: fixture cells with cell-only collision.

Migration is explicit and reported (`npm run world:migrate`), and a radius is chosen per world from fixed presets. See [authority migration](PHASE_12A1R2_AUTHORITY_MIGRATION.md).

#### Survival rules (natural8, Phase 12A-S2; natural9, Phase 12A-S2R)

`natural8` adds three keys: `survival` (`survival-1`), `forage` (`forage-1`) and `diet` (`fauna-diet-1`). They exist only together. `validModel` accepts them only as natural8, or as natural9 (`forage-2`), and refuses any other mix.

`natural10` adds `habitat: "habitat-1"` (host-side safe initial habitats, [design](SAFE_HABITAT_INITIALISATION.md)); `natural11` adds `reserve: "reserve-1"` (finite emergency reserves on `Actor.reserve` and `Wild.reserve`, fenced against refills, [design](EMERGENCY_SURVIVAL_RESERVES.md)). `validModel` accepts these keys only as exactly natural10 or natural11.

`natural9` replaces forage-1 by `forage-2`: each actor's foraging memory gains a private, bounded `CognitiveMap` (remembered drinking, harvest and stuck places, walked 4 m tiles, its own recent trail, wall-following and escape state). The decision reads it only as bearings and distance bands (`NavView`); nothing of it comes from the world, and it is never shared.

- Food is the edible flora: sources are keyed by placement id, and only depletion deltas are stored (`Region.food`).
- Grazing uses per-cell biomass deltas (`Region.biomass`).
- NPCs carry food in `Actor.carry` and keep a foraging memory in `Actor.forage`. Animals carry `hunger` and `thirst`. The planet keeps one `survival` record.
- The abstract S1 patches still exist in the checkpoint but are not used for food or water on natural8.

See [FOOD_SURVIVAL_ARCHITECTURE.md](FOOD_SURVIVAL_ARCHITECTURE.md) for the tick order, fences, migration and the cold-start cache warm-up (`engine.warm`).

#### Resource sites and natural geography (OPT.4)

Each region's canonical resources (one plant patch 2 m and one water patch 3 m from an anchor) and its founding actors are placed around a **resource site**, given by the geography (`Geography.site(face)`):

- `fixture-1` and `continents-1`: the face centre. These are the original checkpoint coordinates, bit for bit, so legacy, compatible and natural checkpoints validate as before.
- `continents-2`: a deterministic land cell of the face. It is the cell nearest the centre whose ring of 3 cells is open land and free of rock cells, falling back to rings of 2, 1 and 0. Nothing forces land at face centres, so oceans, ocean-centred faces, islands and peninsulas are allowed. A face with under 5 % land would receive one island at its highest point (this never triggered on seeds 1–9 and 73).

`initial(world, face, owner, model)` and `validateRegion(..., model)` take the model, so region validation in the host checkpoint path (`validateWorld`, `migrate`) checks resources against the world's own sites. Resource identity is (region, index, kind): a migration may move a patch's anchor, reported, but never its kind or stock.

The `natural2` preset is `continents-2` + `relief-2` + `trunks-2`:

- `relief-2` multiplies relief by (R/32)^0.6. It adds metric-scale hills and rock detail (weight 0 at R = 32, full from R = 128), deepens beds (fords keep their wadeable depth) and narrows channels in cell units on large planets. At R = 32 it equals `relief-1` exactly.
- `trunks-2` places round((R/32)^0.75) times more vegetation candidates per cell axis, and clears 4.5 m around the sites instead of around the face centres.

#### World migration safety (OPT.4)

`npm run world:migrate` never writes over its input or an existing output:

- it writes a backup (mode 0600) named after the source hash;
- it runs the migration twice and requires identical bytes;
- it verifies the result by restoring it, then publishes it as `<out>.partial` followed by an atomic rename, with the report written last;
- stale `.partial` files from an interrupted run are discarded by the next run.

`--rollback <backup> --out <new>` checks the backup's content against the hash in its name and its checkpoint integrity, then restores it byte for byte to a new path.

For actors that cannot stand under the new rules, `--stranded anchor` moves them to the nearest standable point around their region's site (rings out to 40 m, reported). `hold` and `nearest` behave as before.

#### Three continents and ecosystems (OPT.4R)

`continents-3` (`src/biosphere/continents3.ts`) builds land from three continental plates instead of free noise:

- **Plates.** Plate centres sit on a seeded, randomly rotated tetrahedron (109.5° apart). Each plate has its own elongation axis, so continents cross several cube faces and their outlines do not follow face edges.
- **Land field.** The continuous land field is `f(v) = min(s₁ + coast noise, s₁ − s₂ − strait)`, where s₁ ≥ s₂ are the two highest plate scores at the domain-warped point. The second term is negative on the whole bisector between two plates, so two continents can never touch in the continuous field. The cell classes are the sign of `f` at cell centres.
- **Calibration.** Plate offsets are calibrated with true cell solid angles (cube cells are not equal-area) so that land shares are A 40 %, B 35 %, C 25 % and the ocean covers 60 %. The two continent identifiers are fixed by this order.
- **Validation and retry.** A layout is accepted only if each plate's largest landmass holds at least 85 % of its land, every other landmass is under 2 % of all land, and no land of two plates lies within two cells. Otherwise the next of eight seeded rotations is tried; seeds 1–19 and 73 pass on the first or second.
- **Terrain classes.** A ruggedness field mixes the profiles of the plates (ridge frequency and amplitude, hills, highland plateau) and is zero at the coast. Its area-weighted median over land splits mountains/hills from plains, so each covers 20 % of the planet while the shares differ per continent. Upper quantiles of the mountain class become scree, ridge and cliff cells; low-noise bands become passes.
- **Hydrology.** Priority-flood drainage (shared with continents-1/2) and flow accumulation; rivers form above each continent's threshold flow.
  - Each river is classified into headwaters (traced up to the source), junctions, main rivers, floodplains, mouths and estuaries.
  - Rapids and waterfalls come from the drop of each reach. They are always deep water, never fords.
  - Enclosed water bodies are lakes.
  - Drainage ends at water of its own continent, so no river crosses an ocean gap.
  - The water surface stays at sea level: rapids and waterfalls are authoritative hydrology classes, not elevated water surfaces.
- **Forests.** Forests come from a rainfall index: continent rainfall, noise, river moisture and orographic lift.
- **Configuration.** Everything is configured in `continents3Config`. Changing the configuration requires a new geography id.

The geography exposes its `atlas`: per-cell continent, landmass (continent or island), terrain class, rainfall, hydrology flags, downstream cell and flow, plus continuous `continentAt(v)` and plate weights.

`src/biosphere/ecosystems.ts` derives everything ecological from the atlas through configured rules:

- `habitatAt(v)`: continent, landmass, terrain class, biome, rainfall, temperature (latitude, elevation and continent offset), fresh water and hazards (flood, rapids, waterfall, rockfall, cold).
- `continentOfRegion(face)`: area shares of each continent and the ocean in an authority region. A continent spans several regions and a region several continents. Continent membership never replaces region ownership, epochs or authority.
- `species-1`:
  - flora reuse the GLB catalog;
  - humanoids and deer are the simulated fauna;
  - ibex and hare are prepared definitions only;
  - deer, ibex and hare have no models.
  - Every food source is a plant.
  - The species distribution, cells and populations, follows from habitat suitability on each species' continents.
- `spawnRegions` / `spawnPoint`: one suitable spawn region per continent (open land with water and food nearby, no hazard). The caller picks a standable point inside it with the authoritative rules.

These are host-side planning tables, prepared for future independent populations. Today's per-region ecology, founders and grazers are unchanged, and NPCs receive none of this data (their memories are identical to natural2 worlds).

**Checkpoints.** A natural3 checkpoint records its continents (ids, plate centres ×1e5 and land shares in ‰) in `Planet.continents`. Every restore recomputes them from the seed and rejects a mismatch, a missing record, or a record on a non-continents-3 world. A migration to natural3 adds the record and leaves actors where they are unless the stranded policy moves them (reported). A migration away from natural3 removes the record and says so in the report.

**Distributed hosts.** Terrain workers and every host rebuild the same atlas from the seed and the geography id. `check-host.mjs --world natural3` asserts identical continent records on every replica, and the geography digest covers the atlas across processes.

**Debug overlays** (natural3 page, "Lớp chẩn đoán"): continents, species richness and spawn suitability. They are presentation-only equirect textures on a sphere drawn from orbit.

#### Highlands, water surfaces and wildlife (OPT.4R, natural4)

`continents-4` reuses the continents-3 plates, calibration and 60/20/20 split unchanged, then shapes the mountain/hill class into landforms (`atlas.landform`): ridge, scarp, plateau, mesa, valley, alpine meadow and tarn. Plateaus, mesas and valleys stay inside the mountain/hill class; there is no fourth category. Each continent has a highland profile (`continents4Config`): A forested plateaus and broad valleys with large rivers, B grassland plateaus and mesas, C rocky plateaus, alpine meadows, steep valleys and tarns.

- **Elevation.** Plateaus are flat-topped tables with scarp edges, mesas are small isolated tables with cliff rims, and valleys are carved along the river network. The field stays continuous: nothing follows cell edges.
- **Hydrology.** Priority-flood lakes (tarns) fill depressions to a level spill height. Each river cell has a water level (`atlas.level`) that never rises downstream. Steps above a threshold become rapids or waterfalls. Rivers start at springs and headwaters and end at a mouth or a tarn; a river whose path reaches neither is dropped.
- **relief-3.** Samples add `water` (surface elevation), `current`, `fall` and `open` (plateau, meadow and valley grass). River and lake surfaces are drawn at their own level from the patch builder, with banks cut so that water never covers dry ground. The authoritative `water(v)` gives depth and current: deep or fast water blocks walkers, and fords do not.
- **trunks-3.** Vegetation is placed by slope, support and moisture. A plant stands only on supported dry ground below a cliff slope, and tilts slightly with the ground. Trees expose `height`, `perch` and `canopy` (`treeShape`) for birds and the sight queries.
- **Materials.** Under relief-3, open highland grass softens the height rock term, sand stays on sea coasts, and meadows stay green below the snow line. Other reliefs are multiplied by exactly 1 and stay byte-identical.

`species-2` / `ecosystems-2` add the highland biomes (plateau grassland, highland forest, alpine meadow, rocky summit, mountain valley, mesa summit) and species with locomotion (`walk` or `fly`), nesting and size. Diets stay plant-only.

**Wildlife (`wildlife-1`, `src/biosphere/wildlife.ts`).** Ibex, hare and three birds (finch, chough, gull) are host-authoritative entities stored in their region (`Region.wildlife`), stepped with the region tick:

- **Walkers.** Ibex and hare choose locally among five headings, under the same `blocked` rules as NPCs plus their own slope caps. Ibex reach steeper rock than hares; neither swims or crosses deep water.
- **Birds.** Birds are 3D agents with states takeoff, flap, glide, soar, land, perch and nest. Each substep keeps the bird above the terrain, water and canopy floor (`floorAt`); slope lift and thermals give soaring. A bird lands on its own perch tree, on open ground with a clear sky, or on a cliff ledge for choughs, and goes around after refused approaches.
- **Perception.** Every choice uses a bounded perception radius around the entity: no global map.
- **Bounded motion.** Speed is bounded per species (`wildMaxStep`). `RegionAuthorityManager.fence` rejects a step that teleports, duplicates or ages an entity wrongly.
- **Regions.** Entities move between regions on migration (`fauna.crossings`).
- **Turnover.** Walker births and deaths keep the populations bounded.

**Populations.** `Planet.populations` records one spawn region per continent (`populationRecords`), recomputed and verified on restore. Founders are still placed by the existing region-site rule, and no new RL is involved.

**Assets.** `scripts/assets/generate-fauna.mjs` writes deterministic skinned GLBs (bird-01 with 12 joints, and deer-01, ibex-01, hare-01 with 14) with their clips. `validate.mjs` checks them strictly (category `creature`), and `creature-pose-check.mjs` checks the poses. The renderer maps each authoritative state to a clip and interpolates poses between ticks; animation never moves an entity.

**Migration.** `world:migrate --model natural4` adds wildlife and population records. Migrating back to natural3 lists every removed entity in the report. NPC identity and memory are unchanged.

#### Continental populations, plateaus and alpine plants (OPT.4R.4-M1, natural5)

`natural5` = `continents-5` + `relief-3` + `trunks-4` + `ecosystems-2` + `species-2` + `wildlife-1` + `founders-1`. Each new rule id exists only inside this preset (`validModel`), and natural4 worlds change only by explicit migration.

- **`continents-5`.** The continents-4 generator with CONTINENT_B's profile changed (`continents5Config`): a lower plateau threshold and a `plateauSpread` offset (broader tables), more and wider mesas and a `rampBias` (more gentle access routes). The optional profile fields default to 0, so continents-4 output is unchanged. Landforms never change a cell's terrain class: the continent layout, classes and the 60/20/20 split equal continents-4, and A and C have identical highland statistics.
- **`trunks-4`.** trunks-3 plus an `alpine` layer (index 5, density 2): flowers, dwarf shrubs, cushion plants and tussocks on meadows, above the treeline, on plateau and mesa grass, along valleys and on scree and ridges. It uses the trunks-3 base pipeline (habitat, slope ≤ 38°, support samples, base at the lowest one, ground-following tilt) and is decorative: no footprint, no collision. Older rules skip the layer in `within` and the renderer requests it only under trunks-4, so their prop keys and bytes are unchanged.
- **`founders-1` (`src/biosphere/founders.ts`).** `founderSites(seed, radius, model)` is host-side, deterministic and cached:
  1. For each continent and face, up to 8 spawn regions (`spawnRegions` with a face filter and, for the highland continent B, a plateau filter), best first.
  2. Inside a region, `spawnPoint` tries points until one passes `check`: the point and its continent (`habitatAt`), a food biome without hazards, `standable(0.4 m)` and dry, slope ≤ 20° over 1 m, both resource patches (+2 m, −3 m) standable and reachable (`blocked`), the founder ring (1.6–3.6 m) standable and reachable, and ≥ 60 % of a 6 m disc reachable by 1 m grid moves (BFS through `blocked`).
  3. A depth-first search gives every continent its own face, non-shared faces before E and F (which hold Nova, Fern and Deer).
  `siteFrame(seed, model, face, radius)` returns the founder site for a founder face, so `initial()` puts the region's two resource patches and its founders together; founders forage those patches like Fern-E/F. Founders (`Kin-A1`…) are `pinned` NPCs with their own minds (`upgradeMinds`), private memory and bounded observations; they get no atlas, map or route. `foundersConfig` sets the group sizes (1–3, region and life caps) and the minimum radius (128 m: at R32 no safe C site exists).
- **Validation.** `Kin-[ABC][1-3]` ids are legal only in founders-1 worlds; their policy is `pinned` and they may carry a brain. Without ecology every founder must exist; with ecology `validLife` counts them as founders (5 + founders + births − deaths). `Planet.populations` lists them per continent (the existing `populationRecords`).
- **Migration.** `migrateWorld` to natural5 adds the founders (fresh minds; founder genomes with ecology) at their sites and lists them with the sites; existing actors, wildlife, memories and life records are untouched, patches are re-anchored (reported). Dropping founders-1 lists them as removed; for ecology worlds it is refused (life counts would change), and the verified backup is the rollback.
- **Collision and wildlife queries (all worlds).** `flora.solids(v, m)` returns the proxies whose base lies within `m` of `v` on its face, in `obstacles` order (landmarks, then layers, rows); `blocked` and `standable` use it with `radius + 2 m` (the largest proxy reach), so the first touching proxy is identical. `flora.trees(v, m)` serves the bird floor and canopy queries the same way. Candidate generation uses numeric memo keys, the habitat choice before the slope, and per-layer cell bounds (`Layer3.bound`) that reject a candidate whose first draw exceeds the best possible probability before any relief sample. Every replay digest and byte fixture is unchanged.

#### Maritime vehicles and cargo (OPT.4R.4-M2, natural6)

`natural6` = natural5 + `vessels-1` + `cargo-1` (`src/transport/`, headless). Only worlds whose model names these rules run the transport step or accept vessel state.

- **State.** `Region.vessels` and `Region.stores` (shore stores) plus `Planet.transport` (id counter, cargo totals, stats, bounded log, active walks). A vessel holds its pose, velocity, durability, energy, odometer, order, passengers (seat index), animals (full wildlife record, pen index) and cargo entries (`Item-n`, type, category, qty, unit mass, owner, slot). Passengers and animals aboard are held out of the actor and wildlife steps.
- **Commands** (`applyCommand`, via `engine.command`, which checks the owner and epoch of `commandRegions`): launch, provision, walk, board, load, unload, disembark, voyage, stop. Each command validates capacity, reach, current and landing safety before any change, and returns a reason when refused.
- **Step** (`stepTransport`, after wildlife):
  - helm: pure pursuit to the route, turning in place, astern escape, guided creep on the final berth leg;
  - 4 physics substeps on the 11-point hull outline;
  - range use and regeneration;
  - walks of NPCs and animals to boarding points;
  - region migration of the hull with everything aboard.
- **Validation** (`check.ts`): limits, unique ids, conservation, region ownership, physics sanity; `fenceVessels` (no teleport, no boarding outside a command).
- **Rendering** reads `vesselView` from `publicView` and never writes back.

#### Asynchronous hull-aware voyage planning (OPT.4R.4-M2R, natural7)

`natural7` = natural5 + `vessels-2` + `cargo-1`. natural6 (`vessels-1`) keeps the M2 behaviour exactly, including synchronous planning; the catalog limits (`vesselCatalog`, `cargo-1`) are shared and unchanged.

- **Requests, not searches, in commands.** A `voyage` command does the cheap checks (destination water, berth leg, room to leave), reserves the berth and files a `PlanRequest` in `Planet.transport.plans`: id, vessel, type, start / goal / berth, payload and loaded draft, remaining range, world seed / radius / rules, region and authority epoch, `due` (tick + 2) and `deadline` (tick + 240).
- **Executors** (`PlanExecutor`, `src/transport/planner.ts`) run the search off the tick: `InlinePlanner` (time slices on the same thread; browser and tests) or `WorkerPlanner` (`scripts/host/planner-pool.mjs`, worker threads; the Dedicated Host's default, `--planner-workers 0–4`). Workers get plain request data and return plain route data; they hold no world state. Priority by (due, id); idempotent submit by id; cancel; timeout (terminate the thread); a crashed worker is replaced and its job retried once.
- **Acceptance** (`resolvePlans`, inside `engine.advance` before `stepTransport`): only at `tick ≥ due`, and only if the request still describes the vessel (same region epoch, same rules, same payload and draft, hull within 1 m of where it was planned from, enough range, crew, not disabled). Stale results are re-requested (≤ 2 attempts); failures and timeouts release the berth. After sealing, the engine hands pending requests to the executor, so a restarted host re-submits what its checkpoint holds. The tick never waits for a search.
- **Hull-aware planner** (`src/transport/plan.ts`): weighted A* (closed set) on a cube-sphere grid scaled to the hull (≤ 1.6 m, a third of the hull length); a node passes only if the hull's disc (centre, 16- and 8-point rings) has depth ≥ loaded draft + clearance + 0.15 m in allowed water; the string-pulled route is swept with the oriented 11-point physics hull every 0.5 m at ± a cross-track tolerance, corners swung every 15°, then repaired (≤ 6) by blocking failing nodes. Deterministic and independent of slicing.
- **Helm v2** follows the swept corridor (pure pursuit of the current run), limits speed so a corner's swing stays inside the tolerance, stops and turns in place at sharp corners, and replans (≤ 3 per voyage) after 6 held ticks instead of improvising detours.
- **Reservations** (`transport.reservations`): `berth` (pending from the request, held on arrival, released when the hull leaves or the plan fails / stops), `landing` (a body put ashore, until it moves on or 20 ticks) and `cargo` (a drop being handled, 5 ticks). Stable ids, region of the point, holder; validation refuses duplicates, overlaps, wrong regions and unknown holders. Disembark and unload refuse occupied or reserved spots and fall back to a free one; passengers stay aboard when none exists.
- **Presentation** (`render.ts`, never written back): quantity-aware instanced cargo stacks per slot (bounded), ground store piles, a SEATED pose derived from the rig's own IDLE / REST clips (`seated.ts`) with balance sway, 0.7 s boarding and landing transitions, optional reservation rings for evidence.

#### Planner runtime and LAN observers (OPT.4R.4-M2R.1)

- **Bundled host planner.** `src/transport/plan-entry.ts` (planVoyage, routeDigest, searchWork, the world builder) is built by `scripts/host/bundle-planner.mjs` into `dist-host/planner-core.mjs` (self-contained ES module, manifest with the sha-256 of every source). Worker threads import the bundle; the pool checks the manifest at start and rebuilds (host) or refuses (explicit `script` aside) a stale bundle. The planner code is the same TypeScript as the inline executor: the route digest is equal for TS inline, the bundle in-process and the bundled worker.
- **`work-1` schedule.** `searchWork` counts the search's own steps (2 per expanded node + 1 per swept pose); `readyTick = max(due, filing tick + ceil(work / 200))`. `resolvePlans` holds a finished result until its ready tick, so the acceptance tick is a function of the request and the world, not of executor speed or wall time. A result that arrives after its ready tick is accepted when it arrives (logged `late N`): the tick never waits. Wall-clock completion and deterministic replay are therefore separate: replay and two hosts with different executors agree whenever no result is late. The schedule is a field of each request, so pending requests in older checkpoints keep the M2R rule.
- **Browser executors.** `BrowserWorkerPlanner` (module Web Worker, request ids, transferred waypoint buffers, cancel/stale ignore, timeout, crash retry, main-thread fallback) and `InlinePlanner` implement the same `PlanExecutor`; the page's engine resolves results exactly as on the host.
- **LAN observers.** One host (127.0.0.1) → LAN server (`scripts/lan/server.mjs`: one `/state` reader, SSE fan-out, private address only, read-only API) → any number of observer pages (`src/host/lan.ts`). An observer renders the host's frames with its own camera, LOD and quality; nothing it does reaches the host except optional performance telemetry kept in the LAN server. See [LAN_3D_DEMO.md](LAN_3D_DEMO.md).

#### Terrain materials and LOD (OPT.4)

- Vertex colour and splat weights in geomorph mode come from `patch-material.ts`, a pure function of the surface point: slope by forward differences at a fixed 1.5 m step, plus continuous metric noise. Every patch containing a point gives it the same material at any level, on any face.
- Parent targets (the average of the two parent-pair vertices) morph with the same factor as the geometry, in the single terrain program (`lw-terrain-opt4`). They are packed as Uint16 colour and Uint8 splats.
- The builder's float arrays are unchanged and are still what the byte gates check (`geomorph: false`).
- `lodDepth(R, tier)` gives quadtree depth 4/5/7 (high) or 3/4/5 (low) at R = 32/128/512. The cache grows by 16 patches per extra level, and the near plane is `min(0.0008, 0.1/R)` planet units near the ground.
- Camera LOD still never changes authority: collision, heights and NPC state come only from the headless rules.
