# Optional infrastructure

Manual data-only SDP pairing and offline play remain available. Run `npm run signal` with Node 20.19+ for optional local discovery. Signaling alone does not load SQLite. Leave VOTER_KEYS unset on Node 20. For voting use Node 24 or Node 22.13+ with node:sqlite enabled. It binds 127.0.0.1 on PORT (default 8787) and accepts the configured UI_ORIGIN (default http://localhost:4173). The local preview and service are separate processes. GitHub Pages serves only the static client.

1. Open a host and worker, or host and viewer. On each expand Optional network settings and confirm the trusted endpoint. For a different HTTPS service set `&service=https://your-trusted-host.example` on both pages. Do not follow untrusted links that select a service.
2. On the host choose the slot then Pair by code. Share the generated code privately. The worker must grant consent. Paste the code in the receiving page and press Pair by code. The host polls for the answer. Wait for ready and zero lag.
3. The HTTP /signal route exchanges completed SDP with bundled ICE candidates. The 192-bit room secret is the invitation. Each room supports one answer, expires after ten minutes and is deleted when collected. Expired entries are swept on requests. The in-memory cap is 64 rooms. Invalid rooms, versions, content and session mismatches fail. Use fresh invitations after failure. Manual copy and paste still works with the service stopped.

## ICE configuration

Before pairing, enter JSON in ICE JSON on both clients. Example using placeholders only

```json
{"servers":[{"urls":"stun:stun.example.org:3478"},{"urls":"turns:relay.example.org:5349?transport=tcp","username":"TEMPORARY_USER","credential":"TEMPORARY_PASSWORD"}],"relay":false}
```

With relay false, ICE chooses among available routes including TURN. Set relay true to require a relay for a dedicated test. Inspect direct or relay in the link panel. Check browser WebRTC diagnostics when stats are unavailable. The UI accepts up to six single-host entries. Credentials remain in page memory. Never put secrets in links, source code, exported logs or screenshots. Obtain short-lived credentials out of band from the operator. Supply a trusted TLS proxy, authentication, rate limiting, monitoring and private storage before use outside a lab. The local service does not issue credentials or run TURN.

TURN forwards traffic in both directions. Budget provider egress per transferred GB plus relay operation, retransmissions and protocol overhead. The link byte counter excludes these costs. No public TURN or Internet routing test has been performed. The optional /vote endpoint has [additional trust requirements](COORDINATOR_ELECTION.md).

## If ICE fails

Stop both attempts and generate a new offer. Never reuse a previous answer. Try two browser windows on the same PC first. On the planet page, Pair by code sends the answer automatically. Start the frontend at http://localhost:4173 and the signaling service in another terminal. When using port 5173 instead, set UI_ORIGIN=http://localhost:5173 on the signaling process. On different PCs, loopback addresses point to different servers. Use the same trusted HTTPS service on both or use manual pairing.

The invitation countdown cannot extend the browser's ICE checks. After failure the diagnostic counts host, server-reflexive (mapped) and TURN relay addresses for each side. Counts do not reveal addresses. Zero relays means no relayed path was offered. With TURN configured but no local relay candidate, check credential expiry, DNS and reachability. If both endpoints have only host candidates, check LAN permissions, guest isolation and VPN routing. STUN alone does not relay traffic. A working signaling exchange does not guarantee a WebRTC connection. Share only the counts, error code and device/network setup, never raw invitations or credentials.
