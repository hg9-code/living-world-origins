# Phase 08 on one PC

Use Node 24 with npm, Git and a current WebGL 2 browser. Run from the repository root in PowerShell, Linux or macOS. Signaling alone works on Node 20.19.2. Only voting uses node:sqlite and needs Node 22.13+ or Node 24. When using dev on port 5173 set UI_ORIGIN=http://localhost:5173 in the service environment. Preview on port 4173 matches the default.

```sh
npm ci
npm run typecheck
npm test
npm run benchmark:workers
npm run benchmark:planet
npm run benchmark:scaling
npm run dev
```

Open the printed localhost address with `?planet`. Stop dev with Ctrl+C. For production run

```sh
npm run build
npm run preview -- --port 4173 --strictPort
```

Open http://localhost:4173/?planet&face=E and http://localhost:4173/?planet=worker in separate profiles. Try Survey before delegation. Follow [manual exchange](PHASE_07_LOCAL_TESTING.md) or start `npm run signal` in another terminal for [code pairing](SIGNALING_AND_TURN.md). Press Assign E and Run. Pause after Nova crosses at tick 16. Return E or disconnect and recover. Select a different face or verification mode in New session settings. Starting a new session reloads the page. See [scheduling switches](GENERAL_REGION_TRANSFER.md).

## Optional voter session

Use a fresh private directory outside the web root and repository. Use three independently generated long random keys. This starts one trusted voting service for one planet. Keep a secure copy of the exact key order for restart. No real credentials are supplied here.

Linux or macOS

```sh
umask 077
export LEDGER="$PWD/../private-planet.sqlite"
export VOTER_KEYS="$(node -e "console.log(Array.from({length:3},()=>crypto.randomUUID()).join(','))")"
npm run signal
```

Windows PowerShell

```powershell
$env:LEDGER = Join-Path (Split-Path (Get-Location)) 'private-planet.sqlite'
$env:VOTER_KEYS = ((1..3 | ForEach-Object { [guid]::NewGuid().ToString() }) -join ',')
npm run signal
```

Stop the signaling-only process first. Use a protected operator console to distribute one key per voter privately. Keys are comma-separated in VOTER_KEYS. Check that startup reports voting enabled. Omission of LEDGER uses temporary storage and risks data loss. Never mix memberships in a ledger. Voters and the service must all be trusted with private simulation state.

Open http://localhost:4173/?planet&vote in three visible windows with matching radius and seed. Enter one distinct key per prompt. Only the elected window can advance. Step, close it, observe a higher term and the same tick, then Step on the new leader. Close one remaining voter and verify Step is blocked. Rejoin using a former seat. See [recovery](COORDINATOR_RECOVERY.md). A normal worker or viewer needs no voter key.

## Verification

With preview on 4173 and Python Playwright installed as in [Phase 07](PHASE_07_LOCAL_TESTING.md), run `python scripts/check-scaling.py`, `python scripts/check-profiles.py`, `python scripts/check-planet.py`, `python scripts/check-browser.py` and `python scripts/check-peers.py` individually. The scaling script launches a separate temporary service on 8788. Set PREVIEW_URL to the complete root including trailing slash for [Pages subpaths](LOCAL_PC_DEPLOYMENT.md).

For HTTPS configure ORIGINS_CERT and ORIGINS_KEY as in [LAN setup](LOCAL_NETWORK_TESTING.md) before preview. Use an address covered by the certificate. For remote voting and signaling use a trusted HTTPS proxy, configure UI_ORIGIN to the exact client origin and set service on every client. Never disable browser protections.
