# Test and acceptance plan

## Commands
`npm run typecheck`, `npm run test`, `npm run build`. Tests in this starter cover core safety and sensor DTO immutability property; add integration/browsers as phases progress.

## Mandatory AI tests
- Hidden food relocation beyond sight must not change observation.
- A blocked line of sight hides a nearby object.
- Policy interface rejects raw world state by architecture and dynamic tests.
- Animal food consumption and intentional harmful action always denied in target simulator.
- Observational learning only uses events within senses; private memories unchanged.
- Held-out biome and seeds show learning trend compared with untrained baseline; report confidence and repetitions.
- Model candidates violating policy are rejected and rollback tested.

## Distributed tests
- Invalid schema, oversized message, stale model/version, duplicate messages, tampered checksum, corrupted snapshots, peer dropout, leader conflict, offline reconnection.
- Comparison of no-training, local-training and peer-assisted-training on same workload controlling compute and bandwidth.

## Device tests
- iOS Safari and Android Chromium, desktop browsers, Intel/AMD integrated graphics baseline; functional and measured benchmarks, no unsupported compatibility claims.

## Explicit initial test limitations
The packaged startup screen is a visualization plus sample contracts. It does **not** implement RL, P2P, sensory simulation or real assets. Mark follow-up tests as pending until actual feature code exists.

## Phase 02 regression checks
Run `npm run typecheck`, `npm run test`, `npm run build` and `npm run headless`.
tests/perception.test.ts changes hidden plants and private metadata while
comparing sensory bytes, brain memory and proposals. It also checks imports,
occlusion, audio bins and physical feedback. tests/episode.test.ts replays
100 steps twice for each of 12 seeds and checks 50 continuation steps after
a 103-step checkpoint. It covers safety, bounded buffers and invalid inputs.
Phase 03 evaluation and distributed integrity tests remain pending.

## Phase 03
Run `npm run typecheck`, `npm run test` and `npm run build`.
tests/learning.test.ts covers encoding, memory isolation, legal choices,
reward, buffer ordering, episode boundaries, safety, deterministic evaluation,
seed separation, corruption, promotion and rollback. A 40-episode CI run
compares uninterrupted training against a restart after 17 episodes.
Full training remains manual. See [commands](TRAINING_PIPELINE.md).
For browser regression, open the Pages base path, enter Xem NPC, switch
policies, replay, advance the scene, and return to keyboard or touch exploration.

## Phase 04
Run `npm run typecheck`, `npm run test`, `npm run build` and the
[standalone social study](SOCIAL_EVALUATION.md). tests/social.test.ts
covers sensory isolation, simultaneous safety, finite stock, contact,
replay, exchange choices, wildlife, five matched training conditions
and frozen demo parity. Browser checks should switch NPCs, follow,
pause and replay ?ecosystem and verify the glade and ?npc separately.

## Phase 05
Run `npm run test:workers` for real Node threads, deterministic continuation,
transfer ownership, replay bounds, lifecycle faults, privacy, safety,
rollback fixtures and scheduler guards. The complete CI suite includes
these tests. Run [benchmarks](PERFORMANCE_BENCHMARKS.md) separately.

Optional browser check after build and preview with Python Playwright and
Chromium installed, using a fresh disposable context for the corruption test.

```sh
CHROMIUM=/usr/bin/chromium PREVIEW_URL=http://localhost:4173/ python scripts/check-browser.py
```

Include the repository subpath and trailing slash when previewing a Pages build.

## Phase 06
The full suite includes peer validation and timeout tests. Run the
[real two-browser procedure](P2P_TEST_PLAN.md) separately, then
[LAN validation](LOCAL_NETWORK_TESTING.md) with two physical devices
when available. Record failures separately from single-machine results.

## Phase 07

Run `npm run test:planet` for coordinate, replay, Q memory migration, epoch, malformed input, snapshot, quota, timeout and interrupted commit cases. Run `npm run test` for all earlier safety and transport tests. The [browser exercise](PHASE_07_LOCAL_TESTING.md) adds real WebRTC, IndexedDB and Three.js coverage. Complete the physical LAN and cross-engine cases separately before broader deployment.

## Phase 08

Run [the full local procedure](PHASE_08_LOCAL_DEPLOYMENT.md). tests/scaling.test.ts covers six faces, memory, strict checks, observed routes, survey return, ICE settings and animation. tests/election.test.ts runs the actual service with a temporary ledger, restarts it and checks minority and stale-writer rejection. The Chromium suite exercises direct WebRTC and voting across isolated contexts. Physical-device cases remain in the [test matrix](CROSS_DEVICE_COMPATIBILITY.md).

## Phase 09 validation record
Before changes 114 tests passed. Focused stages 1–7 passed with 1, 2, 3, 4, 5, 6 and 9 cumulative cases. Stage 8 includes real sensing, feedback, quota failure, migration, remote replay and prolonged safety regression. The long test caught a distant cue attribution bug. Require a near cue before a cognitive intake proposal.

|Validation|Result|
|---|---|
|npm run typecheck|PASS|
|npm run test|PASS · 128 tests, 13 suites|
|npm run build and GitHub Pages base build|PASS|
|npm run eval:cognition|PASS · [measurements](COGNITIVE_EVALUATION.md)|
|Chromium check-cognition.py|PASS · 151.0.7922.34, IndexedDB, file recovery, worker lease and narrow screen|
|Chromium check-browser, check-profiles, check-planet, check-peers, check-scaling|PASS|
|Physical Android, iPhone Safari and integrated GPU measurements|NOT EXECUTED|
|Live multi-hop cognitive migration with a network partition|NOT EXECUTED · separate controlled migration, worker delegation and failure tests|

See [instructions](PHASE_09_LOCAL_TESTING.md). For regression, verify checksum rejection, role isolation and identical timed trajectories for an unchanged seed. Timing fields may vary.

## Phase 10 · Corrective regression
Run the [dedicated validation sequence](HOST_RECOVERY_TESTING.md). CI uses a separate Node 24 job for the process, storage and TLS tests. The browser matrix remains on Node 20.19.2 and 22.
