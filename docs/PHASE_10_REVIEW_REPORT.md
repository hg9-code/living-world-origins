# Phase 10 review · Persistent planet and dedicated authority

> Historical audit of ebbeaa13. For current commands and validation after corrections, use [host recovery testing](HOST_RECOVERY_TESTING.md). The original HTTP LAN procedure below is superseded by [TLS migration](DEDICATED_HOST_MIGRATION.md).

**Release decision — hold two-PC deployment.** The experimental host can run unattended, save and resume. The coordinated migration path worked with separate processes on one Linux machine. A copied standalone database produced two active writers for the same world ID. Do not copy a live or stopped authority directory to create a replacement host.

## A–B. Executive summary and scope

This review separates the following versions.

- Inspected base `origin/main` at `53797715` (Phase 09). No dedicated host script there. The browser coordinator, optional voting relay and short headless episode runner are different programs.
- Local candidate `feature/phase-10-host` at `ebbeaa13`. The working tree also contains an uncommitted TCP partition test in `scripts/check-host.mjs`, Git blob `1070af56b9f9b469f3dbe2ec49ed7fed8266addb`. Results including that test apply to the working tree. No remote CI result is inferred. Implementation and test changes predate the audit freeze. This report is the only audit change to the project.
- Inventory covered 228 tracked files, 71 existing Markdown files under docs, project instructions, README, changelog, scripts, entry points, workers, protocols and both workflows. The original Phase 10 attachment body was unavailable. The requirements used here are the supplied host and migration extensions and the subsequent audit brief. No other original Phase 10 scope is certified.
- Missing at audit start: `docs/DEDICATED_HOST_MIGRATION.md`, `docs/HOST_FAILOVER.md`, `docs/HOST_AUTHORITY.md`, `docs/HOST_RECOVERY_TESTING.md`. No Phase 10 host guide or dedicated persistence protocol was found. README and CHANGELOG describe through Phase 09. The roadmap's prerequisites do not prove implementation.

## C–E. Completion matrix

PASS denotes the named check only. NOT EXECUTED means there is no runtime evidence for that case. BLOCKED indicates unavailable test infrastructure. PARTIALLY_IMPLEMENTED includes deliberately restricted modes. Paths are relative to the repository. P1–P7 below identify supplemental probes.

|Feature|Expected behaviour|Actual implementation|Verification method|Test result|Status|Evidence location|Recommended action|
|---|---|---|---|---|---|---|---|
|Standalone host|Run with zero browsers|Node, Vite TS loader, pinned Q1, six regions|Process test, P1|PASS|IMPLEMENTED_AND_TESTED|scripts/host/main.mjs, src/host/engine.ts|Document Node 24|
|No graphics requirement|Run without a window or context|Engine calls simulation directly, renderer in viewer only|Trace imports and launch|PASS|IMPLEMENTED_AND_TESTED|src/host/engine.ts, view.ts|Keep browser-free CI|
|Autonomous ticks|Actors and ecology change with no viewer|Timer advances and seals all faces|Compare snapshots and close Chromium|PASS|IMPLEMENTED_AND_TESTED|scripts/check-host.mjs, P2|Add longer storage soak|
|Pause/resume/status|Local command control|Loopback HTTP, pause survives restart|CLI and process tests|PASS|IMPLEMENTED_AND_TESTED|scripts/host/main.mjs, P1|Expose last confirmed commit age|
|Save|Export validated committed state|Temp file, fsync, rename|Inspect transfer.json|PASS|IMPLEMENTED_AND_TESTED|scripts/host/store.mjs, P1|Protect backup history|
|Restore|Reopen latest valid world|Automatic on same directory, manual cluster import only|Restart, compare, CLI probe|PASS restart, restore command exits 1|PARTIALLY_IMPLEMENTED|P1, scripts/host/main.mjs|Document semantics and recovery options|
|Shutdown|Drain and checkpoint|Timer stops, queued work closes, last commit survives, no extra final save|Compare journal sequence and process exit|PASS durability, no shutdown record|PARTIALLY_IMPLEMENTED|P1, main.mjs shutdown|Acknowledge after close or expose final receipt|
|Checkpoint integrity|Detect damaged data|Outer digest, inner SHA-256, structural validation, mirror|Corrupt primary then both copies|PASS mirror, double damage refuses startup|PARTIALLY_IMPLEMENTED|scripts/host/store.mjs, P3|Add independently durable recovery|
|Authority in one directory|One local writer|SQLite lifetime lock|Second port, same directory|PASS|IMPLEMENTED_AND_TESTED|scripts/check-host.mjs|Keep local disks only|
|Authority across copied directories|Exclude concurrent continuation|Each copy grants solo ownership independently|P4 clone test|FAIL|BROKEN|scripts/host/store.mjs, P4|Fence restore centrally or mint a new world ID|
|Cluster ownership|Only current term and boot can write|Single sequencer, three seats, two votes, prior hash and replay|Reject former leader, isolate TCP|PASS locally|IMPLEMENTED_AND_TESTED|scripts/host/election.mjs, P5|Require one protected ledger|
|Manual migration|Transfer world and continue on another machine|Coordinator pending record plus operator file copy|P2 and P5 local handoff|PASS local, LAN NOT EXECUTED|PARTIALLY_IMPLEMENTED|scripts/host/member.mjs|Run physical protocol below|
|Planned cutover|Fence before activation|Clear leader, nominate up-to-date target, bump epochs|Pause A to B, running B to A|PASS|IMPLEMENTED_AND_TESTED|scripts/check-host.mjs|Measure loaded LAN gap|
|Automatic failover|Require eligible replacement and votes|A/B candidates and W witness|Kill B with A and W alive|PASS|IMPLEMENTED_AND_TESTED|P5|Test independent failure domains|
|Lost majority|Freeze new commits|Membership expires after 2.2 s, coordinator checks authority|Kill witness with one other seat left|PASS after expiry|IMPLEMENTED_AND_TESTED|P5|Document the stale membership window|
|Interrupted transfer|Safe recovery|Pending record survives coordinator restart, cancel triggers fresh vote|Restart in pending state and cancel|PASS|IMPLEMENTED_AND_TESTED|P5|Exercise crash during file installation|
|Coordinator availability|Survive control-plane loss|Freezes until same ledger returns|Kill/restart coordinator|PASS safe stop, no automatic replacement|PARTIALLY_IMPLEMENTED|P5|Provide disaster recovery or replicated control plane|
|Cluster checkpoints|Single consistent six-face commit|Full validated snapshot, asynchronous member copies|Compare all regions at equal tick|PASS locally|PARTIALLY_IMPLEMENTED|P2, engine.ts|Define durability under ledger loss|
|Viewer reconnect|Catch up to current world|Public polling with session, revision, term and tick checks|Chrome restart and handoff|PASS fixed endpoint|IMPLEMENTED_AND_TESTED|src/host/client.ts, P2|Test endpoint change explicitly|
|Viewer endpoint discovery|Follow a changed address|URL fixed for page lifetime|Source inspection|NOT EXECUTED|NOT_IMPLEMENTED|src/host/view.ts|Use stable service URL|
|Planet continuity|Wrap, poles, gravity, tangent, crossings|Unit sphere and geodesic transport|Planet suite and circuit|PASS|IMPLEMENTED_AND_TESTED|tests/planet.test.ts, P6|Test irregular terrain routes|
|Navigation|Learn routes without global resource positions|Local odometry, survey and supplied waypoint graph|Cognition and scaling suites|PASS limited model|PARTIALLY_IMPLEMENTED|src/planet/navigation.ts, tests/scaling.test.ts|Evaluate unknown terrain|
|Resource accounting|No invalid stock or unexplained consumption|Two bounded patches per face|500 ticks, per-step balance|PASS|IMPLEMENTED_AND_TESTED|src/planet/simulation.ts, P7|Extend across more seeds|
|Ecological dynamics|Living vegetation and habitats|Discrete stock, scripted grazers, ambient wave|Source and soak|PASS simplified model|PARTIALLY_IMPLEMENTED|src/planet/simulation.ts|Define growth and habitat state|
|Seasons and population dynamics|Seasonal transitions, births and population series|No seasonal state or demographic model|Source inspection|NOT EXECUTED|NOT_IMPLEMENTED|src/host/engine.ts, src/planet/simulation.ts|Specify separately before implementation|
|NPC continuity|Preserve identity, physiology, memory, adaptation|Owned Mind v1 on Q1 actors|Full comparisons after restart and transfer|PASS|IMPLEMENTED_AND_TESTED|P1, P2, tests/cognition.test.ts|Extend to more populated worlds|
|Social learning|Legitimate local observation and reports|Prior gestures, nearby signals and personal feedback|Regression tests|PASS component tests|PARTIALLY_IMPLEMENTED|src/planet/social.ts, src/cognition|Measure dedicated-world social exposure|
|Safety and privacy|Plant-only, non-lethal, no private public frames|Independent validator, public projection, full records on trusted hosts|Safety tests, view inspection|PASS within trust model|IMPLEMENTED_AND_TESTED|src/safety.ts, tests/host.test.ts|Audit access and transport|
|Distributed face workers|Independent leased face computation|Browser mode supports one remote face. Dedicated mode runs all faces locally|Trace both paths|NOT EXECUTED on dedicated workers|NOT_IMPLEMENTED|src/planet/clock.ts, src/host/engine.ts|Clarify scaling target|
|Performance controls|Cap cost and expose diagnostics|Timer skips busy cycles, RSS and CPU totals, bounded state|Soak and source|PASS counters, no hard CPU cap|PARTIALLY_IMPLEMENTED|P6, P7, scripts/host/main.mjs|Budget queue depth, latency and CPU|
|Windows and macOS|Native terminal operation|Portable Node entry, Linux validation only|Static inspection|NOT EXECUTED|IMPLEMENTED_NOT_TESTED|package.json|Run native lifecycle tests|
|Two physical PCs|Independent hosts, LAN, recovery|Only loopback processes available|Hardware inventory|NOT EXECUTED|BLOCKED|Section L|Schedule isolated LAN exercise|
|Service installation|Optional managed startup|No shipped Windows service or systemd unit|Repository inventory|NOT EXECUTED|NOT_IMPLEMENTED|scripts, workflows|Optional operational work|

## F–G. Host and headless assessment

The dedicated entry loads the TypeScript engine through Vite middleware, closes the loader, then uses a Node HTTP server and a serial promise queue. Install dev dependencies. Three.js remains a repository dependency for rendering. The authoritative path creates no DOM, WebGL or Three.js scene. The dedicated loop uses one Node process per role. No browser Worker, WebRTC or renderer drives its ticks.

`npm run headless` runs the older finite episode experiment. `npm run signal` runs a separate signaling/voting service. Neither is the dedicated host. Browser-only `?planet` and `?COGNITIVE_LEARNING_DEMO` remain separate worlds. `?host` observes a public projection. GitHub Pages serves static client assets only.

### Verified command surface

Use Node 24 with the full project checkout. In CMD, PowerShell or a Linux shell run the following at the project root. Only Linux was executed. Use a second terminal for controls.

```sh
npm ci
npm run typecheck
npm run test
npm run build
npm run sim:host -- start --port 8790 --dir runs/solo
```

```sh
npm run sim:host -- status --port 8790
npm run sim:host -- pause --port 8790
npm run sim:host -- save --port 8790
npm run sim:host -- stop --port 8790
```

Wait for the process to exit. Restart with the identical start command. Check status and run `npm run sim:host -- resume --port 8790` if paused. With no arguments `npm run sim:host` defaults to start, port 8790 and directory `runs/host-8790`. Changing the directory can create a new world. A supplied seed applies to creation, not replacement of an existing world.

There are no `host:start`, `host:stop`, `host:status`, `host:export` or `host:restore` package scripts. No standalone restore-from-file or world validation CLI exists. The actual controls above returned zero in the local probe. `npm run sim:host -- restore` returned 1 and “Unknown command”. Server rejections return HTTP 409, and unavailable endpoints can produce uncaught fetch errors. A successful stop response precedes actual shutdown. A successful process launch does not prove a cluster lease. Check coordinator status.

## H–I. Persistence and integrity

The SQLite directory contains lock.sqlite and world.sqlite. The latter pins a scope and keeps three most recent records with a duplicate within each row. FULL synchronous transactions save each successful tick. World v1 contains session ID, revision, region ticks, seed, radius, six owners and epochs, poses, actor IDs, body, vitals, actions, previous bearing, cognitive records, stocks, ambient temperature and up to 32 migration events. Policy hashes reference the separately installed model. Population is an actor list. Vegetation is represented only by stock and patch geometry. Climate consists of the ambient value and deterministic tick/seed inputs.

Manual transfer.json contains the planet and digest. Cluster term, pause, pending destination and boot decisions live separately in the coordinator record. The file alone cannot prove current authority. No independent schema version for that outer record, content migration path, or authenticated export signature was found. SHA-256 detects damage under a trusted reference. Export fsyncs the temporary file and renames it. Parent-directory durability after power loss was not measured.

P1 confirmed exact world equality after stripping only expected revision, owner and epoch changes. P3 showed the host checks only the newest row, with its same-row mirror. Refusing an older version protects committed memories. Recovery from loss of both copies still requires a trusted source at the committed revision.

## J–K. Migration and authority

`HostMigrationManager` exports the last locally committed snapshot on manual request. The coordinator compares the submitted head and term before recording a pending transfer. A file can exist after a failed request. Always verify pending target and digest. `HostAuthorityTransfer` clears the leader and increases the term. The replacement installs the matching checkpoint through `CommittedStateReplication`, participates in an election and receives a new boot ownership epoch on every face. The browser stays on the coordinator URL.

`HostElectionIntegration` uses fixed A/B/W credentials. W cannot become a host. Votes require a matching random election round and candidate, a candidate vote and a second live vote. Liveness uses a 2.2 s window. After election, writes require recent membership, a matching leader, boot, term, head hash and replayed next-state hash. No synchronous two-replica write acknowledgement is required. A disconnected member can temporarily show a stale role but cannot commit through the coordinator without its checks. The safety boundary is one trusted sequencer and one authoritative ledger. Copying that ledger to create independent coordinators is outside this guarantee.

## L. Physical two-PC runbook · NOT EXECUTED

Use disposable data, the same source revision, Node 24 patch version, model and lockfile. Run `npm ci` on both PCs. Use a protected private network or encrypted tunnel. The built-in service uses HTTP bearer keys. Do not expose it directly on the Internet. Allow only the intended machines to reach TCP 8790. Do not forward the loopback /control route. Example coordinator address 192.168.1.20 is PC B. Replace it consistently. Keeping coordinator and witness on B permits migration off A. Loss of B would also remove arbitration. For independent failure tests put them on separate protected infrastructure.

Generate three distinct random secrets locally with `node -e "console.log(Array.from({length:3},()=>require('node:crypto').randomBytes(32).toString('hex')).join(','))"`. Give only the appropriate single secret to each member. In separate shells set HOST_KEYS on the coordinator and HOST_KEY on each member. Replace placeholders before use. For example PowerShell uses `$env:HOST_KEYS='Akey,Bkey,Wkey'` and `$env:HOST_KEY='Akey'`, CMD uses `set "HOST_KEY=Akey"`, Bash uses `export HOST_KEY='Akey'`. Apply the corresponding syntax to HOST_KEYS as well. Keep the keys in A,B,W order on restart.

1. PC B, coordinator shell with HOST_KEYS. Start exactly one ledger.
   ```sh
   npm run sim:host -- coordinator --bind 0.0.0.0 --port 8790 --dir runs/ledger
   ```
2. PC B, separate witness shell with W key. PC A, active shell with A key. Run the respective lines.
   ```sh
   npm run sim:host -- witness --port 8793 --coordinator http://192.168.1.20:8790
   npm run sim:host -- start --id A --port 8791 --dir runs/A --coordinator http://192.168.1.20:8790
   ```
3. On B run `npm run sim:host -- status --port 8790`. Confirm A, quorum true and advancing ticks. Optionally run `npm run dev` and open the printed local site with `?host=http://192.168.1.20:8790`. Avoid mixed HTTPS and HTTP. Record the session, tick and term.
4. Manual test with B member stopped. On A run the following and require successful responses.
   ```sh
   npm run sim:host -- pause --port 8791
   npm run sim:host -- save --port 8791
   npm run sim:host -- manual B --port 8791
   npm run sim:host -- status --port 8791
   ```
   Confirm on the coordinator that leader is null, pending target is B, manual is true and the hash matches. Only then run `npm run sim:host -- stop --port 8791` on A. Wait for exit. Transfer only `runs/A/transfer.json` over authenticated file transfer to `incoming/transfer.json` on B. Create the incoming folder first. With SSH enabled an example from A is `scp runs/A/transfer.json operator@192.168.1.20:incoming/transfer.json` if the destination resolves to the intended folder. Compare file hashes on both machines with `node -e "console.log(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(process.argv[1])).digest('hex'))" incoming/transfer.json` using the source path on A. The whole-file hash differs from the internal world digest.
5. On B use the B key in a new shell.
   ```sh
   npm run sim:host -- standby --id B --port 8792 --dir runs/B --coordinator http://192.168.1.20:8790 --import incoming/transfer.json
   ```
   Verify `npm run sim:host -- status --port 8792` and coordinator status. Require B, no pending transfer, same session and paused tick, higher term, no errors. Save B with `npm run sim:host -- save --port 8792`. Compare parsed snapshot data on both sides, excluding revision, region owner and epoch only. All actor fields including brains and stocks must match. Require every epoch to increase by one. Stop on any discrepancy. Resume with `npm run sim:host -- resume --port 8792`. Verify advancing ticks and reload the viewer.
6. Restart A with the original clustered start command. Confirm it follows B. Request return on B with `npm run sim:host -- migrate A --port 8792`. After A takes ownership request `npm run sim:host -- migrate B --port 8791` on A. For normal subsequent B starts use the same standby line without --import. A member's launch role is not its current leadership.
7. For a failed pending transfer reconnect the initiating seat, verify quorum and pending status, and use `npm run sim:host -- cancel --port 8791` for an A-initiated transfer. Check a fresh election. Never cancel by reverting a database. To test failover disconnect A when A leads and B and W remain connected. Wait for B and higher term. Reconnect A and verify a control requiring leadership is rejected. Then remove quorum and confirm the committed hash freezes after expiry. Restart the same ledger after a coordinator outage. Record times, session, terms, ticks, epochs and resource/NPC comparisons at each boundary.

## M. Planet and ecosystem

The six faces partition authority on one sphere. Longitude wraps, poles are traversable and heading is parallel transported. The controlled Nova circuit bypasses terrain and survival. Passing it establishes geometric continuity only. The survey controller and supplied waypoint graph are separate from Ferns' private navigation. The planet simulator uses face-local social perception. Border patches can be perceived across faces but the intake target comes from the current face. Existing canonical patches are well inside their faces. Boundary interaction parity for arbitrary layouts remains unverified.

Each face has a plant and water patch with stock 0–3. Every 30th tick a patch regains at most one unit. Valid intake decrements one. The field ecosystem in src/social is separate. Dedicated deer use scripted movement and grazing, not the richer field model. Ambient temperature changes by face latitude and a seeded sine term. Terrain biomes exist, but no coupled soil, seasons, vegetation lifecycle, population turnover, habitat carrying capacity or historical resource ledger was found. The five initial actors are Nova, two Ferns and two deer. A zero-health actor is skipped, not replaced. Do not equate 10,000 ticks with ecological equilibrium.

## N. NPC continuity

The deployed experiment uses pinned Q1 plus per-Fern cue/action values. Mind v1 stores episodes, semantic and spatial links, current goal and strategy, personal estimates, hints and adoption records. Actor body and vitals are outside Mind but inside the same commit. The validation path checks owner, bounds, policies and distinct entity IDs. Phase 09 evidence includes consolidation, forgetting, direct evidence overriding reports, social experiments and per-actor adaptation. The dedicated default starts Ferns on separate faces. Social acquisition under sustained dedicated play remains unverified.

Only public projections reach viewers. The entire world is available to trusted A/B hosts and coordinator, including private memories. The witness receives metadata rather than snapshots. Authority migration is not confidential computing. Protect transfer files and ledgers. Plant-only and non-lethal gates remain in src/safety.ts and the simulation action path. Existing tests sample these invariants and cannot establish correctness for all future policies.

## O. Distributed simulation

The browser region subsystem (src/planet/clock.ts, link.ts, worker.ts and verification.ts) uses a tick barrier, delegated face, verification and migration. Browser storage includes IndexedDB and the optional relay election service in scripts/relay.mjs. The dedicated host reuses geometry, simulation, migration and snapshot logic but has another election and storage implementation. Its six regions derive from the same prior frame. Migration runs before sealing the next revision. The coordinator independently recomputes the full transition and compares the proposed digest. A committed frame is consistent under that service. It does not combine independently running browser sessions or lease dedicated faces to browser workers.

A and B can be behind the coordinator. A successful coordinator commit can precede local installation or be followed by a lost reply. Subsequent beats fetch the latest head. Replica acknowledgement is not part of the coordinator commit. The tested loss of a host did not require rollback. Loss of the coordinator's durable disk is a different failure.

## P–R. Evidence, performance, tests and build

Linux cloud machine, AMD EPYC 9V74, Node 24.22.3. Commands ran from the repository root or a disposable working-tree copy. Samples below come from distinct runs. No physical PC pair, native Windows, macOS, integrated GPU or mobile test was available. No rendering FPS, bandwidth guarantee or long-term disk endurance claim is made.

|Check|Result|Observed evidence|
|---|---|---|
|Baseline npm test|PASS|128 cases in 13 suites before host work|
|npm ci in disposable copy|PASS|53 packages added, npm warned about esbuild install script policy|
|npm run typecheck|PASS|tsc --noEmit. The .mjs host scripts are outside tsconfig|
|npm run test|PASS|129 cases in 14 suites, 7.90 s in audit copy|
|npm run build|PASS|TypeScript and production Vite build, bundling 2.43 s in audit copy|
|Pages-base build|PASS|GITHUB_REPOSITORY=hg9-code/living-world-origins, local bundling 3.45 s. No deployment performed|
|npm run headless|PASS|10 earlier-phase episodes, 10,762 steps, 231 contacts|
|npm run benchmark:planet|PASS|120-step orbit, four faces, closure error 1.98 × 10⁻¹⁴ m|
|npm run test:host|PASS|Linux child processes, loopback and temporary SQLite stores, including working-tree partition probe|
|npm run benchmark:host|PASS|10,000 in-memory engine ticks. No durable writes in this benchmark|
|scripts/check-host-browser.py|PASS|Chromium closed, tick 26 to 46, restarted host and reconnected at 72|
|Direct restore subcommand|FAIL|HTTP 409 and CLI exit 1. Use startup restore|
|Copied standalone authority|FAIL|Two local writers for one session, P4|
|Both head copies damaged|PASS rejection, BLOCKED recovery|Exit 1 despite older rows, P3|
|Physical two-PC LAN, Windows, macOS, power pull, independent disk failure|NOT EXECUTED|Required equipment or fault environment absent|

**P1 — Local lifecycle.** In a fresh temporary directory run the CLI sequence in F with a 100 ms interval. After pause at tick 22, compare parsed SQLite latest snapshot with the paused restart, removing revision and the six owner/epoch fields. The remaining records matched exactly. Separate stop while paused at tick 37 left SQLite sequence 42 before and after. Process exit 0. SIGTERM also exited 0. This verifies existing durability and contradicts a distinct shutdown checkpoint claim. Startup to listening in the probe was 786 ms new and 616 ms after restart, including Node and module loading.

**P2 — Browser and migration.** In an isolated harness on ports 19260–19263, start coordinator, A and W. Pause after learning. Attach Chromium to the production preview, export via manual B, wait for A to stop, copy transfer.json locally, launch B with --import, save and compare. Viewer observed tick 22 term 2 A paused, then tick 22 term 4 B paused. Session and events were equal. Every region was equal after removing owner and incremented epoch. Reload after resume showed tick 34 term 4 B. This is a fixed coordinator endpoint on one machine. Separately, the browser smoke closes Chromium entirely and observes continuing ticks. No hosted LAN transfer was tested.

**P3 — Integrity.** scripts/check-host.mjs corrupts primaryCopy on the newest row and validates the mirror restart. In a separate stopped disposable copy, replace both newest payloads with invalid text. Three rows remained. Startup exited 1 with “Committed head damaged. Refusing rollback”. Do not run corruption probes on real data.

**P4 — Fork.** Stop a disposable paused solo instance, copy its directory, start the original and the copy on different ports and resume each. Both reported the same session, term 2, leader solo, tick 30 and revision 32, with different hashes. Different owners alone can change hashes. The violation is two writable histories for one identity. This did not demonstrate two successful writers against one shared coordinator. A second process using the same directory failed its SQLite lock.

**P5 — Process integration.** In the audited run the unattended host progressed from tick 0 to 19. Snapshots showed changed minds, physiological benefit, ambient temperature and motion. The paused handoff retained tick 26 and incremented every epoch. Coordinator handoff took 130 ms. End-to-end observation including local save checks took 320 ms. Running return to the first observed subsequent commit took 281 ms. Manual export tick was 32. Forced active-process loss took 2.36 s from failure injection to observing tick 42 after sample 41. This bounds observed recovery in one trial, not a guaranteed zero-loss RPO under disk failure. Quorum loss froze the hash. Restarting the same coordinator, rollback of an interrupted pending handoff and a live TCP cut with stale-writer rejection passed. Earlier development runs exposed a manual flag collision and timed out. The pre-audit candidate distinguishes the migration flag from the heartbeat receipt. The rerun passed.

At takeover B reported 6,830 bytes of snapshot data, 3.34 ms latest snapshot response time, 17,684 total application bytes and 36,556 B/s over a short startup window. CPU 182.89 ms in 483.75 ms and RSS 121,298,944 bytes. Metrics exclude transport headers, and response time excludes durable installation. The solo sample used 191.32 ms CPU in 1.94 s and 109,568,000 bytes RSS. These are different workloads. An incremental migration CPU cost cannot be isolated from them.

**P6 — Geometry and longer run.** tests/planet.test.ts covers poles, seam, 100,000 short steps and one live Nova through E, F, W, B and E. Benchmark modes produced the same digest. The dedicated engine soak reported 15.125 s wall, 15.503 s process CPU, about 661 ticks/s and 1.51 ms/tick, max snapshot 10,379 bytes and sampled peak RSS 161,267,712 bytes. Fern-E and Fern-F ended at health 1 with 159 and 125 intake events respectively. This is one seed and bounded time. No guaranteed CPU ceiling follows.

**P7 — Storage and ecology diagnostic.** In a temporary directory on seed 73, run 500 serial engine advances and FULL SQLite saves. Time each separately with performance.now. For each tick verify all patch stocks are within 0–3 and sum of capped pre-consumption stock less final stock equals the increase in aggregate actor meals, including deer and water. All 500 comparisons passed with 34 total units. Reopen and verify the last digest 50 times. Sorted samples at indices floor(0.5n) and floor(0.95n), in ms:

|Operation|Median|p95|
|---|---:|---:|
|Engine advance with validation and seal|1.63|3.72|
|Synchronous durable save|3.17|6.96|
|Warm store open and validated load|0.74|1.17|

The last measurement excludes interpreter startup, model load and election. The default 250 ms interval limits normal local scheduling to about four ticks/s. Busy cycles are skipped. There is no catch-up during downtime. Rendering runs in a separate optional process. No matched rendering-overhead test was executed.

## S–U. Issues and implementation plan, awaiting authorization

|Priority|Severity|Evidence and consequence|Proposed correction and acceptance check|
|---|---|---|---|
|P0|CRITICAL|P4. A copied solo ledger retains the world ID and enables divergent memories and epochs. Operators cannot safely merge the resulting histories. Copying an arbiter could similarly defeat the single-ledger assumption.|Make portable continuation require an external ownership decision. Give intentional offline forks new identities. Test concurrent restores on isolated disks. Never promote a copied directory.|
|P0|HIGH|P3. Same-row duplicates share one failure domain. The coordinator remains a single point of durability and availability. Losing its head can permanently block progress.|Specify recovery authority and independent signed commit receipts, backup and restore checks. Exercise total ledger loss and stale backups. Do not silently roll back.|
|P0|HIGH|Member traffic carries bearer keys and private snapshots over HTTP by default. Local control relies on loopback and headers. A reachable untrusted network can compromise privacy or authority.|Require encrypted authenticated transport, protected local control and key handling. Keep controls out of reverse proxies. Verify unauthorized requests are rejected.|
|P1|HIGH|Cluster writes check live membership but do not require durable voter replication. Seats on the same physical machine can fail together. A heartbeat window can mask a recent loss.|Define the replication guarantee and failure domains. Measure acknowledged-write survival during power loss, minority partitions and delayed acknowledgements.|
|P1|MEDIUM|Synchronous SQLite, full-state validation and coordinator replay share the event loop. Full snapshot transfer, an uncapped promise queue and response buffering can increase latency under load.|Bound admission and response sizes, measure event-loop lag, storage and sustained RSS. Preserve verification when optimizing.|
|P1|MEDIUM|Browser and host clocks, elections and journals differ. Host cannot lease faces to browser workers. Different runtimes could disagree on floating-point replay hashes.|Version the shared contract and test identical trajectories across supported platforms. Specify whether remote face integration is required.|
|P1|MEDIUM|No explicit final receipt on stop, no solo file recovery command, outer metadata lacks schema migration. A fresh directory can silently create another world.|Separate creation from recovery, validate requested identity and add durable shutdown acknowledgement. Test crash points and erroneous paths.|
|P2|MEDIUM|Simplified ecology and limited social exposure. The existing study does not demonstrate long-term social or ecological equilibrium.|Specify resource, climate and population invariants and run multiple long seeds.|
|P2|LOW|Dedicated guides absent, command naming differs from suggested aliases, test changes are local and .mjs is outside typecheck.|Publish tested runbooks, include the partition test in review and add static checking for Node code.|

No proposed fix, roadmap update, release or Phase 11 work was performed during this review.

## V. Final assessment

1. **Browser-free startup?** Yes on the local candidate with Node 24. No dedicated entry on the inspected main branch.
2. **Continues after closing browsers?** Yes, P2.
3. **Entire world saved?** Yes for current simulated planet fields. No single export contains all control-plane decisions, model files or unimplemented ecology.
4. **Restore?** Yes from the same healthy journal or its same-row mirror. Cluster import requires an approved pending transfer. No arbitrary solo file restore.
5. **Memories preserved?** Yes for the tested actors at equal ticks, P1 and P2.
6. **Distributed consistency?** One sequencer commits a coherent six-face snapshot. Replicas may lag. No quorum-durable distributed transaction was demonstrated.
7. **Manual A to B?** The coordinated process workflow passed locally. Physical PC migration is unverified.
8. **Safe LAN file transfer?** Operator-managed copy and validation are required. No integrated secure LAN file service or physical verification.
9. **Can the old host be fenced?** Yes within the single coordinated scope. No across copied standalone directories.
10. **Can clients reconnect?** Yes through the unchanged coordinator URL. Automatic discovery of a new URL is absent.
11. **Ecological persistence?** Yes for current stocks, actors and temperature. No seasons or demographic model.
12. **Phase 01–09 invariants?** Regression tests passed. This is scoped evidence, not proof for every device and trajectory.
13. **Incomplete features?** Cross-copy exclusion, independent durable recovery, encrypted deployment, full ecology, operational guides and physical validation.
14. **Required before sign-off?** Resolve P0 issues, define the durability and shutdown contract, close the P1 test gaps and execute the physical runbook with recorded comparisons.
15. **Ready for real two-PC deployment?** **No.** Suitable only for a controlled evaluation with disposable data and a single protected coordinator.
