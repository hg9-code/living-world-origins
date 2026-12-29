# Changelog

## Phase 12A.3-H1-P2P · Browser P2P world, host migration and checkpoint replication

Status: **partial**. Everything below was tested on one PC only; no LAN, internet, TURN or mobile test was run. This phase was started at the owner's explicit request, overriding the CLAUDE.md gate (12A.3 after 12A.2).

- **`?p2p`** (`src/p2p/page.ts`): found a world, join by invite (standby replica, observer or training worker), or resume a world kept in this browser. Panels show:
  - P2P links, primary host and replicas, tick, term (authority epoch) and checkpoints;
  - worker, network and consensus diagnostics;
  - the real 3D planet, with NPC and wildlife follow views.
- **Consensus** (`src/p2p/consensus.ts`): Raft-style replication of world heads.
  - Majority commit; persisted terms and votes; pre-vote and stickiness; lease step-down (fencing).
  - Deterministic eligibility, never FPS.
  - Manual transfer (`TIMEOUT_NOW`); single-step roster changes that need both majorities.
  - An `authority` head after each election bumps the engine's region epochs.
  - Replicas replay every tick in their own worker and verify the hash. A mismatch triggers a full install.
- **Simulation worker** (`src/p2p/sim-worker.ts`): the Dedicated Host engine (`src/host/engine.ts`) runs headless in a Web Worker. Its 50 ms pulse drives consensus and detects throttling.
- **Links** (`src/p2p/link.ts`, `protocol.ts`, `identity.ts`):
  - WebRTC DataChannels, authenticated by ECDSA P-256 self-certifying peer ids;
  - signatures over both nonces and both DTLS fingerprints;
  - exact schemas, strict per-link sequence (replay protection), size and rate limits;
  - chunked, hashed state transfer.
- **Signaling** (`src/p2p/signaling.ts`, relay `/mesh`): sealed (AES-GCM) offer/answer mailbox, pairing only. Delivered messages are deleted on acknowledgement. Manual pairing is the fallback.
- **Checkpoints** (`src/p2p/store.ts`):
  - IndexedDB with an atomic commit and integrity hashes; corrupt state is quarantined;
  - quota and `persist()` reporting; verified backup export;
  - import as a new forked world.
- **Training worker** (`src/p2p/train.ts`): the Phase 05 isolated training job on a non-voter peer. Candidates need explicit approval and are never deployed into the live world.
- **Tests:**
  - `tests/p2p-consensus.test.ts` (14);
  - `tests/p2p-protocol.test.ts` (7);
  - `scripts/check-relay-mesh.mjs` (7);
  - `scripts/check-p2p.py`: 19 multi-browser scenarios, A–L plus audit, all passing in 5 consecutive runs.
  - New scripts: `npm run test:p2p` and `test:p2p-browser`.
  - CI gains a `p2p` job and `test:host-cli`. Pages deploys only after typecheck, assets, tests, host CLI and P2P tests pass, with least-privilege job permissions.
- **Docs:** [world](docs/P2P_BROWSER_WORLD.md) · [migration](docs/BROWSER_HOST_MIGRATION.md) · [checkpoints](docs/P2P_CHECKPOINT_REPLICATION.md) · [deployment](docs/GITHUB_PAGES_P2P_DEPLOYMENT.md) · [failure report](docs/P2P_FAILURE_TEST_REPORT.md).
## Phase 12A-S2R.1 · Safe habitat initialisation and finite emergency reserves (natural10, natural11)

Status: **partial**. [Report](docs/PHASE_12A_S2R1_REPORT.md) · [habitat](docs/SAFE_HABITAT_INITIALISATION.md) · [reserves](docs/EMERGENCY_SURVIVAL_RESERVES.md).

- **natural10** = natural9 + `habitat-1`; **natural11** = natural10 + `reserve-1` (`src/biosphere/authority.ts`). natural5–natural9 are unchanged: the natural8 and natural9 digests at ticks 100 and 300 equal the S2R commit's (tick 100 pinned in `tests/s2r1-survival.test.ts`).
- **habitat-1** (host-side, at creation only): founders on CONTINENT_A, B and C, and the NPCs of the shared regions, start where the authoritative A* finds a walking path of at most 20 m to an edible plant and 25 m to fresh water. Walking animals need a path of at most 40 m to fresh water; birds need water within 30 m. No safe habitat → `HabitatError` with rejection reasons per continent. Nothing reaches the NPCs; nobody is ever moved.
- **reserve-1:** one finite reserve per NPC and animal (humanoid: a plant ration 0.20, a water skin 0.25, energy 0.20; species profiles for deer, ibex, hare, finch, chough, gull). Used only at hunger ≥ 0.85, thirst ≥ 0.85 or energy ≤ 0.15, and only down to 0.05 past the threshold. It is logged, counts against the 3 kg carry, and is never refilled: the authority refuses any increase, and restore, host migration and region transfer copy it unchanged.
- **Migration:**
  - natural9 → natural10 → natural11 grants reserves once and moves nobody;
  - same-rule migration is refused;
  - dropping a used reserve is refused;
  - `check-world-migration.mjs` adds block 18.
- **Results** (2400 ticks, seeds 73/11/5, R128): 20/33 alive on natural9, 22/33 on natural10, 22/33 on natural11. Reserves delay deaths by thirst by 300 ticks but do not change the total. Cold world creation takes 13–19 s, against about 1 s for natural9.
- **Tools:**
  - `scripts/audit/s2r1-survival.mjs` (A/B/C comparison);
  - `scripts/s2r1-scenarios.mjs`;
  - `check-s2-visual.py` h01–h07 views;
  - `docs/performance/s2r1/`.
- **Tests:** `tests/s2r1-survival.test.ts`.

## Phase 12A-S2R · Survival navigation, cognitive memory and performance stabilisation (natural9)

Status: **partial**. [Report](docs/PHASE_12A_S2R_REPORT.md).

- **natural9** = natural8 with `forage-2` (`src/biosphere/authority.ts`). natural8 (forage-1) is unchanged; its digest at tick 200 is pinned in `tests/s2r-survival.test.ts`. Host `--world natural9`, migration `--model natural9`, the host check and the demo accept it.
- **Private spatial memory** (`src/survival/navigate.ts`, `Actor.forage.map`): remembered drinking, harvest and stuck places, walked 4 m tiles and its own trail. Bounded, updated only from the actor's own body, never shared. The decision sees bearings and distance bands only (`NavView`).
- **Loop detection and recovery:** a body sense of going round in circles; it switches side, remembers a barrier and escapes towards the least-walked direction or along visible water. Bug-style wall following with a fixed budget. Targets behind remembered nearby barriers are not retried.
- **Experience-based water navigation:** remembered drinking places come before heard water. Heard water is ignored after 3 loops in a row. Scouting starts at thirst 0.15 while no drinking place is known.
- **Survival** (2400 ticks, seeds 73/11/5, R128): 20/33 alive on natural9 against 16/33 on natural8; continent C 3/9 against 1/9. Two actors alive on natural8 die on natural9. Seed 73 continent C still dies.
- **Performance** (exact; results unchanged):
  - fresh-cell prefilter in `drinkHere`; cached `cellsAround` and heard-water candidates; `drinkNear` skips out-of-range cells (warm p50 31 → 19 ms);
  - new read-only `engine.warm(snapshot)`, which the Dedicated Host runs before its first tick and on each standby install. First tick after a warm-up: 37–68 ms instead of 1.8–2.6 s; crash recovery in the host check 3.3 → 2.4 s.
- **Migration:** natural8 → natural9 adds empty memories. natural9 → natural8 is refused once anything was remembered. `check-world-migration.mjs natural9` adds block 17.
- **Tools:** `scripts/audit/s2r-survival.mjs` (natural8 against natural9: survival, loops, no-teleport, replay, snapshot size, cold and warm first tick); `scripts/s2r-scenarios.mjs`; `check-s2-visual.py` gains `WORLD` and 7 S2R views (`docs/performance/s2r/`).
- **Tests:** `tests/s2r-survival.test.ts` (10 tests). `npm test` 319/319.

## Phase 12A-S2 · Grounded food, water and survival (natural8)

- **natural8** = natural7 + `survival-1` + `forage-1` + `fauna-diet-1` (`src/biosphere/authority.ts`). natural5, natural6 and natural7 are unchanged: their state digests after 100–150 ticks are identical to main (`docs/performance/s2/legacy-digests.json`, pinned in a test). Host (`--world natural8`), migration CLI (`--model natural8`), host check and the browser demo accept it.
- **Rules** (`src/survival/rules.ts`): frozen tables. Hunger 0 → 1 in 1800 ticks, thirst in 1200; per-item nutrition; drinking relief 0.45; reach 1 m (harvest) and 1.2 m (drink); carry ≤ 3 kg; walking energy recalibrated to about 200 m per charge. Legacy rates are kept for reference.
- **Food resources** (`src/survival/resources.ts`): `berry-01` bushes (berries) and `oak-01`/`oak-02` (nuts) are food sources keyed by flora placement id.
  - Lazy per-cell lookup; depletion and regrowth deltas only; exclusive `take`.
  - Regrowth depends on season, temperature, rainfall, fresh water and soil.
  - Per-cell grazing pools (grass, browse, seed, shore).
- **Water** (`src/survival/water.ts`): drink points on standable banks of fresh terrain water (depth > 0.05 m, safe current); the sea is refused; water within arm's reach; bounded A* `reach` for reports.
- **Actions**: `harvest` and `eat` in `ProposedAction` and the safety gate (plant food only).
  - Harvest is validated (exists, edible, perceived, within reach, units > 0, own region, carry limit, terrain); so are eat and drink.
  - Every NPC policy (pinned, grazer, orbit, survey, directed) evolves vitals; this fixes Nova's frozen vitals.
  - Every move is checked against `authority.blocked`.
- **Inventory** (`src/survival/inventory.ts`): `Actor.carry` with cargo-1 entries. Transport commands `stow` and `ration`; conservation counts carries; units leave the totals only when eaten (`foodVoyageScenario`).
- **Observation v2 and forage-1** (`src/survival/forage.ts`, `step.ts`): plants and drinkable banks by hue within sight, fresh water heard within 60 m (hydrology river and lake cells, not bank samples), carry summary, recalled drink and harvest places; cue values learned per hue; obstacle following by touch. No coordinates, ids or stocks reach the policy.
- **Animals** (`fauna-diet-1`, `src/biosphere/wildlife.ts`): hunger and thirst per species, grazing biomass, berries for hares, deer and choughs, seeds for finches, shore food and brackish water for gulls; water from fresh forage (moisture); feeding only on the ground; no energy from resting while starving; dehydrated or starved animals die (natural cause); births require a well-fed adult.
- **Authority** (`src/survival/record.ts`): per-region fence on food, biomass, carry, need changes and movement; settlement of item ids and totals; the 16-entry event log.
- **Migration**: natural7 → natural8 (reported; identities, minds, memory, vitals, wildlife and fleet unchanged). natural8 → natural7 only when nothing was harvested, grazed, carried or learned.
- **Rewards** (`src/survival/reward.ts`): `survival-reward-1` and a reproducible episode descriptor; the legacy reward is unchanged; no training.
- **Rendering**: bare berry bushes drawn without their fruit, from the public food view (presentation only; re-applied after LOD rebuilds).
- **Tools**: `scripts/audit/s2-survival.mjs`, `scripts/s2-scenarios.mjs`, `scripts/check-s2-visual.py`; `check-world-migration.mjs natural8`; `check-host.mjs --world natural8`.
- **Tests**: `tests/s2-survival.test.ts` (15 tests).
- **Distributed host**: the natural8 host check (`check-host.mjs --world natural8 --radius 128`) first failed at live migration: a newly promoted leader spent about 8 s on its first tick (cold 60 m bank scans) and lost its 2.2 s lease. Heard water now comes from the hydrology, and fresh-only bank queries skip cells far from rivers and lakes (same points). The cold first tick in a fresh process is about 2.3 s (natural7: 0.7 s). The host check passes 12/12, twice in a row.
- **Known pre-existing limitation found**: on vessels-2, `unload` without a target fails at sealing while the unloader's own landing reservation (20 ticks) covers the default spot. The scenario waits for the reservation to expire.

## Phase 12A-S1 · Food, water, foraging and survival audit (no rule changes)

- Audit of NPC and animal survival on natural5/6/7: [docs/FOOD_SURVIVAL_AUDIT.md](docs/FOOD_SURVIVAL_AUDIT.md), [test matrix](docs/FOOD_SURVIVAL_TEST_MATRIX.md), [S2 plan](docs/FOOD_SURVIVAL_S2_PLAN.md).
- Read-only probe `scripts/audit/s1-survival.mjs` (real engine, seed 73, R128); results in `docs/performance/s1/`.
- Main findings: food and water are two abstract patches per region (the water patch lies on dry land); visible berry bushes are decorative; wildlife has energy only; Nova's vitals are frozen and it walks through deep water in non-ecology worlds; deer die of exhaustion; two founders starve beside food with ecology. Depletion, exclusivity, regrowth and checkpoint determinism work for the patches.

## Phase 12A.1R.2-OPT.4R.4-M2R.1 · Bundled planner workers, deterministic plan acceptance, browser planner worker, LAN 3D demo

- **Bundled host planner** (`scripts/host/bundle-planner.mjs`, `src/transport/plan-entry.ts`): the voyage planner is built once into `dist-host/planner-core.mjs` (Vite SSR build, no imports, sha-256 manifest of its sources; `npm run build:planner`, part of `npm run build`). `scripts/host/planner-worker.mjs` imports the bundle: no Vite or TypeScript loader at runtime. The pool rebuilds a stale bundle before starting (`ensurePlannerBundle`) and refuses a stale one otherwise. Same protocol, crash recovery, timeouts and bounded pool. Measured per worker: 25.6 MB RSS ready (Vite loader: 118.6 MB), 72 MB after a search (318 MB), start 73 ms (483 ms). The old worker is kept as `scripts/bench/legacy-planner-worker.mjs` for the benchmark only.
- **Deterministic acceptance, `work-1` schedule** (`src/transport/plan.ts`, `vessels.ts`): new requests carry `schedule: "work-1"`; a result is accepted at `readyTick = max(due, tick + ceil(searchWork / 200))`, where `searchWork = 2 × expanded nodes + swept poses` is counted by the search itself, so the acceptance tick no longer depends on the machine's speed. A result arriving after its ready tick is accepted when it arrives and logged `late N`. Outcomes and the log carry a route digest (FNV-1a over the waypoints; no Web Crypto). Requests filed before M2R.1 (no `schedule`) keep the M2R rule. Validation accepts only `work-1`.
- **Browser planner worker** (`src/transport/plan-worker.ts`, `browser-planner.ts`): module Web Worker executor for the page's own engine (`?planner=worker`, default where `Worker` exists; `?planner=inline` for the time-slice executor): request ids, transferred `Float64Array` waypoints, stale/cancelled results ignored, timeout, crash retry, fallback to the main-thread executor after 3 crashes or without `Worker`, bounded queue (16) and result buffer (32). The engine stays authoritative; the worker sees only the request.
- **Host metrics** (`scripts/host/main.mjs` `GET /metrics`, same origin rules as `/state`): tick, step time p50/p95/max, process memory, regions and owners, planner statistics, per-worker jobs and heap.
- **LAN 3D demo** (`npm run demo:lan`, `scripts/lan/`, `src/host/lan.ts`, [docs/LAN_3D_DEMO.md](docs/LAN_3D_DEMO.md)): launcher (deps, build, one host reused or started, LAN-only bind, port conflicts, URLs, clean shutdown), LAN web server (production build, SSE fan-out of host frames, read-only, Host-header and private-peer checks, CSP), read-only 3D observer `?demo=planet|terrain|wildlife|vehicles|workers|multiplayer` with independent cameras, reconnection, quality profiles, per-viewer performance, host metrics, worker monitor and viewer list. Demo fleet world (`demoFleetScenario`, `scripts/lan/seed-demo.mjs`): raft on a river with an animal aboard, boat at a coast, provisioned sailboat at sea, NPC crews of populations A, B, C.
- **Quality profile names** `DESKTOP_MEDIUM` and `MOBILE_LOW` (aliases of `DESKTOP_INTEGRATED` and `LOW_MOBILE`).
- **Tools**: `npm run test:m2r1-host`, `npm run test:lan-demo`, `scripts/bench/planner-memory.mjs`, `scripts/check-m2r1-browser.py`, `scripts/check-lan-demo-visual.py`.
- **Tests**: `tests/m2r1.test.ts` (5 tests).

## Phase 12A.1R.2-OPT.4R.4-M2R · Asynchronous maritime planning, hull-aware navigation, landing reservations (natural7)

- **natural7 world** = natural5 + `vessels-2` + `cargo-1` (`transportRules` gains `vessels-2`; `vessels-1` and natural6 behave exactly as in M2). `sim:host --world natural7`, `world:migrate --model natural7` (back to natural6 refused while a route is being planned), `check-host.mjs --world natural7`.
- **Asynchronous planning** (`src/transport/plan.ts`, `planner.ts`, `vessels.ts` `resolvePlans`, `src/host/engine.ts`): a voyage command files a `PlanRequest` (ids, vessel, type, start / goal / berth, payload, draft, range, world rules, region, epoch, due, deadline) and reserves the berth; an executor computes it off the tick; the engine accepts it only at the due tick and only for the vessel state it was planned for (epoch, rules, payload, draft, position, range, crew), re-requesting stale results (≤ 2) and releasing the berth on failure or timeout. The tick never waits for a search.
- **Worker pool** (`scripts/host/planner-pool.mjs`, `planner-worker.mjs`): worker threads for the Dedicated Host (`--planner-workers 0–4`, default 1); priority queue, idempotent submission, cancellation, timeout with thread termination, crash replacement with one retry, CPU and queue statistics.
- **Hull-aware planner**: hull-scaled grid, disc depth test with loaded draft + clearance + 0.15 m, oriented 11-point hull sweep at ± cross-track tolerance, corner swings, bounded repairs; deterministic and slice-independent. Clearer failure reasons (water types, hull length, draft, range).
- **Helm v2**: pure pursuit of the swept run, corner speed limit from the yaw rate, stop-and-turn at sharp corners, replanning after 6 held ticks (≤ 3 per voyage).
- **Reservations** (`transport.reservations`): berth, landing and cargo; validation of ids, holders, regions, duplicates and overlaps; disembark and unload refuse occupied or reserved spots and fall back to a free one.
- **Renderer**: quantity-aware instanced cargo stacks (bounded per slot), ground store piles (not drawn before), SEATED pose derived from the humanoid rig's clips with balance sway (`src/planet/seated.ts`), boarding and landing transitions, evidence hooks `reservations`, `rideMs`.
- **Tools**: `scripts/m2r-scenarios.mjs` (`npm run m2r:scenarios`), `scripts/check-m2r-host.mjs` (`npm run test:m2r-host`), `scripts/check-m2r-visual.py`; `check-world-migration.mjs natural7`; `world-migrate.mjs` reports a refused migration as a one-line error instead of a stack trace.
- **Tests**: `tests/m2r.test.ts` (9 tests).

## Phase 12A.1R.2-OPT.4R.4-M2 · Maritime vehicles, passengers, animals and cargo (natural6)

- **Catalogs** (`src/transport/catalog.ts`): `vessels-1` (RAFT, BOAT, SAILBOAT with the M2 seats, pens, payload, cargo, speed, range, depth and waters) and `cargo-1` (8 categories, plant-only food). Frozen; changes need new ids.
- **Vessels** (`src/transport/vessels.ts`, `water.ts`, `route.ts`, `harbours.ts`, `check.ts`):
  - host-authoritative region entities with stable ids, pose, velocity, durability, energy (range), passengers at unique seats, animals in sized pens, and a cargo manifest of `Item-n` entries with owners;
  - capacity, payload and heel are checked before every board, load and provision;
  - deterministic 4-substep hull physics: draft from payload, drag, current, wind, and an 11-point hull/shore check that refuses moves (with impact damage);
  - range exhaustion stops propulsion and the hull drifts;
  - water-grid voyage planning with surveyed berths (`berthLeg`, `backOff`, `landingFrom`), walking to the boarding point, landing and unloading to shore stores;
  - fenced commands (`engine.command` checks owner and epoch); vessels and everything aboard migrate with the hull; `fenceVessels` refuses teleports.
- **natural6 world** = natural5 + `vessels-1` + `cargo-1`:
  - `sim:host --world natural6`;
  - `world:migrate --model natural6` (back to natural5 refused while anything is aboard);
  - `check-host.mjs --world natural6`.
- **Assets**: `raft-01`, `boat-01`, `sailboat-01` (three LODs, PBR, boarding/seat/pen/cargo anchors in `catalog.json`) and `crate-01`, `sack-01`, `basket-01`. Earlier GLBs are byte-identical.
- **Renderer**: hulls, passengers, animals and cargo stacks are drawn from the authoritative vessel state, with LOD and 900 ms presentation interpolation. Page hooks: `load`, `transport`, `vessels`.
- **Tools**: `scripts/m2-scenarios.mjs` (`npm run m2:scenarios`), `scripts/check-m2-host.mjs` (`npm run test:m2-host`), `scripts/check-m2-visual.py`.
- **Tests**: `tests/m2.test.ts` (10 tests).

## Phase 12A.1R.2-OPT.4R.4-M1 · Wildlife performance, continental populations and the natural5 world

- **Wildlife host cost** (`src/biosphere/flora.ts`, `authority.ts`, `wildlife.ts`; same results, every world): numeric placement memo keys; habitat choice before the slope samples; cell-level probability bounds that reject candidates without sampling the relief (`Layer3.bound`); exact-disc queries `flora.trees(v, m)` (bird floors, canopy) and `flora.solids(v, m)` (`blocked` / `standable`), which return the same touching proxies in the same order as `obstacles`; one relief sample per `blocked` step for depth and slope. natural4 engine tick p50 30.1 → 11.1 ms, p95 68.3 → 19.3 ms, worst 107.8 → 26.3 ms; wildlife-only p50 5.81 → 3.82 ms. Replay digests and every terrain/props byte fixture are unchanged.
- **`continents-5` geography**: continents-4 with broader CONTINENT_B grassland plateaus (`plateauSpread`, lower threshold), more and wider mesas, more access ramps (`rampBias`). Layout, terrain classes, 60/20/20 split and the A and C highlands are identical to continents-4.
- **`trunks-4` vegetation**: trunks-3 plus an `alpine` layer (meadows, above the treeline, plateaus, valleys, scree and ridges) placed slope-aware on the lowest support point; decorative (no collision proxy). trunks-1/2/3 worlds never request or place it.
- **`founders-1` populations** (`src/biosphere/founders.ts`): a founder group per continent in its own region, chosen by `spawnRegions` (face- and plateau-restricted) and `spawnPoint`, checked against the authoritative world (standable, dry, slope ≤ 20°, `habitatAt` food biome, no hazards, patches standable and reachable, ≥ 60 % of a 6 m local area reachable by grid moves); the region's resource site moves to that spawn site. Depth-first face assignment; E and F only when needed. Founders are `pinned` NPCs with their own minds; no global map, no new RL. R ≥ 128 (R32 relief is too steep: refused with an error).
- **natural5 world** = continents-5 + relief-3 + trunks-4 + ecosystems-2 + species-2 + wildlife-1 + founders-1. Validation knows `Kin-*` ids (only in founders-1 worlds; life counts include them). `sim:host --world natural5`, `check-host.mjs --world natural5` (founders unique and equal on every replica), `world:migrate --model natural5` (founders added with fresh minds and genomes, listed; dropping them from an ecology world is refused in favour of the verified backup).
- **Assets**: `flower-01`, `flower-02`, `alpine-shrub-01`, `cushion-01`, `tussock-01` (Blender, `scripts/assets/generate.py --only …`, CC0, three LODs, PBR; earlier GLBs byte-identical). Fauna silhouettes refined in `generate-fauna.mjs` (hare: long ears, long hind feet, round scut; slimmer deer legs; stockier ibex with a beard and ridged horns; bird primary feathers); joints, names and clips unchanged.
- **Tools**: `scripts/wildlife-profile.mjs`, `scripts/wildlife-replay.mjs`, `scripts/check-m1-visual.py`; `wildlife-bench.mjs` and `highlands-report.mjs` take the world / geography as an argument.
- **Tests**: `tests/m1.test.ts` (8 tests); natural5 terrain and props fixtures (`*-natural5.json.gz`).

## Phase 12A.1R.2-OPT.4R (second brief) · Highlands, levelled hydrology, wildlife and the natural4 world

- **`continents-4` geography** (`src/biosphere/continents3.ts`): continents-3 layout and split unchanged.
  - Landforms (`atlas.landform`), all inside the mountain/hill class: plateaus (forest / grassland / rocky / alpine styles), mesas, highland valleys, alpine meadows, tarns.
  - Per-continent highland profiles (`continents4Config`): A forested plateaus, valleys and large rivers; B grassland plateaus and mesas; C rocky plateaus, meadows, steep valleys and lakes.
  - Hydrology:
    - priority-flood tarns with level surfaces;
    - river water levels (`atlas.level`) that never rise downstream;
    - springs, streams, waterfalls and rapids at level steps;
    - rivers that reach neither the sea nor a tarn are dropped.
- **`relief-3`**: water surface, current, fall and open-grass fields.
  - The patch builder draws river and lake surfaces at their level with foam at falls; banks keep water off dry ground.
  - Highland materials: open grass instead of height rock, sand only on sea coasts, meadows below the snow line.
  - Authoritative `water(v)`: deep or fast water blocks walkers; fords pass.
- **`trunks-3`**: slope-aware vegetation (supported, dry, non-cliff ground; slight tilt). Exposes `treeShape` (height, perch, canopy) and layer-filtered obstacles.
- **`ecosystems-2` / `species-2`**: highland biomes; locomotion (walk or fly), nesting and size per species; ibex, hare, finch, chough and gull; plant-only diets.
- **`wildlife-1`** (`src/biosphere/wildlife.ts`): host-authoritative region entities, fenced, migrated between regions, checkpointed.
  - Ibex and hare walk under their slope, step and wading caps.
  - Birds fly bounded 3D paths with takeoff, flap, glide, soar (slope lift, thermals), land, perch and nest.
  - Choices use bounded perception only.
- **natural4 world** = continents-4 + relief-3 + trunks-3 + ecosystems-2 + species-2 + wildlife-1.
  - `Planet.fauna` and `Planet.populations` (one spawn region per continent) are verified on restore.
  - `world:migrate --model natural4` reports added and removed wildlife.
  - `sim:host --world natural4`; `check-host.mjs --world natural4` checks the records on every replica.
- **Assets** (`scripts/assets/generate-fauna.mjs`, CC0): deterministic skinned bird-01 (12 joints; FLAP, GLIDE, LAND, PERCH, PECK) and deer-01, ibex-01, hare-01 (14 joints; IDLE, WALK, RUN, GRAZE, REST), each in three LODs.
  - `assets:validate` has a strict `creature` branch.
  - `scripts/assets/creature-pose-check.mjs` checks the poses.
  - The renderer draws deer with deer-01 (no more primitives) and wildlife with state → clip mapping and pose interpolation.
- **Workers.** Terrain and prop workers pass `trunks-3` through. Without this, the browser props of natural4 would fall back to `trunks-1` and differ from the authoritative flora.
- **Debug and evidence.**
  - The "Địa hình cao nguyên" overlay.
  - `__origins.highlands()`, `wildlife()`, `height()`, `sight()` and `advance()` hooks.
  - `scripts/check-highlands-visual.py` (20 views), `scripts/highlands-report.mjs`, `scripts/wildlife-bench.mjs`.
- **Tests.** `tests/highlands.test.ts` (17 tests). Legacy, natural2 and natural3 byte fixtures pass unregenerated; natural4 has its own.

## Phase 12A.1R.2-OPT.4R · Three continents, independent ecosystems and the natural3 world

- **`continents-3` geography** (`src/biosphere/continents3.ts`).
  - Exactly three continents (`CONTINENT_A/B/C`, land shares 40/35/25 %) from three plates on a seeded, rotated tetrahedron.
  - The continuous land field `min(s₁ + coast noise, s₁ − s₂ − strait)` keeps an ocean strait on every plate bisector, so continents can never be joined by a land bridge.
  - Calibrated with true cell areas: ocean 59.9–60.1 %, mountains/hills 19.9–20.0 %, plains 20.0–20.1 % on seeds 73 and 1–9 (`node scripts/continents-report.mjs`).
  - Per-continent profiles: A broad ranges, wet and forested; B rolling hills and grassland; C rugged highlands with dense forest.
  - Hydrology per continent: headwaters traced to their source, tributary junctions, main rivers, floodplains, mouths, estuaries, rapids, waterfalls and lakes.
  - Minor islands are classed apart from the continents.
- **Ecosystems and species** (`src/biosphere/ecosystems.ts`).
  - `ecosystems-1` environmental rules: temperature by latitude, elevation and continent; growth multiplier; hazards.
  - `habitatAt`, `continentAt`, `continentOfRegion`.
  - `species-1`: flora on catalog GLBs, humanoid and deer simulated, ibex and hare prepared. Missing animal models are reported: deer, ibex, hare.
  - Species distribution, spawn suitability, one spawn region per continent and `spawnPoint`. These are host-side planning tables; the running ecology and NPC observations are unchanged.
- **natural3 world** = continents-3 + relief-2 + trunks-2 + ecosystems-1 + species-1.
  - Checkpoints record their continents (`Planet.continents`), and every restore verifies the record against the seed.
  - `world:migrate --model natural3` adds the record. Migrating away from natural3 removes it, with a report note.
  - `sim:host --world natural3`.
  - `check-host.mjs --world natural3` asserts identical continent records on every replica.
- **Debug views.** The natural3 page has a "Lớp chẩn đoán" selector for the continents, species-richness and spawn-suitability overlays. The `__origins.continents()` / `overlay()` hooks serve the evidence script (`scripts/check-continents-visual.py`).
- **Refactor.** Priority-flood drainage and river channels are shared functions in `geography.ts`. continents-1/2 output is unchanged: the legacy and natural2 byte fixtures pass.
- **Tests.** `tests/continents3.test.ts` (14 tests); `scripts/check-world-migration.mjs natural3`. natural3 has its own byte fixtures.
- **Changed test.** The OPT.4 "unknown rule id" test now uses `continents-99`, because `continents-3` is now a valid id.

## Phase 12A.1R.2-OPT.4 · Planetary scale, materials, natural geography and versioned migration

- **LOD performance** (`src/biosphere/mesh.ts`).
  - The 2:1 balance replays its recorded forced splits while no distance decision changed, and otherwise searches neighbours with cached face coordinates.
  - Shown neighbours per side are cached per hierarchy generation.
  - Refinement prefetches every intermediate level, ranks the next one first and settles multi-level steps faster, within the tested anti-pop bound.
  - Headless, natural world, depth 4, against OPT.3 (`node scripts/lod-bench.mjs`):
    - `select()` p50 0.72–0.85 → **0.19–0.26 ms**, p95 1.05–1.28 → **0.22–0.36 ms**, max 4.8–5.8 → **0.77–0.92 ms**;
    - balance p50 0.24–0.31 → **0 ms**; morph step 0.31–0.40 → **0.055 ms**;
    - convergence frames unchanged or lower (105–109 → 103–105).
- **Level-independent materials.** New `src/biosphere/patch-material.ts`.
  - Colour and splat weights are a pure function of the surface point: slope at a fixed 1.5 m metric step, and continuous metric noise instead of a per-vertex hash.
  - Parent targets morph with the geometry factor, in one program (`lw-terrain-opt4`), packed as Uint16 colour and Uint8 splats.
  - At shared boundaries (same level, 2:1, cube-face edge, corner) the colour difference goes from up to 0.11 (and splats up to 1.0) to **0** (`node scripts/material-seams.mjs`).
  - Cost: about 2× the builder's patch time, from the slope samples, run in the terrain workers. Shown geometry is about 12 % smaller (packed attributes).
- **Scale-aware terrain.**
  - `lodDepth(R, tier)`: depth 4/5/7 at R = 32/128/512 (high tier).
  - The cache grows with depth, and the near plane is at most 10 cm.
  - New rules `relief-2` (relief × (R/32)^0.6, metric hills and rock detail; equal to `relief-1` at R = 32) and `trunks-2` (round((R/32)^0.75)× vegetation per cell axis).
- **Natural geography, `continents-2`.**
  - No forced land at face centres: about 62 % ocean, uneven continents, ocean-centred faces, islands and peninsulas.
  - Each region's resources and founders sit at a deterministic land site (`Geography.site`).
  - The new `natural2` preset combines `continents-2`, `relief-2` and `trunks-2`. Legacy, compatible and natural worlds are unchanged, and their byte fixtures still pass.
- **Versioned migration.**
  - `world:migrate --model natural2`, with the `--stranded anchor` policy.
  - Verified `--rollback`, atomic outputs with stale-partial recovery, and region validation against the world's own sites.
  - `scripts/check-world-migration.mjs` runs the CLI end to end.
  - `check-host.mjs --world natural2 --radius 128` runs the coordinator/replica scenarios on the new world.
- **Fixtures.** natural2 has separate terrain and props byte fixtures; the legacy ones are untouched.
- **Not done.** Not measured on a physical GPU. R = 512 stays experimental. See the [OPT.4 report](docs/performance/PHASE_12A_OPT4_REPORT.md).

## Phase 12A.1R.2-OPT.3 · Seamless terrain LOD and geomorphing

- **Render-only geomorph data.** New `src/biosphere/patch-morph.ts`, run in the terrain worker next to the unchanged builder. Per vertex it computes:
  - a parent-surface target and its normal;
  - side bits for stitching to a coarser neighbour;
  - seam-continuous border shading normals, also across cube faces.

  A nested-phase render index makes a child at morph 1 exactly its parent's surface.
- **Selection** (`src/biosphere/mesh.ts`):
  - screen-space split with a merge hysteresis band (`mergeFactor` 1.25), scaled to the viewport by `setView()`;
  - 2:1 balance;
  - stepped refinement;
  - geomorphed coarsening with intermediate parents requested and protected from eviction;
  - per-side stitch factors;
  - props shown with a hand-over during morphs.
- **Toggles.** `?geomorph=0` (or `geomorph: false, mergeFactor: 1`) restores the pre-OPT.3 selection and geometry.
- **Results, headless.**
  - Per-frame terrain pop on descents and cube-face crossings: 2.2–2.4 m → 0.09–0.18 m.
  - Hover churn: 20 → 0–1.
  - Same-level seam normal mismatch: 124° → 0°.
  - Mixed-level gap: 0.35 m → 1.4 µm.
- **Results in the browser, SwiftShader.** Jitter churn: 15 → 5.
- **Costs, reported.**
  - +17 % worker build time;
  - +34 % transferred bytes;
  - +28 B per vertex;
  - more shown patches;
  - about 2× `select()` peaks on SwiftShader;
  - slower ground convergence.

  See the [OPT.3 report](docs/performance/PHASE_12A_OPT3_REPORT.md). Not tested on a physical GPU.
- **Unchanged.** Builder arrays and both byte gates (fixtures not regenerated), authority, collision, physics, geography, NPC behaviour, resources and checkpoint schemas.

## Phase 12A.1R.2-OPT.2R · Props streaming and shader warm-up

- **Pure prop builder.** New `src/biosphere/prop-build.ts`: the unchanged `flora.within` query plus packed instance matrices.
  - It is byte-identical to OPT.2 for all 4,221 reference prop sets (`tests/fixtures/props-reference.json.gz`, captured before the change).
  - It runs as a `props` job in the existing terrain workers, through the same scheduler and queue (P2/P3, after refinement terrain), and its matrices are transferred.
  - The main thread only creates `InstancedMesh`es from shared GLB geometry and materials, under the shared commit budget.
- **Shader warm-up.** New `src/planet/shader-warmup.ts`. Before the first frame, it compiles every terrain, water, instanced GLB, skinned and shadow-depth program and waits on a WebGL2 fence. `?warmup=async|sync|off` selects the mode. It removes the 0.2–1.5 s stall when props first appear, at the cost of a first frame 0.4–0.6 s later.
- **Results on SwiftShader.**
  - Full scene (terrain + props) on DESKTOP_HIGH regional: 12–22 s → 5.4–6.6 s.
  - Full scene on LOW_MOBILE regional: 8.8 s → 1.6 s.
  - `select()` peak while streaming: 16–30 ms → 5–11 ms.
  - Not tested on a physical GPU.
- **P3 prediction.** Evaluated (`?terrainPredict=0|1`) and kept. See the [OPT.2R report](docs/performance/PHASE_12A_OPT2R_REPORT.md).
- **Unchanged.** Terrain geometry, flora rules, authority, physics, checkpoints and NPC state.

## Phase 12A.1R.2-OPT.2 · Frame-independent terrain streaming

- **Pure builder.** New `src/biosphere/patch-build.ts`, the Three-free patch builder extracted from `mesh.ts`. It is byte-identical to OPT.1 for all 5,628 reference patches (`tests/fixtures/terrain-reference.json.gz`, captured before the change).
- **Terrain workers.** New module workers `terrain-worker.ts` and `terrain-runtime.ts`: protocol role `terrain`, no Web Crypto requirement, transferred buffers.
- **Scheduler.** An event-driven priority scheduler, `patch-scheduler.ts`, on top of `WorkerManager`:
  - priorities P0 (siblings that complete a refinement), P1 (near), P2 (visible) and P3 (bounded prediction);
  - aging, so low-priority work is not starved;
  - no duplicate requests;
  - stale-result rejection by request id, key, epoch and ownership;
  - restart, retry and main-thread fallback.
- **Commits.** Commits to the scene are bounded per frame.
- **Worker count.** `?terrainWorkers=N`; the default is 1 on mobile profiles and up to 2 elsewhere.
- **Results on SwiftShader.** Visible terrain convergence goes from 42–53 s to 4.4–6.2 s (DESKTOP_HIGH regional view) and from 13.5–14.2 s to 1.1 s (LOW_MOBILE regional view).
- **Not improved:**
  - main-thread peaks, which come from props and shader compilation;
  - steady-state frame time.

  No physical GPU was tested. See the [OPT.2 report](docs/performance/PHASE_12A_OPT2_REPORT.md).
- **Unchanged.** Authority, physics, geography, checkpoints and NPC state. `eval:terrain` output is identical, and the checkpoint restores at tick 768.


## Phase 12A.1R.2-OPT.1 · Terrain performance profiling

- **Profiler.** New development-only `src/biosphere/terrain-profiler.ts`, off by default and enabled with `?profile=terrain`. It records per-stage patch build timings, queue and insertion latency, render-call CPU time with new geometry or programs, live terrain buffer bytes, and dispose time. A test proves it does not change terrain or LOD decisions.
- **Benchmarks.** `scripts/bench-terrain.mjs` runs headless cold, warm and cycle benchmarks. `scripts/profile-terrain-browser.py` profiles the browser: long tasks, event-loop lag, input delay and V8 CPU profiles.
- **Findings.** The earlier 59–81 s SwiftShader latency is one patch's queue wait under frames of 0.35–2.4 s combined with a frame-coupled scheduler; it is not the build cost. Full details: [report](docs/performance/PHASE_12A_OPT1_REPORT.md), [benchmarks](docs/performance/TERRAIN_BENCHMARKS.md), [OPT.2 plan](docs/performance/OPT2_IMPLEMENTATION_PLAN.md).
- **Unchanged.** Terrain, authority, physics and NPC behaviour. `eval:terrain` output is identical, and the checkpoint restores at tick 768.

## Phase 12A.1R.2 · Authority migration
- Added versioned world rules. `Planet.version` 2 records `world = { geography, terrain, collision }`. Version 1 checkpoints keep the legacy rules unchanged.
- Added authoritative continuous relief (`relief-1`): slope, step and water depth limits. Added tree, rock and log collision (`trunks-1`) from catalog collision metadata, with stable obstacle ids and deterministic avoidance.
- Added procedural geography `continents-1`. It has natural continents, islands, ridges with passes, routed meandering rivers with fords and bridges, and ocean basins, shared by the host and renderer. The authored `fixture-1` layout remains available.
- Made the radius configurable (32, 128 or 512 m) for new worlds and explicit migrations. The default stays 32 m.
- Added `npm run world:migrate`, a deterministic, reported migration with a verified backup and no overwrite. Added `sim:host --world` and `--radius` for new worlds.
- Added procedural biome-aware PBR terrain layers (no tiling) and water that shows shallow, ford, flooded, deep and fast water from authoritative data.
- See [the migration report](docs/PHASE_12A1R2_AUTHORITY_MIGRATION.md).

## Phase 12A.1R.2 · Partial
- Replaced cell-polygon terrain with a continuous headless relief: cell anchors, a seam-continuous spherical kernel, domain warping, hills, ridges, and shore and bank profiles.
- Rewrote the planet mesh as a cube-sphere quadtree. Patches stream under a per-frame time budget with skirts, hole-free fallback cover, cancellation and a bounded LRU cache.
- Placed catalog GLB trees, rocks, cliffs, logs, shrubs and grass deterministically, with collision proxies for the ground observer. The authored rock and bridge cells get a boulder and a log deck.
- Replaced spheres with the skinned humanoid GLB, whose clips follow the authoritative action. Added altitude-dependent sky and haze and shadows that follow the camera.
- Added 12 tests, `scripts/check-terrain-visual.py`, before/after screenshots and SwiftShader measurements. Host behaviour and routes are unchanged. See [limitations](docs/PHASE_12A1R2_TERRAIN.md#known-limitations).

## Phase 12A.1R.2-PRE

Added the standalone procedural GLB library, skinned preview character, animation clips and Three.js inspector.

## LAN development
- Check secure contexts and Web Crypto before worker startup and hashing. Add certificate-checked Vite LAN commands, mobile trust instructions and a browser rendering test.

## Phase 11 · Experimental
- Added opt-in ecological cohorts, heritable variation, resource-limited recruitment and terrain-constrained journeys on six faces.
- Added a local Vietnamese map, host projection, snapshot validation, controlled studies and migration regressions. [Scope and limitations](docs/ADVANCED_ECOLOGY.md).

## Documentation review
- Reconciled the [roadmap](docs/ROADMAP.md) and [architecture](docs/ARCHITECTURE.md) with PR #14. Recorded local validation and physical deployment gaps. Phase 11 remains planned.

## Phase 10 · Dedicated host
- Added autonomous Node operation, committed-state viewer, authenticated local controls and TLS enforcement for LAN hosts.
- Added coordinator elections, manual and live migration, replica recovery, an external authority vault and a final shutdown receipt.
- Refuse copied or legacy directories without their authority binding. Use an explicit new-ID fork for detached recovery.
- Added seasonal plant renewal, climate offsets and census reporting in dedicated worlds. Tested with local processes only.

## Phase 09 · Unreleased
- Optional private NPC memory, spherical recall, goal planning and individual bandit feedback on pinned Q1.
- Visible imitation, local reports, adoption history, strict region replay, private file checkpoints and a browser lab.
- Eight-arm evaluation with recorded CPU and transfer results. The ordinary planet route retains Phase 08 defaults.

## 0.1.0-planning
- Architecture specification, Codex rules, phase prompts, minimal Three.js browser starter, type/safety demonstrations, CI and deployment workflows.
- Future RL, P2P and visual-quality capabilities are documented, not claimed implemented.

## Phase 01
- Added a seeded river glade, instanced scenery and a controllable explorer.
- Added orbit, zoom, reset, touch input and a WebGL 2 fallback.
- Separated privileged target facts, projected immutable observations and rejected unknown actions.
- Locked dependencies and restricted Pages publication to main.

## Phase 02
- Added five sensory channels, private memory and a temporary exploration reflex.
- Added fixed-step seeded episodes, versioned experiences and replay checkpoints.
- Added a CPU demo and 22 regression tests. Training remains pending.

## Phase 03
- Added tabular Q-learning, discrete survival scenarios and shielded food and water use.
- Added CPU training, restart, checkpoint checks, explicit promotion, rollback and held-out comparisons.
- Added a Three.js policy viewer with a pinned checkpoint, 14 tests and measured learning curves.

## Phase 04
- Added simultaneous embodied agents, finite regenerating resources and scripted herbivores.
- Added private Q updates, observable imitation, acoustic calls and optional exchange actions.
- Added a selectable Three.js field, 19 regression tests and five-condition CPU experiments.

## Phase 05 · Local compute
- Moved ecosystem simulation, replay and inference to module workers.
- Added optional adaptive Q training, IndexedDB recovery, review and rollback.
- Added worker CI coverage, local training and reproducible Node and browser benchmarks.
- Retained shipped Q1 after both short candidates failed validation.

## Phase 06 · Peer lab
- Added optional manual WebRTC pairing, bounded messages and opt-in Q1 continuation.
- Added deterministic local verification, isolated replica storage, explicit retry, diagnostics and sensory sample validation.
- Added local HTTPS configuration, two-context browser checks and PC and LAN guides.
- Retained shipped Q1 after both short updates failed held-out review.

## Peer training consent fix
The answering helper now shows its own training permission. Pairing instructions explain when the control becomes available. Disconnecting clears consent.

## Peer signaling fix
Separate generated invitations from incoming text, guard actions by pairing stage, and distinguish role, session, ICE and WebRTC errors. A mistaken answer can be replaced without regenerating the offer.

## Manual pairing window
Allow ten minutes after offer generation and display the remaining time on A. Preserve the 15-second established-channel inactivity check.

## Phase 07

- Added Meridian, a spherical world with camera following, terrain, a geodesic circuit and actor tracking.
- Added a consent-based F worker, a public replica, ordered transfers, epoch fencing and IndexedDB recovery.
- Added deterministic fault tests, a Chromium exercise, matched CPU benchmarks and local LAN instructions. Physical two-PC testing remains open.

## Phase 08

- Generalized the region slot, added strict and sampled verification and optional SQLite-backed voting with recovery.
- Added optional HTTP invitation exchange, configurable ICE, private survey routes, animated bodies, instanced trees and quality controls.
- Added service restart, network partition, six-face, browser profile and benchmark checks. The browser checkpoint regression now checks the actual predecessor when autosave rotates a version.
- Documented trusted infrastructure, single-slot limits, unverified devices and high-detail rendering stalls.

## Phase 12A.1R

Added hierarchical terrain mesh allocation and disposal, instanced local vegetation and stone, and tangent ground and free-flight cameras.

## Phase 12A.3-H1

- Added a headless planetary survival study with a seeded residual Q-learning candidate and frozen comparisons.
- Added validation and bounded collection for peer training review metadata.

## Phase 12A.3-H1R

- Integrated the verified natural10/natural11 rules with browser P2P, added headless reserve comparisons and optional HTTPS LAN signaling. [Verification](docs/PHASE_12A3_H1R_REPORT.md)

## Phase 12A.3-H1R.2

- Corrected natural11 humanoid freshwater cues and local drinking reach; added a held-out water diagnostic runner.
- Reused renderer FPS for browser host diagnostics and added a browser benchmark. [Verification](docs/PHASE_12A3_H1R2_REPORT.md)

## Phase 12A.3-H1R.3

- Add seeded headless natural11 training, a factored residual policy and frozen evaluation. [Phase report](docs/PHASE_12A3_H1R3_REPORT.md)

### Phase 12A.3-H1R.4 movement learning

- Added opt-in natural11 motor diagnostics, a scripted gate and staged headless Q-learning with frozen held-out comparisons.
- Added local slope and short-range clearance sensing for movement experiments, plus versioned experimental checkpoint resume.

### Phase 12A.3-H1R.5 turning and obstacle learning

- Added an experimental heading-shared Q policy, exact H1R.4 turn replay, and a movement-only reward for turning tasks.
- Added terrain-validated obstacle fixture probes, locked obstacle levels, signed turn/transport regression, and paired frozen evaluation.

### Phase 12A.3-H1R.6 sequential obstacles

- Added natural11 sequential obstacle witnesses and structured fixture rejection counts.
- Added headless residual training and paired evaluation with episode-private odometry memory.

### Phase 12A.3-H1R.7 goal perception and private memory

- Added bounded local marker observation, egocentric recall and actor-bound headless episode recovery.
- Added paired goal and memory ablations over the existing authoritative locomotion and O3 fixtures.

### Phase 12A.3-H1R.8 multi-step navigation

- Added deterministic O3 replay capture, analysis and a local canvas viewer.
- Added independent compact-state, local detour-reward and short-history residual Q ablations.

### Phase 12A.3-H1R.9

- Added frozen H1R.8 post-obstacle replay analysis, headless local goal recovery, and bounded learned navigation skills.
- Added matched goal-recovery and hierarchy ablations with the existing O3 threshold and separate stopping metrics.

### Phase 12A.3-H1R.10

- Added action-conditioned navigation belief and CPU-only Double DQN with bounded replay, checkpoint/resume and held-out ablations.

### Phase 12A.3-H1R.11

- Added deterministic action collapse diagnostics and controlled exploration, replay, initial-value and reward ablations.

### Phase 12A.3-H1R.12

- Added supervised action-outcome prediction from authoritative motor feedback and frozen-predictor Double DQN ablations.

### Phase 12A.3-H1R.13

- Added a local affordance teacher audit, committed demonstrations, behaviour cloning and frozen navigation comparison.

## Phase 12A.3-H1R.14 · Egocentric compass and DAgger

- Add a local tangent compass, action confusion diagnostics, and headless dataset aggregation on authoritative natural11. [Study report](docs/PHASE_12A3_H1R14_REPORT.md)

## Phase 12A.3-H1R.15 · Closed-loop recovery

- Add natural11 blocked-walk and pocket witnesses, archived policy replay, and a preregistered fresh-world R1 comparison. [Study report](docs/PHASE_12A3_H1R15_REPORT.md)
