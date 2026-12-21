# P2P failure test report (Phase 12A.3-H1-P2P)

## Test setup

- **Hardware:** one PC, Intel i7-8650U (4 cores / 8 threads), 15 GB RAM, Linux.
- **Browsers:** Chromium 1260 (Playwright build), headless.
  - Rendering uses **SwiftShader**, a software WebGL. FPS figures are therefore not GPU figures.
  - Each peer is a **separate Chromium process with its own profile**, so each has its own IndexedDB, identity and Web Locks.
  - Peers are driven over CDP.
- **Servers:**
  - production build: `npm run build`, served by `vite preview` on localhost:4173;
  - relay: `npm run signal` on 127.0.0.1:8787.
- **ICE:** host candidates over loopback, with no STUN or TURN.
- **Peers:**
  - A, B and C are voters, with rendering off;
  - O is an observer that renders the 3D planet;
  - T is a training worker;
  - S is a peer without durable storage.
- **World:** `natural9`, R128, seed 73. It has 11 NPCs and 29 animals.
- **Command:** `OUT=docs/performance/p2p python3 scripts/check-p2p.py`
  - results: `docs/performance/p2p/p2p-results.json`
  - screenshots: `p01-observer-planet.png`, `p02-observer-after-failover.png`, `p03-observer-npc-follow.png`
- **Repeatability:** 5 consecutive full runs after the last fixes:
  - 4 runs at 18/18 PASS;
  - then **19/19 PASS**, with the duplicate-tab scenario L added after a final security fix.

  The tables show the final run; ranges cover all 5 runs.

**Failure simulation:**
- **Crash:** SIGKILL of the whole browser process group.
- **Network loss:** `node.simulateNetworkLoss(true)`. This closes every WebRTC link and stops signaling. DevTools offline emulation does not stop WebRTC, so it is not used. This is a simulation of network loss, not a real cable or Wi-Fi cut.
- **Reload:** `page.reload()`, then *resume* from IndexedDB.
- **Corruption:** an IndexedDB record is overwritten while the browser is stopped.

## Results

| # | Scenario | Result | Measured |
| --- | --- | --- | --- |
| 1 | World creation | PASS | 4.4–4.6 s, including terrain, habitat and NPC generation |
| 2 | Two (three) browsers join as replicas, plus an observer | PASS | join 2.7–4.0 s each; 30 KB state install |
| 3 | State replication | PASS | same committed hash on A, B and C; 0 replay mismatches |
| 4 | NPC and wildlife consistency | PASS | the observer frame is byte-identical to the primary's `view` of the same head (11 NPCs, 29 animals) |
| 6 | Manual transfer A→B→A | PASS | 1.06–1.86 s per handover in 4 runs; 4.73 s once (A→B needed a second election term) |
| A | Host closes or crashes (SIGKILL) | PASS | first commit by the new primary in **2.48–2.9 s**; NPC ids and animal count unchanged; observer follows |
| B | Host loses network | PASS | new primary in 3.25–3.53 s; the isolated primary fenced itself (stepped down) in the same window; no commit on the isolated side; it rejoined as standby |
| C | Replica disconnects | PASS | the world kept committing (21–25 ticks); the replica caught up by install on return |
| D | Primary reconnects (restart, same profile) | PASS | rejoins as STANDBY_REPLICA; exactly one primary |
| E | Browser reload (standby and observer) | PASS | standby resumes from IndexedDB; observer frames resume |
| F | Corrupted checkpoint | PASS | detected (`Corrupt checkpoint …`), voter quarantined, repaired from the primary |
| G | Two peers attempt leadership | PASS | both election timers forced to expire at once; one winner; no term with two primaries |
| H | Network partition | PASS (partly) | **in browsers:** 1 \| 2 split (scenario B); **in the simulator:** 5-voter 2 \| 3 partition and heal (`tests/p2p-consensus.test.ts`); no larger split was run in real browsers |
| I | Storage unavailable | PASS | an IndexedDB-less peer stays OBSERVER; it is never added to the roster even with auto-admit on |
| J | All peers disconnect | PASS | all 4 browsers killed, then restarted; the world resumed from the last committed head within 6.5–8.5 s |
| K | Two-voter world loses its primary | PASS | survivor health `paused: no majority (1/2 voters reachable)`; no election, no commits; resumes when the peer returns |
| L | Duplicate tab of the primary's browser | PASS | the second tab gets memory storage and a temporary identity; it cannot write this browser's checkpoints |
| 11 | Training worker | PASS | isolated job returned a candidate; roster and world unchanged; the trainer has no consensus instance |
| — | **Audit across the whole run** | PASS | 336–426 committed seqs per run, from every peer: **no fork**, **no term with two primaries** |

## Benchmark (30 s steady state, final run)

| Peer | Role | Ticks/s | Worker step p50/p95 (ms) | Commit latency p50/p95 (ms) | In KB/s | Out KB/s | Main-thread CPU share | JS heap (MB) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | PRIMARY_HOST | 2.73 | 52 / 107 | 116 / 214 | 6.0 | 44.1 | 6.8 % | 9.3 |
| B | STANDBY_REPLICA | 2.73 | 49 / 118 | 71 / 137 | 5.8 | 3.9 | 5.2 % | 7.8 |
| C | STANDBY_REPLICA | 2.73 | 53 / 126 | 73 / 143 | 5.8 | 3.9 | 5.3 % | 5.3 |
| O | OBSERVER (render) | — | — | — | 36.0 | 1.8 | 10.2 % | 20.6 |

**Notes:**
- Ticks/s ranged from 2.63 to 2.76 across the 5 runs, against a target of 4. The tick cadence is 250 ms, plus the replay and commit round trip.
- CPU share is CDP `TaskDuration` for the page's main thread only. Worker CPU is not included.
- Observer render (SwiftShader, 6 Chromium processes sharing 8 threads):
  - about 3–6 FPS; RAF p50/p95 333/917 ms in the final run;
  - 115 draw calls, 77 880 triangles.
  - These are **not** GPU or real-device numbers.
- Worker pulse max gap was 0.8–1.3 s under load; no stall was detected.
- Checkpoint transfer: a 30 KB snapshot took under 1 ms of send time.

## Not tested (explicit)

- LAN devices, the public internet, NAT traversal, STUN or TURN servers.
- Android and iPhone.
- Real GPUs.
- The published GitHub Pages build of this branch: Pages deploys only from `main`.
- A real network cable or Wi-Fi loss. Network loss was simulated by closing links.
- Browser background throttling over long periods, and mobile tab suspension. The detectors exist; long-duration behaviour was not measured.
- Soak tests longer than one full run (about 6 min).
- More than 3 voters in browsers; up to 5 voters were tested in the simulator.
