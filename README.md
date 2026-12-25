# Living World: Origins

[Roadmap](docs/ROADMAP.md) · [Runtime architecture](docs/ARCHITECTURE.md) · [Validation results](docs/TEST_PLAN.md#phase-10-validation)

Phase 10 passed local host checks. Physical LAN deployment remains unverified.

## Phase 12A.3-H1-P2P · Browser P2P world

Open `?p2p`. One browser founds a world and becomes the primary host. Others join by invite as standby replicas, which keep checkpoints and can take over, or as observers.

- The simulation runs in a Web Worker.
- A Raft-style majority commits every tick.
- A replica replays and verifies each tick.
- If the primary disappears, a 3-voter world fails over in about 3 s. A 2-voter world pauses rather than forks.

Pairing uses a small signaling relay (`npm run signal`) or manual copy/paste. It holds no authority.

Status: **partial**. 19/19 multi-browser scenarios pass on one PC. LAN, internet, TURN and mobile are untested.

[World](docs/P2P_BROWSER_WORLD.md) · [migration](docs/BROWSER_HOST_MIGRATION.md) · [checkpoints](docs/P2P_CHECKPOINT_REPLICATION.md) · [deployment](docs/GITHUB_PAGES_P2P_DEPLOYMENT.md) · [failure report](docs/P2P_FAILURE_TEST_REPORT.md)
## Phase 12A-S2R.1 · Safe habitats and finite emergency reserves (natural10, natural11)

`natural10` starts founders and animals only where a real walking path leads to plant food and fresh water. It refuses worlds without such a place and never moves a living NPC. `natural11` also gives every NPC and animal one finite emergency reserve: a plant ration, a water skin and energy for humans, physiological reserves for animals. It is used only in a crisis and never refills. NPCs still find food and water from their own senses and memory.

Status: **partial**. 22 of 33 actors survive 2400 ticks on natural10 and natural11, against 20 of 33 on natural9. Reserves delay deaths but do not change the total. Start a host with `npm run sim:host -- start --world natural11 --radius 128`. [Report](docs/PHASE_12A_S2R1_REPORT.md)

## Phase 12A-S2R · Survival navigation and cognitive memory (natural9)

`natural9` is natural8 with `forage-2`. Each NPC keeps a private, bounded spatial memory built from its own body: where it drank, harvested and got stuck, and which ground it has walked. It notices when it is going round in circles and recovers: it switches wall side, escapes towards unwalked ground or along visible water, and prefers remembered water over misleading sound. The decision sees only bearings and distance bands.

Status: **partial**. 20 of 33 actors survive 2400 ticks over three seeds, against 16 of 33 on natural8; continent C on seed 73 still dies of thirst. A read-only cache warm-up brings the host's first tick from about 2 s to under 70 ms. Open `?PHASE_12A1R_REALISTIC_PLANET_DEMO&world=natural9&radius=128`, or start a host with `npm run sim:host -- start --world natural9 --radius 128`. [Report](docs/PHASE_12A_S2R_REPORT.md)

## Phase 12A-S2 · Grounded food, water and survival (natural8)

`natural8` (`survival-1`, `forage-1`, `fauna-diet-1`) makes food and water physical. NPCs harvest the berries and nuts of the visible plants, carry them (≤ 3 kg), eat them, and drink only fresh terrain water within arm's reach. Animals get hunger and thirst, graze per-cell biomass, and birds feed after landing. Transported food is edible. natural5–7 are unchanged. Status: **partial**. The mechanics pass their checks, but only 4 of 11 actors survive 2400 ticks; the others die of thirst, including everyone on continent C. Open `?PHASE_12A1R_REALISTIC_PLANET_DEMO&world=natural8&radius=128`, or start a host with `npm run sim:host -- start --world natural8 --radius 128`. [Report](docs/PHASE_12A_S2_REPORT.md) · [architecture](docs/FOOD_SURVIVAL_ARCHITECTURE.md) · [resource model](docs/FOOD_RESOURCE_MODEL.md) · [observations](docs/SURVIVAL_OBSERVATIONS.md)

## Phase 12A.1R.2 · Continuous terrain (partial)

Open `?PHASE_12A1R_REALISTIC_PLANET_DEMO` to see the planet rebuilt from continuous deterministic relief, with streamed LOD patches, water at the authoritative level, catalog GLB trees, rocks, logs and grass, and skinned NPCs. The phase gate is still open. [Architecture, evidence and limitations](docs/PHASE_12A1R2_TERRAIN.md)

### Authority migration

- **Natural world.** Open `?PHASE_12A1R_REALISTIC_PLANET_DEMO&world=natural` for the versioned procedural continents. Add `&radius=128` for a larger planet.
- **Host worlds.** Create one with `npm run sim:host -- start --world natural --model ecology --dir runs/natural`.
- **Old checkpoints.** Migrate a legacy checkpoint with `npm run world:migrate -- --import <transfer.json> --out <new.json> --model natural`.
- **Natural geography (OPT.4).** `natural2` worlds (`&world=natural2&radius=128` in the demo, `--world natural2 --radius 128` for the host) have oceans, ocean-centred faces and scale-aware relief. Existing worlds change only by migration: `--model natural2 --stranded anchor`, with a verified `--rollback <backup> --out <file>`.
- **Three continents (OPT.4R).** `natural3` worlds (`&world=natural3&radius=128`, `--world natural3`) have exactly three continents (A 40 %, B 35 %, C 25 % of land) separated by ocean. The planet is 60 % ocean, 20 % mountains/hills and 20 % plains. Each continent has its own terrain, rivers (rapids, waterfalls, estuaries), climate and species table. The page's "Lớp chẩn đoán" shows continents, species richness and spawn suitability. Migrate with `--model natural3`. [OPT.4R report](docs/performance/PHASE_12A_OPT4R_REPORT.md)
- **Highlands and wildlife (OPT.4R, natural4).** `natural4` worlds (`&world=natural4&radius=128`, `--world natural4`) keep natural3's three continents and 60/20/20 split.
  - Highlands: plateaus (forested on A, grassland on B, rocky on C), mesas on B, alpine meadows, highland valleys and mountain lakes.
  - Water: rivers and lakes drawn at their own level, with waterfalls and rapids; deep or fast water blocks walking.
  - Vegetation is placed by slope.
  - Wildlife: host-authoritative ibex, hares and 3D birds (finch, chough, gull) that take off, soar, land and perch. They use skinned GLBs generated by `scripts/assets/generate-fauna.mjs`, and deer now use deer-01.
  - The "Lớp chẩn đoán → Địa hình cao nguyên" overlay shows the landforms. Migrate with `--model natural4`. See the [OPT.4R report](docs/performance/PHASE_12A_OPT4R_REPORT.md#highlands-and-wildlife-natural4).
- **Continental populations (OPT.4R.4-M1, natural5).** `natural5` worlds (`&world=natural5&radius=128`, `--world natural5 --radius 128`; R ≥ 128) add, on top of natural4:
  - founder groups on all three continents (`founders-1`: `Kin-A1…`, `Kin-B1…`, `Kin-C1…`, 2 each by default, configurable in `foundersConfig`), each in its own region at a spawn site checked for standable dry ground, gentle slope, plant food, reachable local area and the region's own resource patches; B's founders settle a grassland plateau;
  - broader CONTINENT_B grassland plateaus, more table mountains and access ramps (`continents-5`; same continents and 60/20/20 split);
  - alpine flowers, dwarf mountain shrubs, cushion plants and grass tussocks as real GLBs (`trunks-4`).
  - The founders are selectable in the NPC menu. Migrate with `--model natural5` (founders added and reported; NPC identity and memory unchanged). Host collision and wildlife queries are cheaper in every world with the same results (natural4 host tick about 2.7× faster). See the [M1 report](docs/performance/PHASE_12A_OPT4R4_M1_REPORT.md).

- **Maritime vehicles (OPT.4R.4-M2, natural6).** `natural6` worlds (`--world natural6`) add rafts, boats and sailboats with seats, animal pens and cargo manifests. Capacity is checked before loading, hull physics are deterministic, range runs out into drift, and voyages are planned on real water. Vessels migrate between regions with everything aboard and survive checkpoints and host restarts. Commands are host-side (no vehicle RL). See the [M2 report](docs/performance/PHASE_12A_OPT4R4_M2_REPORT.md).
- **Maritime planning and safety (OPT.4R.4-M2R, natural7).** `natural7` worlds (`--world natural7`) plan voyages off the simulation tick (worker threads on the Dedicated Host), check routes with the real hull outline and loaded draft, accept a route only for the vessel state it was planned for, and reserve berths, landings and cargo drops. Cargo is drawn by quantity, passengers sit. See the [M2R report](docs/performance/PHASE_12A_OPT4R4_M2R_REPORT.md).
- **Planner runtime and LAN 3D demo (OPT.4R.4-M2R.1).** Planner workers run a prebuilt bundle (about a quarter of the memory), plans are accepted at a tick computed from the search's own work (the same on any machine), and the browser plans in a Web Worker. `npm run demo:lan` serves one authoritative world to read-only 3D viewers on the local network (`?demo=planet|terrain|wildlife|vehicles|workers|multiplayer`). See [LAN 3D demo](docs/LAN_3D_DEMO.md) and the [M2R.1 report](docs/performance/PHASE_12A_M2R1_REPORT.md).

[Versions, migration policy and evidence](docs/PHASE_12A1R2_AUTHORITY_MIGRATION.md)

### Terrain streaming and LOD

Terrain and props are built in workers. LOD changes geomorph smoothly, with seam-continuous patches across cube faces. Add `&geomorph=0` to compare with the earlier instant LOD swaps. Terrain materials are level-independent, so there are no straight colour seams at LOD borders. The quadtree depth follows the planet radius (`&lodDepth=N` overrides it). [OPT.3 report](docs/performance/PHASE_12A_OPT3_REPORT.md) · [OPT.4 report](docs/performance/PHASE_12A_OPT4_REPORT.md)

## Phase 12A.1R.2-PRE.2 · Humanoid motion

The asset viewer now offers 22 skeletal clips, a pose timeline, crossfades and environment contact markers. [Animation and anchor validation](docs/ASSET_ANIMATION_COMPLETION.md)

## Phase 12A.1R.2-PRE · Asset library

Open `?PHASE_12A_ASSET_LIBRARY_DEMO` to inspect original GLBs, LODs and skeletal clips. [Asset pipeline and controls](docs/3D_ASSET_PIPELINE.md)

## Phase 12A.1R · Planetary exploration

Run `npm run dev` and open `?PHASE_12A1R_REALISTIC_PLANET_DEMO` for hierarchical terrain, free flight and ground exploration. [Controls and known gaps](docs/PHASE_12A1R_TESTING.md)

## Phase 12A.1 · Embodied planet demo

Run `npm run dev` and open `?PHASE_12A1_PLANET_DEMO` for the 3D ecology world. [Controls, physics and scope](docs/PHASE_12A1.md)

## Phase 11 · Experimental ecology

Use Node 24, run `npm ci` and `npm run dev`, then open `?PHASE_11_ECOSYSTEM_DEMO`. Assign a destination on the map or let Nova search for the ford. Run `npm run eval:ecology` and `npm run eval:terrain` for controlled trials. Dedicated ecology requires a fresh world created with `--model ecology`. Existing worlds retain their rules.

[Run locally](docs/PHASE_11_LOCAL_TESTING.md) · [Model](docs/ADVANCED_ECOLOGY.md) · [Results](docs/PHASE_11_BENCHMARKS.md)

## Phase 10 · Dedicated planet host

Use **Node 24** and `npm ci`, then run `npm run sim:host` in a terminal. No browser is required. In another terminal run `npm run sim:host -- status`. Pause, resume, save and stop use the same syntax. The optional viewer is available via `npm run dev` at `?host`. The original `?planet` remains independent.

World directories require their matching external authority vault. Legacy or copied data needs an explicit new-ID fork. Use coordinated migration for same-ID continuation across PCs. Physical two-PC testing remains outstanding.

[Authority and recovery](docs/HOST_AUTHORITY.md) · [TLS and migration](docs/DEDICATED_HOST_MIGRATION.md) · [Failover](docs/HOST_FAILOVER.md) · [Tests](docs/HOST_RECOVERY_TESTING.md)

## Phase 09 · Cognitive learning
Run `npm ci` and `npm run dev` with Node 24, then open `?COGNITIVE_LEARNING_DEMO`. Compare eight conditions with `npm run eval:cognition`. New-start meal success was 64/64 with planning and 38/64 with Phase 08. Social advice improved first attempts over individual exploration only. The controlled trials do not establish open-world survival.

[Local walkthrough](docs/PHASE_09_LOCAL_TESTING.md) · [Architecture](docs/ADVANCED_NPC_COGNITION.md) · [Results](docs/COGNITIVE_EVALUATION.md) · [Performance](docs/PHASE_09_BENCHMARKS.md)

A browser-first, natural-environment survival simulation with sensory-limited humanoid NPCs, wildlife, plant-only humanoid nutrition, non-lethal interaction, local learning and optional peer-assisted training.

## Phase 08 · Distributed planet

Use Node 24. Run `npm ci`, then `npm run dev` and open `?planet&face=E`. Choose Survey to watch an explorer build a private return route. New session settings control quality, delegation target and verification. All six faces support the single worker slot. Code pairing and three-voter recovery are optional services. Ordinary local play needs neither.

[Setup and testing](docs/PHASE_08_LOCAL_DEPLOYMENT.md) · [Voting](docs/COORDINATOR_ELECTION.md) · [Rendering](docs/ADVANCED_PLANET_RENDERING.md) · [Performance](docs/PHASE_08_BENCHMARKS.md) · [Device matrix](docs/CROSS_DEVICE_COMPATIBILITY.md)

## Phase 07 · Meridian

Run `npm ci` and `npm run dev`, then open `?planet` on localhost. Select Nova and Run for a 120-tick circuit. The spherical world works locally. Optionally pair an explicitly trusted region worker and a read-only viewer.

[Local and LAN walkthrough](docs/PHASE_07_LOCAL_TESTING.md) · [Architecture](docs/DISTRIBUTED_WORLD.md) · [Geometry](docs/SPHERICAL_WORLD.md) · [Measurements and limitations](docs/PHASE_07_BENCHMARKS.md)

## Phase 06 · Peer lab

Run `npm ci`, then `npm run dev` and open `?peers` in two independent
browser profiles. Create an offer, answer in the other profile, finish
pairing and enable training on the helper. Send **Remote 32** to exercise
the verification gate. Invitations can reveal network information.
Gameplay remains available without pairing.

See [PC setup](docs/LOCAL_PC_SETUP.md), [production preview](docs/LOCAL_PC_DEPLOYMENT.md),
[manual pairing and browser tests](docs/P2P_TEST_PLAN.md),
[LAN and HTTPS](docs/LOCAL_NETWORK_TESTING.md),
[security](docs/PEER_SECURITY.md) and [benchmarks](docs/DISTRIBUTED_BENCHMARKS.md).

## Phase 04 ecosystem
Run `npm ci` and `npm run dev`, then choose **Hệ sinh thái** to compare
four NPCs and watch hares and deer use the same resources. Use localhost
or HTTPS for checkpoint verification. The field uses placeholder art and
scripted wildlife. The other browser modes remain available.

Run `npm run train:social` then `npm run eval:social` for the CPU study.
The visible-teacher group improved on short solo tasks. Meaningful signals
and intentional cooperation remain unproven.

[Shared simulator](docs/MULTI_AGENT_SIMULATION.md) · [Learning](docs/SOCIAL_LEARNING.md) · [Ecology](docs/WILDLIFE_SIMULATION.md) · [Experiment report](docs/SOCIAL_EVALUATION.md)

## Phase 03 baseline
Phase 03 adds a trained tabular Q policy to a single-agent sensory sandbox.
Run `npm run dev` and choose **Xem NPC** to compare learned, reflex and random
behavior on the same layout. The original glade remains player-controlled.
This single-agent demo runs locally. Peer training is available in the separate lab.

Run `npm run train:npc` then `npm run eval:npc` for the CPU experiment.
The shipped checkpoint completed 91 of 200 unseen combined layouts.
See [results](docs/RL_EVALUATION.md), [design](docs/REINFORCEMENT_LEARNING.md)
and [commands](docs/TRAINING_PIPELINE.md).

## Non-negotiables
- No city. Natural biomes only.
- Humanoid NPCs are plant-only eaters. Never hunt, intentionally kill, or consume animal products.
- Defence: flee, block, hide, warn; not lethal combat.
- NPC policy sees observations and its own memory, not world internals.
- Shared policy weights may be learnt across devices; individual memories are not silently copied.
- Mobile/integrated graphics and offline single-user are first-class.
- Static deployment does not itself provide P2P discovery, TURN, persistence across offline peers, or always-on training.

## LAN development

Use `npm run dev` for localhost. For another device, follow [trusted HTTPS setup](docs/LOCAL_NETWORK_TESTING.md) to set ORIGINS_HOST, ORIGINS_CERT and ORIGINS_KEY before running `npm run dev:lan` or `npm run preview:lan`. Plain HTTP on a LAN IP cannot initialize the SHA-256 workers.

## Quick start
Use Node 24 for the full project. Node.js 22.12+ also supports the browser build. Run `npm ci`, then `npm run dev`. Check with `npm run typecheck`, `npm run test`, and `npm run build`. Serve the local build with `npm run preview`.

## Codex entry point
Read `AGENTS.md`, then `docs/00_DECISIONS.md`, `docs/ARCHITECTURE.md`, and `docs/ROADMAP.md`. Follow the prompt for the requested phase. Open a feature branch and PR. Never pretend later phases are complete.

## Deployment
GitHub Settings > Pages > Source: GitHub Actions. Workflow builds `dist/`; `vite.config.ts` derives base from `GITHUB_REPOSITORY` or `VITE_BASE_PATH`. For project sites, URL is repository-relative; for local dev base is `/`.

## Design sources
- https://learn.chatgpt.com/docs/agent-configuration/agents-md
- https://vite.dev/guide/static-deploy
- https://docs.github.com/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages
- https://developer.mozilla.org/docs/Web/API/WebRTC_API/Signaling_and_video_calling
- https://www.tensorflow.org/js/guide/train_models

## Phase 01 demo
Walk toward the stream with W or ↑. Drag to orbit, use Q/E to turn, and
scroll or press +/− to zoom. WASD and arrow keys move relative to the camera.
On touch screens hold the directional buttons and drag the scene with another
finger. Use ↺ to reset, ? for help and Đồ họa to change the resolution cap.
The interface is in Vietnamese. The geometry is illustrative. Trees and rocks
have no collision and can obscure the camera.

- [x] Local exploration, placeholder notice and WebGL 2 fallback
- [x] Observation and action contract tests
- [x] Pull request checks and main-only Pages workflow configured
- [ ] Hosted CI and live deployment verified
- [ ] Physical mobile device tests and performance profiling
- [x] Phase 02 headless perception, fixed ticks and replay

See [verification notes](docs/PHASE_01_REPORT.md).

## Phase 02 headless demo

After `npm ci`, run `npm run headless` to simulate ten single-agent episodes
on CPU. The temporary reflex responds to local observations. No training
or networking runs. See the [sensory sandbox guide](docs/PHASE_02.md)
for configuration, replay, measurements and limitations.

## Phase 05 · Local workers

Open `?ecosystem` and expand **CPU · Workers**. Training defaults to Off.
Start a local candidate, Pause, Save, Stop, Load and Resume. Pause the scene
separately if slow graphics suspend training. Evaluate reviews the last
saved candidate. Approval is manual and resets the scene. The shipped
policy stays active on rejection.

```sh
npm run test:workers
npm run train:local
npm run benchmark:workers
```

See [worker architecture](docs/WORKER_ARCHITECTURE.md),
[adaptive profiles](docs/ADAPTIVE_TRAINING.md),
[checkpoint recovery](docs/CHECKPOINT_PERSISTENCE.md),
[model review](docs/MODEL_REGISTRY.md) and
[actual measurements](docs/PERFORMANCE_BENCHMARKS.md).

The [headless survival study](docs/HEADLESS_NPC_TRAINING.md) runs the authoritative planetary simulation in Node and compares an experimental policy with existing controllers on held-out seeds.
