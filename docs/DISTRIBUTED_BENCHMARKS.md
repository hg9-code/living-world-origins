# Phase 06 measured results

Linux cloud PC, AMD EPYC 9V74, two CPU equivalents by cgroup quota, Node 24.22.3, Playwright 1.62.0, Chromium Headless Shell 151.0.7922.34. Two independent contexts connected directly on one machine. Commands and workloads are in [the test plan](P2P_TEST_PLAN.md). Run `time python scripts/check-peers.py` in Bash with PREVIEW_URL pointing to the production preview. The [recorded run](measurements/phase06.txt) used the Pages prefix. Invitation data and ephemeral peer identifiers are excluded.

| Scenario | Recorded result |
| --- | --- |
| A · local training | 733 updates in 36 ms, 20532 updates/s, worker busy estimate 77% |
| B · pairing | 762 ms through UI and capability checks, channel opened in 400 ms on A, sampled RTT 1 ms |
| C · Remote 32 | 733 updates in 36 ms on B, 20475/s, 90% worker use. Candidate returned after 253 ms. UI through independent verification took 831 ms |
| D · reload during Remote 256 | Reload and interruption observed in 586 ms. Re-pairing took 525 ms. Retry returned a verified 6113-update result. A further cancellation stopped B |
| E · local training alongside habitat drawing | 733 updates in 27 ms, 27249/s, 90% worker use. The rolling 120-frame sample near the end measured 60.0 fps and 0.06 ms frame interval SD |

A recorded 53022 bytes sent and 50582 received, 52 total messages by the sample at about five seconds after pairing (roughly ten messages/s, including handshake). Sizes cover application JSON and exclude transport headers. The 43011-byte candidate took 5 ms from header processing to final hash check. The 42937-byte Q1 replica took 1 ms. Four sensory transitions occupied 2999 bytes. Page JavaScript heap samples from Chromium were 5.20 MB and 4.61 MB, excluding worker and GPU memory. Shell timing for the whole harness was 14.588 s elapsed, 1.586 s user and 1.223 s system for processes accounted to the command. This is not a complete device CPU profile.

Intervals are short and sensitive to warmup, timer granularity and one-second scheduler windows. Two additional Pages preview runs measured 858 and 943 ms from remote request through verification, with local training taking 1079 and 1064 ms and concurrent habitat cadence of 58.1 and 56.3 fps. Optimization timings omit worker startup and evaluation. Busy estimates describe handler time. Canvas figures describe the small 2D observer, not full Three.js gameplay. No general training speedup follows.

## Model checks

Each peer evaluated 100 validation seeds per task. The coordinator reproduced each model byte for byte. Success percentages are ordered water, food, obstacles and combined survival.

| Model | Water | Food | Obstacles | Combined | Violations |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shipped Q1 | 100 | 100 | 70 | 40 | 0 |
| Q1 + 32 episodes (9f5bc1528a) | 100 | 100 | 53 | 34 | 0 |
| Q1 + 256 episodes (8a48239176) | 100 | 100 | 60 | 28 | 0 |

Both candidates failed review. No approved model changed. Repeated deterministic jobs are regression checks, not independent evidence of learning.

Managed Chromium 156 gathered no ICE candidates under its UDP policy. The Firefox 153 loopback attempt failed during signaling. Separate Playwright Chromium 151 contexts passed development, production and Pages-path tests. HTTPS preview returned HTTP 200 on localhost using a test certificate with explicit trust. Physical LAN traversal, other operating systems, mobile browsers, STUN/TURN and sustained battery cost remain unverified.
