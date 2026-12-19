# Living World: Origins

[Roadmap](docs/ROADMAP.md) · [Runtime architecture](docs/ARCHITECTURE.md) · [Validation results](docs/TEST_PLAN.md#phase-10-validation)

Phase 10 passed local host checks. Physical LAN deployment remains unverified.

## Phase 12A.1R.2 · Continuous terrain (partial)

Open `?PHASE_12A1R_REALISTIC_PLANET_DEMO` to see the planet rebuilt from continuous deterministic relief, with streamed LOD patches, water at the authoritative level, catalog GLB trees, rocks, logs and grass, and skinned NPCs. The phase gate is still open. [Architecture, evidence and limitations](docs/PHASE_12A1R2_TERRAIN.md)

### Authority migration

- **Natural world.** Open `?PHASE_12A1R_REALISTIC_PLANET_DEMO&world=natural` for the versioned procedural continents. Add `&radius=128` for a larger planet.
- **Host worlds.** Create one with `npm run sim:host -- start --world natural --model ecology --dir runs/natural`.
- **Old checkpoints.** Migrate a legacy checkpoint with `npm run world:migrate -- --import <transfer.json> --out <new.json> --model natural`.
- **Natural geography (OPT.4).** `natural2` worlds (`&world=natural2&radius=128` in the demo, `--world natural2 --radius 128` for the host) have oceans, ocean-centred faces and scale-aware relief. Existing worlds change only by migration: `--model natural2 --stranded anchor`, with a verified `--rollback <backup> --out <file>`.
- **Three continents (OPT.4R).** `natural3` worlds (`&world=natural3&radius=128`, `--world natural3`) have exactly three continents (A 40 %, B 35 %, C 25 % of land) separated by ocean. The planet is 60 % ocean, 20 % mountains/hills and 20 % plains. Each continent has its own terrain, rivers (rapids, waterfalls, estuaries), climate and species table. The page's "Lớp chẩn đoán" shows continents, species richness and spawn suitability. Migrate with `--model natural3`. [OPT.4R report](docs/performance/PHASE_12A_OPT4R_REPORT.md)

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
