# Local and LAN exercise

Use Node 22.12+ or 24, npm, WebGL 2, IndexedDB and a current browser. From the repository root in PowerShell, Linux or macOS run

```sh
npm ci
npm run typecheck
npm run test
npm run test:planet
npm run benchmark:planet
npm run dev
```

Open the printed localhost URL with `?planet`. Stop dev with Ctrl+C. For production run `npm run build` then `npm run preview -- --port 4173 --strictPort`. Visit http://localhost:4173/?SPHERICAL_PLANET_DEMO. No second computer or backend is needed. Drag to rotate, use + and − to zoom and toggle Follow. Try Spawn NPC while paused, choose Scout1, then Run. Check [the circuit](PLANET_CIRCUMNAVIGATION_TEST.md). For Pages prefixes see [deployment](LOCAL_PC_DEPLOYMENT.md).

## One computer with separate browser profiles

1. Start A at `?planet`, B at `?planet=worker`, and optionally C at `?planet=viewer`. Keep the tabs visible. Use default settings or copy A's worker and replica link addresses including seed and radius. Verify the model, worker assets and canvas in DevTools.
2. On A choose Worker B and Create offer. Copy the full text privately into B. Review and enable B's session consent. Choose Answer and promptly paste the complete answer on A, then Finish pairing. Manual pairing permits ten minutes, but ICE checks may expire sooner. On failure Disconnect both sides and use a new offer. Never publish invitations.
3. Wait for ready, lag 0. Assign F on paused A. Check that the F epoch increases and B shows LEASED. Repeat pairing in Replica C slot without worker consent. Check REPLICA. Click Run on A. At tick 16 Nova crosses E → F. Pause near tick 20. Compare the selected Nova, tick and F owner on all three clients. C can Request snapshot but cannot step.
4. Save Snapshot on A. Inspect IndexedDB and export the report. Close B or use Simulate failure on localhost. A must stop at UNAVAILABLE. Recover F must preserve the committed tick and increase the epoch. Step once. Reopen B and repeat pairing and assignment. After cooldown try Return F. Disconnect C and verify A can still step.
5. Closing A freezes connected clients. Open a fresh A in the original profile and Restore before pairing or stepping. Verify saved tick and new session. Check Console and Network for module, storage or ICE errors.

For automated checks install Python Playwright in a virtual environment with `python -m pip install playwright` then `python -m playwright install chromium`. With preview running, use `python scripts/check-planet.py`. The script creates three independent contexts and tests pairing, migration, recovery, reconnection, coordinator loss, restore and spawn. It does not automate every manual control.

## Two physical PCs

Use [trusted LAN HTTPS](LOCAL_NETWORK_TESTING.md) with the same build and trusted certificate on both devices. Replace the peer-lab query with `?planet` on PC 1 and `?planet=worker` on PC 2. Run C on PC 1. Follow steps 2–5, disconnecting PC 2's network instead of closing B. Wait for detection. Confirm the former B cannot commit after PC 1 recovers. Reconnect with a new link. Repeat with the same radius, seed and tick count, recording browser, OS, CPU, network, lag, bytes, snapshot time and recovery. No public rendezvous, relay or automatic reconnection is supplied. Physical LAN performance is unverified.
