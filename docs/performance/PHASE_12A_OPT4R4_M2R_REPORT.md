# Phase 12A.1R.2-OPT.4R.4-M2R: Maritime Planning and Safety Refinement

Branch `feature/phase-12a1r2-opt4r4-m2r`, from the M2 branch (`55e4544`). Node 24.24.0, Intel i7-8650U (4 cores / 8 threads), Linux, Chromium SwiftShader for the browser views (no GPU). Every number below was measured on this machine on this branch; nothing is projected.

## Summary

- **New rules, not changed ones.** `natural7` = natural5 + `vessels-2` + `cargo-1`. natural6 (`vessels-1`) keeps the M2 behaviour exactly: its 10 M2 tests, host check, scenarios and byte fixtures pass unchanged. The catalog limits (seats, pens, payload, cargo, speed, range, depth, waters) are the M2 ones and were not weakened.
- **Planning left the tick.** A natural7 voyage command takes 14 ms (M2: 559–3 354 ms, inside the command). The search runs in a worker thread on the Dedicated Host (tick p50 10.9 ms, max 14.9 ms while a 5.5 s search runs) or in time slices on the page thread (max slice 56–64 ms).
- **Routes and helm use the physics hull.** The sailboat A → B → C → A runs with **0 held moves** (M2 on the same scenario: 26) and berths within 0.7–0.8 m. Raft and boat scenarios: 0 held moves.
- **Stale routes are never accepted.** Results are checked against the vessel's current epoch, rules, payload, draft, position, range and crew; a fork, a host restart or a transfer makes a pending result stale and it is planned again.
- **Reservations** for berths, landings and cargo drops; two bodies were refused the same landing in the scenarios.
- **Presentation**: quantity-aware instanced cargo, shore store piles (not drawn at all in M2), seated passengers, boarding and landing transitions.
- **Gate status: not complete as a phase.** See K. OPT.5 and Phase 12A.2 have not started; no vehicle RL.

## Baseline (M2 branch, before any change)

| Command | Result |
|---|---|
| `npm run typecheck`, `npm run build`, `npm run test:host-cli`, `npm run assets:validate` | PASS |
| `npm test` | 279 / 280: the known flaky embodiment timeout (`tests/embodiment.test.ts`, 5 s budget under load) |
| `npm run test:host`, `npm run test:ecology-host`, `npm run test:m2-host` | PASS |
| `check-world-migration.mjs natural5` / `natural6`, `check-host.mjs --ecology --world natural6 --radius 128` | PASS |
| `npm run m2:scenarios` | PASS; voyage command 0.56–3.35 s (sync search), sailboat 26 held moves, vessel step p95 90 ms / max 115 ms |

## A. Rules and compatibility

- `transportRules = ["vessels-1", "vessels-2"]`; `natural7Model` in `models`; `validModel` accepts the transport key set of natural6 or natural7 as a whole.
- All v2 behaviour is behind `transport.version === "vessels-2"`. natural6 checkpoints restore, validate and replay as before (M2 test 4: digest equality after a mid-voyage restore).
- `--world natural7` for `sim:host` and `check-host.mjs`; `--model natural7` for `world:migrate`.

## B. Asynchronous planning

```
voyage command ─ cheap checks, berth reservation, PlanRequest → transport.plans (sealed)
       │ engine.handOver (after each seal; idempotent by id)
       ▼
PlanExecutor ── InlinePlanner (setTimeout slices; browser, tests)
            └─ WorkerPlanner (worker_threads; Dedicated Host)
       │ finished PlanResult (plain data)
       ▼
engine.advance → resolvePlans (before stepTransport) → order | stale → re-request | failed / timeout → berth released
```

- **Request** (`PlanRequest`): `id` (`Plan-n`), `vessel`, `type`, `purpose` (voyage / replan), `world` {seed, radius, rules}, `region`, `epoch`, `tick`, `due` (tick + 2), `deadline` (tick + 240), `attempt`, `from` / `forward` (where the hull was), `start` (after backing off a berth), `goal` / `to` / `berth`, `dest`, `payloadKg`, `draft`, `energy`, `maxMetres`.
- **Acceptance** only at `tick ≥ due`, so the order tick does not depend on how fast a machine plans, unless the search is slower than 2 ticks; then the order starts at the first tick after the result arrives. The route itself is deterministic (below).
- **Stale** if the region epoch, rules, payload or draft changed, the hull moved more than 1 m, the route no longer fits the range, the crew is short or the hull disabled. Stale results are re-requested for the current state up to 2 times; range, crew and disabled give up at once.
- **Failure and timeout.** A failed search (no route, worker crash, executor timeout) or no result by the deadline ends the request: the pending berth is released and, for a replan, the voyage ends where the hull lies.
- **Executors** never see world state beyond the request and never write it. `WorkerPlanner`:
  - bounded pool (1–4);
  - priority by (due, id);
  - idempotent `submit`;
  - `forget` cancels queued work and drops running work when it finishes;
  - `timeoutMs` terminates the thread and fails the job;
  - a crashed worker is replaced and its job retried once, then failed;
  - statistics: search ms, queue ms, worker CPU ms, crashes, timeouts, cancellations.
- **Restart.** A restored checkpoint keeps its pending requests; the first sealed tick hands them to the new executor. A restart or fork bumps every authority epoch, so a result computed for the old epoch is stale and is planned again.
- The **test driver** (`Run.advance`) waits for due requests before a tick (`planner.settle`), emulating host wall time so scenario replays are reproducible. The real host never waits.

## C. Hull-aware navigation

- **Grid.** Cube-sphere grid at ≤ 1.6 m and ≤ a third of the hull length (sailboat / boat at R 128: 1.5 m; raft at R 512: 1.0 m). M2 used a fixed 1.5 m (R 128) / 3 m (R 512) grid and the centre point only.
- **Node test.** The hull's disc floats: centre, a 16-point ring at L/2 + spacing/2 + 0.1 m and an 8-point ring at half of it, all in allowed water with depth ≥ loaded draft + catalog clearance + 0.15 m and current within the hull's limit. Near a stalled hull (replan) only the centre is required within one hull length.
- **Route check.** The string-pulled route is swept with the oriented 11-point physics outline every 0.5 m, on the line and ± a cross-track tolerance (min(0.8, 0.25 + 0.05 L) m); every corner is swung in 15° steps. The first and last runs (alongside berths) use the bare loaded draft and no side offset. Failing nodes are blocked and the route repaired (≤ 6 times).
- **Determinism.** The search is a generator yielding every 16 expansions and every 8 swept poses; the result does not depend on slicing (test: 1 ms slices give the same digest) or on the thread (host check: worker route = inline route).
- **Helm v2** follows the swept corridor:
  - pure pursuit of the current run with a lookahead of max(3, 0.5 L) m;
  - speed limited so a corner's swing (turn radius from the yaw rate at that speed) stays inside the tolerance;
  - braking for the remaining route;
  - stop and turn in place when more than 0.3 rad off the run;
  - a one-move probe along the actual heading;
  - no improvised detours: after 6 held ticks a replan is requested (≤ 3 per voyage).
- **Physics unchanged.** The 4-substep hull physics, impact handling, `fenceVessels` (no teleport) and the berth leg are the M2 code paths; nothing was relaxed.

| Sailboat A → B → C → A (seed 73, R 128) | natural6 (M2) | natural7 (M2R) |
|---|---|---|
| arrivals, berth error | 3, 0.7 / 0.8 / 0.8 m | 3, 0.7 / 0.7 / 0.8 m |
| held (refused) moves | **26** | **0** |
| ticks per leg | 596 / 238 / 166 | 245 / 410 / 162 |
| planned route | 424 / 284 / 213 m (centre point) | 424 / 293 / 213 m (hull) |
| repairs needed | – | 0 / 0 / 0 |

B → C takes 410 ticks in natural7: the hull-aware route keeps to water wide enough for the swept hull and the helm slows for each corner; M2's 238 ticks included cutting corners into shallows (those were among the 26 held moves).

## D. Landing reservations

| Kind | Created by | Radius | Ends |
|---|---|---|---|
| `berth` | voyage request (pending) | L/2 + 0.5 m | pending: plan failed / timed out / stopped; held (from arrival): the hull is more than L away |
| `landing` | disembark | body radius | the body moves more than radius + 0.5 m away, boards again, or 20 ticks |
| `cargo` | unload | pile radius | 5 ticks (the same vessel's next drop within 0.8 m extends it) |

- Each record: stable `Res-n` id, kind, holder (entity or vessel), vessel, region of the point (`region(at)`), point, radius, tick, `until` (null for berths), state.
- **Refusals.** A second vessel's request for a reserved berth; a disembark or unload onto another body's landing, a drop being handled, a standing body or another owner's pile ("landing occupied: landing reserved by Hare-10 (Res-6)"). The command then picks a free landing within reach; if none is safe and free, the passenger stays aboard.
- **Validation** (`check.ts`, on every restore): at most 64; unique per kind / holder / state; holder exists; region equals the point's region; landings and drops never overlap each other; berths never overlap berths.
- In the scenarios: Kin-B1 was refused Hare-10's landing and landed after the hare moved on; Kin-B2 was refused Kin-B1's landing on the raft and given another; at B the logs went to a free spot next to Kin-A2.

## E. Cargo visuals

- One instanced mesh per model part and visual per hull (`InstancedMesh`, shared library geometry and materials; instance buffers disposed on change, LOD change and removal).
- Models per entry: ceil(quantity × unit mass / visual mass) (crate 10 kg, sack 15 kg, basket 4 kg, log 22 kg, branch 8 kg, stone 9 kg), at least one per entry, at most six places per slot (three across, two high). Every category gets a model before extra models are added. Logs and branches lie fore and aft.
- Ground stores (piles left by unloading) are now drawn with the same layout around the pile point; M2 drew none.
- Quantities are read from the vessel / store view only; nothing is written back.

## F. Passenger animations

- `SEATED` is built at load time from the humanoid rig's own clips: IDLE gives each bone's rest rotation, REST (crouch) the axis of each joint's flexion. SEATED bends hips 1.35 rad, knees 2.0 rad, ankles 0.45 rad, spine 0.18 rad, drops the pelvis 0.5 m so the feet stay on the seat point, and sways spine and head over 3.2 s for balance. No new asset or clip file.
- Boarding: 0.7 s eased step from where the actor was drawn to its seat with a 0.3 m arc (STEP_OVER clip), then SEATED. Landing: the reverse, ending at the authoritative landing pose, then the actor's own action clips again.
- The authority has already moved the body when the transition starts; the animation never decides a position.

## G. Distributed host tests

`npm run test:m2r-host` (final run):

| Check | Result |
|---|---|
| pending-plan checkpoint (sailboat at B, B → C requested) | tick 445, `Plan-9` due 447, 33 976 bytes |
| worker route = inline route | 293 m, 4 552 nodes |
| cancel while running | dropped |
| crashing worker | replaced, retried once, then failed (2 crashes) |
| hung search (3 s timeout) | thread terminated, failed after ~4.1 s |
| `fork --import` (epochs bumped) | `Plan-9` stale ("authority epoch changed: replanning") → `Plan-11`, never accepted as is |
| SIGKILL while `Plan-11` runs; `start` from the store | restart bumps epochs again: `Plan-11` stale → `Plan-12` accepted (293 m); same vessel, crew and cargo; no teleport; 0 held moves |

`check-host.mjs --ecology --world natural7 --radius 128` (coordinator, replicas, election, transfer, recovery on a natural7 world) and `check-world-migration.mjs natural7`: see the test table.

## H. Checkpoint compatibility

- natural6 checkpoints are unchanged (no new keys); natural7 adds `transport.plans`, `transport.reservations` and the order keys `origin`, `to`, `berth`, `replans`, `waiting`. `check.ts` requires exactly these keys per version.
- **natural6 → natural7** (`world:migrate --model natural7`): plans and reservations added empty; active orders gain `origin` = hull position, `to` = last waypoint, `berth` null, `replans` 0, `waiting` "" (route kept).
- **natural7 → natural6**: refused while a route is being planned ("Migration refused: Cannot drop vessels-2 while routes are being planned (Plan-2)…"); otherwise reservations are dropped (reported) with the v2 order keys, and the natural6 fleet comes back byte-for-byte (CLI check 15).
- Backup, verification and rollback are the existing `world:migrate` ones; no save is overwritten (the CLI refuses existing output paths).
- Tested states: pending plan request (unit test 6, host check), active voyage (CLI 15), mid-voyage checkpoint (unit test 5), landing reservation (unit test 7), interrupted host transfer (host check: fork and SIGKILL mid-search).
- **Determinism.** Uninterrupted and restored runs reach the same world digest (unit tests 5 and 6). Inline and worker planning give identical worlds for the whole sailboat scenario (same outcome ticks, same frame digests).

## I. Performance

Wall clock, Node, the machine above. `npm run m2r:scenarios` writes `m2r-bench.json` (summary in `opt4r4m2r/data/`).

| Measure | M2 (natural6) | M2R (natural7) |
|---|---|---|
| voyage command (sailboat legs) | 3 354 / 2 544 / 559 ms | 14.2 / 14.2 / 13.8 ms |
| route search wall time (inline) | inside the command | 2 777 / 4 438 / 802 ms |
| route search in a worker (B → C) | – | 5 550 ms wall, 5 543 ms worker CPU, 410 ms queue (worker start-up) |
| engine tick while B → C is searched, free-running host, 50 ms period | blocked for the whole search in the command | worker: p50 10.9, p95 14.1, max 14.9 ms; inline slices: p50 37.4, p95 56.7, max 137.1 ms |
| scenario `advance` p50 / p95 / max (sailboat) | 15.4 / 50.6 / 133.3 ms | 13.6 / 23.8 / 119.1 ms |
| `stepTransport` alone, mid-voyage, 200 ticks p50 / p95 / max | 8.5 / 90.3 / 114.9 ms | 4.1 / 6.4 / 9.8 ms |
| held (rejected) moves, sailboat | 26 | 0 |
| hull sweep cost (A → B route, 2 495 poses) | – | 853 ms, 342 µs per pose |
| mid-voyage checkpoint | 30 626 B (6 932 gzip) | 31 330 B (7 145 gzip) |
| restore + seal, mid-voyage | – | 2.6 ms median |
| process RSS after scenarios | – | 735 MB; one worker adds ~228 MB |

Notes:

- The M2 vessel step's p95 of 90 ms came from wedged hulls probing escapes; with no held moves the v2 step stays under 10 ms.
- Inline slicing is for the browser and tests. It bounds each slice (8 ms target), but sweeps and expansions are not divisible below one generator step, so slices reached 56–64 ms; the Dedicated Host uses the worker.
- Worker memory is dominated by each worker's own Vite module loader (it imports the TypeScript planner); see K.
- Browser views: SwiftShader, 1 200 × 800, DESKTOP_HIGH; 1–16 fps and 109–361 k triangles per view, in `opt4r4m2r/data/visual-m2r.json` (software rendering numbers, not GPU numbers).

## J. Visual evidence

`python scripts/check-m2r-visual.py` loads each sealed checkpoint from `npm run m2r:scenarios` into the page (`window.__origins.load`, restored and validated by the browser engine) and places the camera relative to the vessel or the reserved landing. Reservation rings (blue berth, yellow landing, green cargo) are observer tooling.

| Sheet | Views |
|---|---|
| [navigation.webp](opt4r4m2r/visual/navigation.webp) | r01 sailboat passing the island shoals (A → B, least depth 3 m beside the hull while underway); r02 raft mid-river at R 512; r03 sailboat on the final approach to C's berth; r10 ocean voyage; r11 first region crossing; r12 mid-voyage checkpoint (tick 79) restored and advanced in the page to tick 84, still underway |
| [people-cargo.webp](opt4r4m2r/visual/people-cargo.webp) | r04 Kin-A2 on its reserved landing at B, the log pile on its cargo reservation; r05 boarding: before, during the transition, seated; r06 two founders seated; r07 Kin-B1 seated with Hare-10 in its pen; r08 quantity-aware cargo (10 logs, 6 grain, 12 berries, 4 stones: 6 log, 2 sack, 2 basket, 2 stone models); r09 unloading: the pile ashore |

Visual shortcomings:

- SEATED is derived procedurally: knees and hips bend about the rig's crouch axes, so the pose reads as seated on a low thwart; hands rest at the sides.
- Store piles sit on the terrain mesh at the pile point; on steep ground a model can clip the slope.
- Several views were captured before terrain streaming reported converged (SwiftShader under load); the vessels and NPCs are always fully loaded.

## Tests (final run on this branch)

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | PASS, 32 files, **289 / 289** (M2 baseline: 279 / 280 with the flaky embodiment timeout; it passed this run) |
| `npm run build` | PASS |
| `npm run test:host-cli` | PASS (rejects `--planner-workers 9` with a usage error) |
| `npm run assets:validate` | PASS (no asset changed) |
| `npm run test:host`, `npm run test:ecology-host` | PASS |
| `npm run test:m2-host` (natural6) | PASS, unchanged from M2 |
| `npm run test:m2r-host` | PASS (section G) |
| `check-world-migration.mjs natural5` / `natural6` / `natural7` | PASS (natural7 adds check 15: natural6 ⇄ natural7 through the CLI) |
| `check-host.mjs --ecology --world natural6 --radius 128` / `natural7` | PASS (13 checks each, including crash recovery, quorum loss, interrupted handoff rollback and stale writer refusal; this check runs a natural7 world, not a voyage: voyages across host restarts are in `test:m2r-host`) |
| `npm run m2:scenarios` (natural6) | PASS; same stats, legs, results and capacity outcomes as the M2 baseline, and all 13 checkpoints restore to the same worlds (identical except the session id) |
| `npm run m2r:scenarios`, `python scripts/check-m2r-visual.py` | PASS, 12 views, no page errors |

## K. Limitations and open items

- **Worker memory.** Each planner worker starts its own Vite loader to import the TypeScript planner: about 228 MB RSS and 0.4 s start-up per worker. A bundled worker would remove both; not done here.
- **Browser planning** runs inline; slices are bounded to one generator step but reached 56–64 ms.
- **Acceptance tick.** The order tick equals the due tick when the search is faster than 2 ticks; otherwise it follows wall time. Routes are deterministic, and the restore and replay tests pass, but two hosts planning at different speeds start the voyage at different ticks. Replicas adopt the coordinator's sealed snapshots, so they never diverge.
- **Epoch changes count as stale attempts.** A third epoch change before acceptance gives the request up ("stale"); the vessel stays where it is and a new voyage command is needed.
- **Planner cost.** Hull sweeps cost ~340 µs per pose; the B → C search takes 4.4–5.5 s. Acceptable off the tick; not tuned.
- **Visuals.** Procedural seated pose; no dedicated SIT / BOARD clips (the 13 missing humanoid clips from the asset brief are still missing).
- No vehicle RL, no NPC-initiated voyages; commands are host-side.
- No physical GPU, LAN, Android or iPhone measurements.

## L. Readiness for OPT.5

- **Ready:** voyage planning off the tick with stale-result protection; hull-aware routes; reservations for landings and drops; natural6 compatibility; deterministic restore; host recovery mid-search.
- **Before OPT.5:** a bundled worker (memory), and a decision on whether replicas should accept results at deterministic ticks (for example, a fixed planning budget in ticks) if any consumer needs tick-identical schedules across hosts.
- OPT.5 and Phase 12A.2 have **not** started.

## Reproduction

```
npm run m2r:scenarios -- m2r-evidence/checkpoints
npm run build && npx vite preview --port 4173 --strictPort
PREVIEW_URL=http://localhost:4173/ SCREENSHOT_DIR=m2r-evidence QUALITY=DESKTOP_HIGH python scripts/check-m2r-visual.py
npm run test:m2r-host
node scripts/check-world-migration.mjs natural7
node scripts/check-host.mjs --ecology --world natural7 --radius 128
npx vitest run tests/m2r.test.ts tests/m2.test.ts
```
