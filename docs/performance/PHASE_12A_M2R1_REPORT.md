# Phase 12A.1R.2-OPT.4R.4-M2R.1: Planner Runtime and LAN 3D Demo

Branch `feature/phase-12a1r2-opt4r4-m2r1`, from the M2R branch (`0f615c7`). Node 24.24.0, Intel i7-8650U (4 cores / 8 threads), Linux, Chromium with SwiftShader (software WebGL, no GPU). Every number below was measured on this machine on this branch. **All browser viewers ran on the same machine as the server**: this is not a physical multi-device LAN test, and no phone, tablet, second computer or GPU was tested.

## Summary

- **Bundled planner workers.** Worker threads import a prebuilt, self-contained planner bundle (127 KiB) instead of starting a Vite TypeScript loader: worker RSS when ready 25.5 MB (was 118.3 MB), after a search 71.8 MB (318.9 MB), start 72 ms (490 ms). Same protocol, crash recovery, timeout and bounded pool.
- **Deterministic acceptance (`work-1`).** A plan is accepted at a tick computed from the search's own work, not from wall time. Two hosts (worker vs inline executor) forked from the same checkpoint made the same decisions at the same ticks. Results slower than their work budget are still accepted when they arrive (never blocking the tick) and are logged `late N`.
- **Browser planner in a Web Worker** with transferred buffers, stale rejection, crash retry and main-thread fallback. The main thread spends 0.1 ms per plan handling the result instead of 4.3 s of slices (max slice 121–134 ms). On SwiftShader, rendering dominates long tasks either way.
- **LAN 3D demo** (`npm run demo:lan`): one authoritative world, read-only 3D viewers on the LAN, reconnection, quality profiles, host metrics, worker monitor, viewer list. Three browser viewers and the server-side test passed. See [LAN_3D_DEMO.md](../LAN_3D_DEMO.md).
- **Gate status: incomplete.** No physical second device, Android, iPhone or GPU measurements. OPT.5 and Phase 12A.2 have not started; no vehicle RL; no new vehicle types.

## Baseline (M2R branch, before any change)

| Item | M2R |
|---|---|
| Planner worker | `scripts/host/planner-worker.mjs` started Vite's `createServer` and `ssrLoadModule` to import TypeScript: about 230 MB RSS per worker |
| Acceptance | at `due` (filing tick + 2) if the result was there, else at the first tick after it arrived: wall-clock dependent |
| Browser | inline time slices only (max slice 56–64 ms on M2R scenarios) |
| LAN | `npm run dev:lan` / `preview:lan` (Vite) served the app; no shared-world viewer, no host metrics endpoint |

## A. Bundled Node planner worker

- `src/transport/plan-entry.ts` exports exactly what the worker needs: `planVoyage`, `planner`, `routeDigest`, `searchWork`, `worldOf`.
- `scripts/host/bundle-planner.mjs` builds `dist-host/planner-core.mjs` with Vite's SSR build (`noExternal`, no public dir), then:
  - refuses a bundle that imports anything or contains Vite;
  - writes `planner-core.manifest.json`: sha-256 of every source under `src/` that the bundle depends on, plus the build config.
- `npm run build:planner`; also the last step of `npm run build`. `dist-host/` is ignored by Git.
- `scripts/host/planner-pool.mjs` calls `bundleStatus` at start. The Dedicated Host calls `ensurePlannerBundle` first, which rebuilds a stale bundle. A pool given an explicit `script` (tests, the legacy benchmark) skips the check. No TypeScript is transpiled at runtime.
- Protocol, priority, idempotent submit, cancel, timeout (thread terminated), crash replacement with one retry, and the 1–4 bound are unchanged. The pool adds `workers()` (id, jobs, busy since) and `memory()` (`worker.getHeapStatistics()` per thread).
- The old worker moved to `scripts/bench/legacy-planner-worker.mjs`, marked benchmark only.

**Memory** (`npm run test:m2r1-host`, `scripts/bench/planner-memory.mjs`). Each number is the mean of 2 fresh processes, each running one worker and one A → B sailboat search (371 m, 3570 poses):

| Per worker process | Vite loader (M2R) | Bundled (M2R.1) |
|---|---|---|
| RSS when ready | 118.3 MB | **25.5 MB** |
| RSS after the search | 318.9 MB | **71.8 MB** |
| Worker heap when ready | 25.3 MB | 6.7 MB |
| Worker heap after the search | 156.4 MB | 18.4 MB |
| Start (spawn → ready) | 490 ms | **72 ms** |
| Search | 2554 ms | 2076 ms |

The route digest is identical for the TypeScript inline executor, the bundle in-process and the bundled worker thread: `4e3b2b79` (371 m, 204 nodes). A failing request gives `6cb54724` in all three.

`GET /metrics` on a running host (1 worker): worker heap 10 MB; step p50 / p95 / max 37.5 / 53.9 / 91.9 ms. The same host with the inline executor: 53.8 / 79 / 195.1 ms, with a max slice of 84.6 ms.

## B. Browser module Web Worker planner

- **`src/transport/plan-worker.ts`** is a module worker that imports the same planner.
  - It receives a `PlanRequest` with an id and returns the result.
  - Waypoints come back as a transferred `Float64Array`.
  - Fault injection (`crash`, `hang`) exists for tests.
  - It needs no Web Crypto: the digest is FNV-1a.
- **`src/transport/browser-planner.ts`** defines `BrowserWorkerPlanner`, a `PlanExecutor`.
  - 1–2 workers, 60 s timeout, queue limit 16, unread-result limit 32.
  - Cancelled and stale results are ignored and counted.
  - A crash is retried once. After 3 crashes, or with no `Worker`, all jobs move to the main-thread `InlinePlanner`.
  - Statistics: `transferredBytes`, `maxHandlerMs`, `fallback`.
- **Page setup.** `?planner=worker` is the default; `?planner=inline` forces main-thread slices. The page's engine accepts results with the same `resolvePlans` as the host. The worker never sees the world, only the request.

**Measurement** (`scripts/check-m2r1-browser.py`, production build on `http://localhost`). Setup:
- natural7 R128, loaded M2R checkpoint "sailboat loaded at A";
- an A → B voyage, then one tick every 250 ms until accepted, while rendering at DESKTOP_INTEGRATED on SwiftShader;
- 2 runs per mode, `data/browser-planner.json`.

| | Web Worker | Main thread (inline) |
|---|---|---|
| Accepted | tick 54, digest `504e30b7`, not late (both runs) | tick 54, digest `504e30b7`, not late (both runs) |
| Planner time on the main thread | result handler max **0.1 ms**; 240 B transferred | slices totalling the search (4.3 s), max slice **121 / 134 ms** |
| Search wall time | 5.4 / 6.8 s (in the worker, competing with 2 terrain workers) | 4.3 / 4.3 s |
| Long tasks during the voyage request (≈ 11 s) | 8 / 9, total 1.1 / 1.4 s, max 718 / 872 ms | 12 / 12, total 1.5 / 1.4 s, max 719 / 731 ms |
| rAF gap p95 / max | 483 / 717 and 867 / 1000 ms | 517 / 733 ms (both runs) |

Under software rendering, a frame takes 0.3–1.3 s, so long tasks are mostly rendering. The worker removes 3–4 planner long tasks (> 50 ms each) and all planner time from the main thread, but frame gaps are dominated by SwiftShader. A GPU device would show the difference more clearly; **not measured**.

The acceptance tick and digest were equal in both modes (work-1, section C). A worker crash, hang, cancel, full queue and missing `Worker` are covered by `tests/m2r1.test.ts` with a fake Worker. A real-browser crash was not injected.

## C. Deterministic scheduling (`work-1`)

- **Request state.** `PlanRequest.schedule = "work-1"` on every new request. The field is part of the sealed request, versioned per request, and validated (`check.ts` refuses any other value). Requests in older checkpoints (no field) keep the M2R rule: accepted at `due`, or on arrival if later.
- **Ready tick.**
  - `searchWork = 2 × expanded nodes + swept poses` is counted by the deterministic search itself.
  - `readyTick = max(due, filing tick + ceil(searchWork / 200))`.
  - Example: the A → B route (204 nodes, 3570 poses) is ready 20 ticks after filing.
- **Acceptance** (`resolvePlans`, ordered by request id, before `stepTransport`):
  - a finished result waits until its ready tick;
  - stale checks (epoch, rules, payload, draft, position, range, crew) are the M2R ones, applied at that tick;
  - outcomes carry `digest`, `ready`, `late`, and the log detail ends with `#digest`.
- **Late results.** If the executor is slower than the budget, the result is accepted at the tick it arrives, `late N` is logged, and the tick is never blocked. This is the one case where acceptance depends on wall time, and it is visible in the log.
- **Route digest.** FNV-1a 32-bit over the waypoints at 1e-9 resolution. It is a fingerprint for comparison and replay, not a security hash.

**Evidence**

- `tests/m2r1.test.ts`:
  - results available 0 ticks, 3 ticks or exactly at the ready tick give the same acceptance tick, digest and world;
  - a result 5 ticks late is accepted on arrival and logged `late 5`;
  - a pre-M2R.1 request is accepted at `due`.
- `npm run test:m2r1-host`: two Dedicated Hosts, one with a worker-thread executor and one inline, were forked from the same pending-plan checkpoint. They produced the same decisions to tick 137: `37 Plan-7 stale authority epoch changed: replanning`, then `57 Plan-9 accepted 371 m … #4e3b2b79`, then paused at 137 / 137.
- Browser: worker and inline both accepted at tick 54 with `#504e30b7`.

**What is and is not claimed.** Deterministic replay holds, and two executors agree, whenever no result is late. Wall-clock completion still varies. In `m2r:scenarios`, ticks run back to back (no 250 ms tick interval), so the worker result was 13 ticks late (`accepted at tick 524 … late 13`) while the inline one was ready at 511. That run is therefore not tick-identical, and the log says so. Tick-identical independent execution is only claimed for the runs above, where nothing was late.

**Changed outcomes (natural7 only, recorded).** New natural7 voyages now start at their work-based ready tick instead of `due`:
- M2R sailboat scenario: Plan-7 at tick 54 (was 19), Plan-13 at 511 (447), Plan-15 at 930 (859). Total 1106 ticks (was 1021).
- Still 3 arrivals and 0 held moves; berths 0.8 / 0.7 / 0.3 m.
- Routes are the same within the changed start pose: 4551 vs 4552 nodes, 212 vs 213 m.
- Raft and boat scenarios: same outcomes, 2 ticks later.
- natural6 is unchanged (`m2:scenarios`: same scenarios, commands and capacity results as the M2 baseline; only gzip sizes differ, because of the random session id).

## D. LAN server

`scripts/lan/server.mjs`, `scripts/lan/net.mjs` (details in [LAN_3D_DEMO.md](../LAN_3D_DEMO.md)):

- **Binding and access**
  - Binds one private or loopback address. `0.0.0.0` and public addresses are refused before anything starts.
  - Peers outside private ranges get 403; a Host header other than the served names gets 421.
  - The Dedicated Host stays on 127.0.0.1.
- **What it serves**
  - The production `dist/`, with an SPA fallback; dotfiles and traversal are refused.
  - `GET /api/state`, `/api/metrics`, `/api/ping`.
  - `GET /api/events`: SSE with the current frame on connect, `retry: 1500`, a 15 s heartbeat, per-viewer rate 1, 2 or 4 frames/s, Last-Event-ID reconnect counting, 32 viewers max.
  - `POST /api/telemetry`: 2 KB limit, origin check, 10 posts per 10 s, whitelisted fields.
  - No command or control endpoint.
- **Host polling.** One reader polls the host's `/state` every tick interval and `/metrics` every second, then fans frames out with a `lan: {at, seq}` stamp.
- **Headers.** CSP (self; blob/data for glTF textures), nosniff, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, CORP same-origin, `Permissions-Policy`. COOP only over HTTPS.
- **Launcher (`npm run demo:lan`, `scripts/lan/demo.mjs`)**
  - Strict `parseArgs`: `--bind --port --name --https --host-port --dir --import --ms --planner-workers --no-build --list --help`.
  - Checks Node 24 and dependencies, and rebuilds a stale `dist/`.
  - Validates the address, certificate (SAN, key match, validity, key outside the repository) and web port **before** starting a host. This was a fix in this milestone: the bind check used to run after the host had started.
  - Reuses a host already answering, or starts one: `fork --import` of the demo fleet seed once, then `start`. It resumes a paused host and prints the URLs.
  - Ctrl+C stops what it started; the host saves the world.

**Demo fleet world** (`demoFleetScenario`, `scripts/lan/seed-demo.mjs`): natural7, R512, seed 73, about 50–125 s to build.
- Raft on a river at B with Kin-B1, Kin-B2 and Hare-9.
- Boat on the coast at A with Kin-A1, Kin-A2.
- Sailboat at C with Kin-C1, Kin-C2 and cargo: log ×3, berries ×8, grain ×6, stone-axe ×2. Provisions come from a real store, loaded through the normal commands.
- Each vessel is given a real voyage: raft 58 m, boat 269 m, sailboat 396 m. Berths are chosen by ring sampling around the start.

## E. Demo URLs (actual, this machine)

```
http://192.168.2.179:4180/?demo=planet
http://192.168.2.179:4180/?demo=terrain
http://192.168.2.179:4180/?demo=wildlife
http://192.168.2.179:4180/?demo=vehicles
http://192.168.2.179:4180/?demo=workers
http://192.168.2.179:4180/?demo=multiplayer
```

The address is detected at start; the client has no hardcoded IP. Evidence runs used port 4190 and host port 8800 for separate worlds. `?quality=DESKTOP_HIGH|DESKTOP_MEDIUM|MOBILE_LOW` and `?rate=1|2|4` are optional.

## F. Connected clients and shared-world synchronisation

**Server-side** (`npm run test:lan-demo`, Node clients on this machine, `data/lan-demo.txt`):
- Two viewers received 14 common revisions with identical bytes (10 KB each).
- Arrival skew between viewers: p50 0.2 ms, max 0.4 ms. Server → viewer: p50 0.6 ms.
- A rate-1 viewer got 6 frames while the others got 14.
- Reconnect with Last-Event-ID resumed the same world. A Host header spoof got 421; the host port was refused on the LAN address.
- A second launcher reused the host, and a second host on the same directory was refused (database locked).
- Stop and restart resumed the same world (session and tick kept).

**Browser viewers** (`scripts/check-lan-demo-visual.py`, `data/lan-browser.json`). Three Chromium viewers opened the LAN address `http://192.168.2.179:4190/` from this machine:

| Viewer | Profile | fps | frame p50 | draws | triangles | patches | terrain workers |
|---|---|---|---|---|---|---|---|
| A desktop 1280×800 | DESKTOP_MEDIUM | 1.1–2.0 | 333–800 ms | 162–190 | 113–153 k | 126–156 | 2 |
| B phone 390×844 (touch emulation) | MOBILE_LOW | 1.2–1.4 | 450–717 ms | 109–133 | 48–75 k | 6 | 1 |
| C desktop 1280×800 | DESKTOP_HIGH | 0.6–0.8 | 1.2–1.5 s | 103–190 | 62–153 k | 9–93 | 2 |

Ranges cover 4 full runs. Three software-rendered viewers share 8 threads with the host and the server, so these are not device numbers. An earlier single-viewer run reached 7.5 fps.

- **Same world.** All three viewers had the same session, seed, radius, rules, NPC, wildlife and vessel identities, the same vessel positions, passengers, animals and cargo, and the same region owners for the same revision.
  - Example: session `1d47bd97`, 11 NPCs, 30 wild animals, 3 vessels, revision 1061 on all three.
  - Region ownership: 6 faces, 1 owner, epoch 2.
- **Sync delay** (server stamp → frame accepted, using the clock offset from the lowest-RTT ping): 10–324 ms (A), 305–486 ms (B at 2 frames/s), 141–264 ms (C) across runs.
  - With 1–1.5 s software frames, the page's own timers are delayed, so this in-browser figure is coarse. One later telemetry snapshot even showed a negative value (−571 ms) for viewer C.
  - The server-side figure above (0.6 ms p50) is the network path. The browser figure is dominated by rendering delay.
- **Independent cameras.** Viewer A dragged and zoomed (its camera moved 0.093–0.454 units); viewer B's camera did not move. The world kept advancing in one session.
- **Reconnect.** Viewer B went offline for 5 s: state "reconnecting", world frozen at its last tick. Back online, it resumed the same world in 0.3–5.2 s, with no stale frame accepted and no new world.
- **Read-only.** `POST /api/state`, `/control`, `/api/command` returned 404 / 405 / 404. The page has no command controls.
- **No page errors** during the checks in 4 full runs.
  - One earlier run (before this report's runs) logged "Undefined direction" from `geometry.ts` `tangent` on viewer C. It was not reproduced afterwards, and the cause is unknown. It is listed as open.
- **Worker monitor and host metrics** (`?demo=workers`). The host column comes from the host's `/metrics`: 1 planner thread, jobs, heap, step 73.4 / 134.5 / 154.4 ms at R512 with 3 viewers. Browser workers are this page's terrain workers.
  - The observer runs no planner, and says so.
  - The cache hit rate and browser worker memory are not exposed by the runtime and are shown as not measured, not invented.

## G. Security and secure context

| Check | Result |
|---|---|
| LAN HTTP (`http://192.168.2.179`) observer | works without a secure context (no Web Crypto, no SharedArrayBuffer) |
| `?ecosystem` on LAN HTTP | stops with the HTTPS explanation before any worker starts (unchanged rule) |
| `localhost` | secure context; the browser planner benchmark ran there |
| HTTPS option | `--https` with `ORIGINS_CERT` / `ORIGINS_KEY`. SAN, key match, validity and key-outside-repository are checked. **Not exercised with a real certificate in this milestone**: no certificate was created and none is committed |
| COOP / COEP / SharedArrayBuffer | COOP over HTTPS only; COEP not sent, so no SharedArrayBuffer (no current feature needs it on the observer) |
| Service Workers | none registered (needs a secure context; not used) |

Security is not disabled anywhere. CLI parsing stays strict, and no certificate, key or token is in the repository.

## H. GPU and mobile

| Target | Status |
|---|---|
| Second computer on the LAN | **NOT TESTED** (all viewers on the serving machine) |
| Android phone / tablet | **NOT TESTED** |
| iPhone / iPad | **NOT TESTED** |
| Discrete or integrated GPU | **NOT TESTED** (SwiftShader only) |
| Phone-sized touch emulation in Chromium | tested (viewer B, MOBILE_LOW) |

## I. Regression tests

| Command | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | 293 / 294 in the full run; the failure is the known flaky `tests/embodiment.test.ts` "hierarchical detail releases its geometry…" 5 s timeout under load (as in the M2 baseline). `npx vitest run tests/embodiment.test.ts` alone: **5 / 5 PASS** |
| `npx vitest run tests/m2r1.test.ts tests/m2r.test.ts tests/m2.test.ts` | PASS (5 + 9 + 10) |
| `npm run build` (includes the planner bundle) | PASS |
| `npm run test:host-cli`, `npm run assets:validate` | PASS |
| `npm run test:host`, `npm run test:ecology-host` | PASS |
| `npm run test:m2-host` | PASS (natural6 unchanged) |
| `npm run test:m2r-host` | PASS (worker = inline route, crash/hang/cancel, fork stale replanning, SIGKILL mid-search recovery; bundled workers) |
| `npm run test:m2r1-host` | PASS (A–C) |
| `npm run test:lan-demo` | PASS (section F) |
| `check-world-migration.mjs natural5` / `natural6` / `natural7` | PASS (NPC ids, memory, brain, vitals unchanged) |
| `check-host.mjs --ecology --world natural6 --radius 128` / `natural7` | PASS |
| `npm run m2:scenarios` (natural6) | PASS, same outcomes as the M2 baseline |
| `npm run m2r:scenarios` (natural7) | PASS; changed acceptance ticks recorded in C (`data/m2r-bench-m2r1.json`) |
| `scripts/check-m2r1-browser.py` | PASS (B) |
| `scripts/check-lan-demo-visual.py` | PASS, 4 full runs |

## J. Visual evidence (PHASE_12A_LAN_3D_DEMO)

Captured through the LAN observer (`http://192.168.2.179:4190/`, DESKTOP_HIGH, SwiftShader) from the live host world. Sheets are in `opt4r4m2r1/visual/` and per-view telemetry and vessel manifests in `opt4r4m2r1/data/lan-browser.json` and `lan-vessels.json`.

| # | Item | Evidence |
|---|---|---|
| 1 | planet | `lan-world.webp` 1 |
| 2 | three continents | `lan-world.webp` 1–4 (orbit plus region views on A, B, C) |
| 3 | mountains / plateaus | hills and slopes only (`lan-world.webp` 5, sailboat backdrop). **No dedicated mountain-range shot in this set** |
| 4 | rivers / oceans | `lan-world.webp` 3–4, `lan-vessels.webp` 1–2 |
| 5 | forests | `lan-world.webp` 6 (GLB trees at ground level with an NPC). Captured by a separate probe on the same observer build and session type; the scripted forest shot missed the trees twice |
| 6 | wildlife and birds | ibex `lan-world.webp` 5. **Bird close-ups were not captured**: birds are small and fast, and the 9 m shots missed them |
| 7 | NPC populations A / B / C | Kin-A1/A2 (boat), Kin-B1/B2 (raft), Kin-C1/C2 (sailboat); Fern-E in the forest |
| 8 | raft on a river | `lan-vessels.webp` 1–2 |
| 9 | boat near the coast | `lan-vessels.webp` 3 |
| 10 | sailboat at sea | `lan-vessels.webp` 4 |
| 11 | NPC passengers | `lan-vessels.webp` 1–5 (seated) |
| 12 | animal passengers | `lan-vessels.webp` 1: Hare-9 on the raft, confirmed by the frame manifest at tick 1173. The hare is an initial animal: it dies of age at tick 1200, aboard (logged `died-aboard`, a lifecycle event), so a long-running demo loses it |
| 13 | visible cargo | `lan-vessels.webp` 5 (crate beside the passenger). Cargo is small at this scale, and slot 4 is hidden from some angles (`lan-vessels.webp` 6) |
| 14 | worker monitoring | `lan-panels.webp` 1 |
| 15 | multiple clients | `lan-panels.webp` 2–3 (viewer list with 3 viewers; phone viewer) |

## K. Compatibility

- **natural6.** Unchanged: tests, host check, scenarios, migrations.
- **natural7 checkpoints from M2R.**
  - They load, and pending requests without `schedule` keep the M2R rule.
  - New requests use `work-1`, so new voyages start a few ticks later than under M2R (C).
  - No world rule id was edited, and no `*-natural*.json.gz` fixture or terrain/props reference was regenerated.
- **NPC state.** Identity, memory and vitals are untouched by any change.
- **`dist-host/`** is a build product; `npm run build` or the host recreates it.
- **Quality profiles.** `DESKTOP_MEDIUM` and `MOBILE_LOW` are aliases; the existing names still work.

## L. Remaining limitations

1. No physical multi-device, phone or GPU test (H). All FPS figures are SwiftShader with several viewers on one CPU.
2. Late planner results (a search slower than its work budget) are accepted on arrival, so acceptance depends on wall time in that case; it is logged. The budget (200 work units per tick) was set from this machine: about 2–3 units per ms in warm searches, roughly 2× headroom at 250 ms ticks.
3. In-browser sync-delay figures are coarse under software rendering (F).
4. HTTPS mode is implemented and checked by code, but not exercised with a real trusted certificate here.
5. Evidence gaps: no bird close-up, no dedicated mountain-range ground shot, small cargo. The scripted forest shot is unreliable (a probe shot is used instead).
6. Animal passengers in the demo world die of age after about 440 ticks (about 2 minutes at 250 ms).
7. An intermittent "Undefined direction" page error was seen once on a viewer; cause unknown.
8. The worker monitor cannot show the terrain cache hit rate or browser worker memory: the runtime does not expose them.
9. `npm test` still has the known flaky embodiment timeout under load.

## M. Readiness for OPT.5

- **Ready:**
  - planner workers with about 4× less memory and 7× faster start;
  - deterministic, logged acceptance;
  - a browser worker executor with fallback;
  - a LAN path for multi-viewer demos with host and viewer metrics.
- **Before OPT.5:**
  - run the LAN demo on at least one real second device (phone and desktop GPU) and record device, browser, fps and sync delay;
  - decide whether late results should be impossible (for example a larger budget, or a bounded wait) for any consumer that needs tick-identical schedules;
  - confirm the "Undefined direction" error does not recur.
- OPT.5 and Phase 12A.2 have **not** started.

## Reproduction

```
npm run build
npm run test:m2r1-host
npm run test:lan-demo
npx vitest run tests/m2r1.test.ts
npx vite preview --host 127.0.0.1 --port 4173 --strictPort &
BASE=http://localhost:4173/ python scripts/check-m2r1-browser.py
npm run demo:lan                      # prints the LAN URL
LAN_URL=http://<printed address>/ OUT=lan-evidence python scripts/check-lan-demo-visual.py
```
