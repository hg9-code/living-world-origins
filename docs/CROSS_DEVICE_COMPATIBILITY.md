# Device test matrix

The client targets modern Windows, Linux and macOS browsers, Android Chrome and iPhone Safari. Use a secure context, WebGL 2, IndexedDB, module Workers and Web Crypto. WebRTC is required only for peer operation. Missing WebRTC leaves the local world available. Unsupported graphics or storage can block startup. Touch drag, selection, Follow and zoom buttons do not require a keyboard for local play.

| Pair | Procedure | Status |
| --- | --- | --- |
| Two physical PCs | Same trusted LAN, PC 1 host, PC 2 worker, then reverse | NOT EXECUTED |
| PC and Android Chrome | Begin as low mobile viewer, then consent to a short worker run | NOT EXECUTED |
| PC and iPhone Safari | Repeat, lock screen and foreground the tab again | NOT EXECUTED |
| Two separate networks | Use HTTPS discovery, try normal ICE then force TURN | NOT EXECUTED |

The cloud workspace supplied one Linux machine. Chromium touch emulation is the only phone-sized test. No physical devices, public discovery endpoint or authorized TURN credentials were available.

For each pair follow [deployment](PHASE_08_LOCAL_DEPLOYMENT.md). Use the same revision and world parameters. Check startup and camera drag, zoom, action animation and region changes. Record OS, browser, profile, draw calls, RAF timing, memory, temperature and battery changes, bandwidth, ICE route, owner and epoch. Exercise E and F, viewer lag, worker disconnect, recovery, fresh pairing, and a suspended tab. Compare tick and owner before and after each disruption. For voter testing add a third distinct seat. Disconnect the leader and then isolate the replacement. Verify single-writer commits and minority refusal. Record failures, including timer throttling, storage eviction or floating point mismatches. Do not expose keys in diagnostics.
