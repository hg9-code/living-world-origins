# Dedicated host validation after the Phase 10 audit

The [original review](PHASE_10_REVIEW_REPORT.md) describes the earlier candidate. Its insecure LAN examples and restore limitations are historical. Use the [current authority guide](HOST_AUTHORITY.md) and [migration runbook](DEDICATED_HOST_MIGRATION.md).

## Reproduce

On Node 24 with OpenSSL available, run `npm ci`, `npm run typecheck`, `npm run test`, `npm run test:host`, `npm run benchmark:host` and `npm run build`. The process tests create isolated temporary worlds and certificates. They need free loopback ports starting at 18970 and a test TLS listener on 18980. Override TEST_PORT to move the range. Run on an isolated machine. For viewer smoke use Python with Playwright and its Chromium runtime. Start `npm run preview`, then run `python scripts/check-host-browser.py` from another terminal. PREVIEW_URL overrides the default http://localhost:4173/ and needs its trailing slash. The smoke uses port 19015 for the host.

## Recorded Linux checks

|Check|Result|
|---|---|
|TypeScript, 130 tests in 14 suites, plain production and Pages-base builds|PASS|
|Zero clients, actor motion, personal learning, ambient changes, pause, receipt and resume|PASS|
|Second process on the same directory and separate directory copied after shutdown|PASS, both refused|
|Primary damage then simultaneous primary and mirror damage on latest row|PASS, exact tick 20, identity and minds preserved|
|Exact export, stale export, damaged export, isolated JSON and journal forks|PASS, stale and damaged input refused|
|TLS coordinator with A and B, untrusted certificate, cleartext LAN and invalid control credential|PASS|
|Planned A to B, running B to A, manual file migration, stale writer, host crash|PASS on one machine|
|Quorum loss, coordinator crash/restart, interrupted handoff cancellation, live TCP isolation of A with B and W available|PASS on one machine|
|Viewer closed and reopened, then host restarted|PASS, tick 36 to 56 with Chromium closed, reconnected at 79|
|Physical PC pair, native Windows/macOS, hardware power loss, loss of the complete vault disk|NOT EXECUTED|

One 100 ms interval integration sample measured 143 ms coordinator handoff, 177 ms to observe the paused transfer with checks, 367 ms through a running return and first observed new commit, and 2.44 s from forced failure to observing tick 50 after tick 49. The B sample reported 6,867 bytes of snapshot data, 11.79 ms response time, 60,852 application bytes/s over a 421 ms startup window, 129 ms process CPU and 122,544,128 bytes RSS. This is a loopback sample. It cannot establish LAN service levels or synchronous remote durability.

The 10,000-tick in-memory benchmark on Node 24.22.3 took 15.29 s wall and 15.52 s process CPU. Maximum snapshot size was 10,269 bytes and sampled peak RSS was 156,344,320 bytes. Both Ferns ended at health 1 with 120 and 122 intake events. Disk saves, network and rendering are excluded. The independent stock test runs 1,801 advances, checks all four seasons, compares replay at a season boundary and reconciles each tick's total plant and water consumption with actor intakes. No claim of equilibrium follows.

## Physical acceptance checklist

Follow the [migration runbook](DEDICATED_HOST_MIGRATION.md) with disposable worlds. Record runtime versions, machine roles, TLS identities, clocks, ports, network conditions, ledger path and vault location without secrets. For every transition record session, term, tick, pending target, region epochs, CPU, RSS, snapshot size, response time and observed commit gap. Compare all actor and resource records at equal paused ticks. Confirm a denied stale action and successful viewer reconnection. Repeat both directions. Disconnect A without killing the process and wait for B and W to take over. Remove the majority and check that the head freezes after expiry. Simulate an interrupted pending transfer, cancel safely, then stop and restart the original coordinator. Any fork, unexplained rollback, lost memory or unauthorized control is a release blocker.
