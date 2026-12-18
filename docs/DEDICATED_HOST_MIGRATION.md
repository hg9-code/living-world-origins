# Dedicated host migration · protocol 2

Use the same revision and Node 24 on all machines. Run `npm ci` on each. Plan a coordinated world from creation. A detached solo file cannot be promoted to the original authority on another PC. See [local recovery](HOST_AUTHORITY.md).

## Secure setup

Use separate terminals for the coordinator, active A, standby B and witness W. For a two-PC lab, run the coordinator and W on B so A may go offline. A failure of B would also remove arbitration. Independent failure domains require another protected machine. Generate three high-entropy keys privately, for example with `node -e "console.log(Array.from({length:3},()=>require('node:crypto').randomBytes(32).toString('hex')).join(','))"`. Store them in A,B,W order on the coordinator as HOST_KEYS. Give each member only its corresponding HOST_KEY. Preserve order and values over restarts.

Provision a trusted TLS certificate with SANs for the coordinator DNS name (example world.example.test) and IP 127.0.0.1 for the local control client. Use a DNS name resolving to the coordinator on both PCs. Set HOST_CERT and HOST_TLS_KEY to the PEM certificate chain and matching private key paths only in the coordinator process. For private CAs, set NODE_EXTRA_CA_CERTS to the CA PEM before Node starts in every connecting shell, including local command shells. Install that CA in the browser independently. Never disable verification. Restrict inbound TCP 8790 to the intended peers. Keep credentials and databases out of public and served directories.

Environment examples for a single variable, with placeholder value:

- CMD `set "HOST_KEY=replace-with-seat-secret"`
- PowerShell `$env:HOST_KEY='replace-with-seat-secret'`
- Linux shell `export HOST_KEY='replace-with-seat-secret'`

Set remaining variables the same way. On one machine only, omit HOST_CERT, HOST_TLS_KEY and --bind, and substitute http://127.0.0.1:8790 throughout. Plain HTTP is permitted only on numeric IPv4 loopback. URLs must be origins without a trailing slash. All LAN listeners require TLS.

## Startup

Run the lines in order on the designated machines. Start A and W first after the coordinator and verify A leads before starting B. A standby can win an election if the original leader is absent.

```sh
npm run sim:host -- coordinator --bind 0.0.0.0 --port 8790 --dir runs/ledger
npm run sim:host -- start --id A --port 8791 --dir runs/A --coordinator https://world.example.test:8790
npm run sim:host -- witness --port 8793 --coordinator https://world.example.test:8790
npm run sim:host -- status --port 8790
npm run sim:host -- standby --id B --port 8792 --dir runs/B --coordinator https://world.example.test:8790
```

Control each port from its machine under the same OS account and vault. Check leader, term, quorum, pending, tick and error. The process launch role is permanent, current ownership can change. To observe, run `npm run dev` and open the printed local site with `?host=https://world.example.test:8790`. Set HOST_UI_ORIGIN on the coordinator for a specific non-local viewer origin. The public state endpoint excludes private memories but exposes actor poses. CORS is not authentication. Restrict network access. The viewer polls the fixed coordinator and retries automatically. Browser-only play remains at `?planet`.

## Live planned migration

With B connected, run `npm run sim:host -- migrate B --port 8791` on A. Check `npm run sim:host -- status --port 8790` until B leads, pending clears and ticks advance. To return run `npm run sim:host -- migrate A --port 8792` on B. The CLI returning a pending record confirms a request, not completion.

## Manual migration

1. While A leads, stop the B member if running with `npm run sim:host -- stop --port 8792`. Leave W and the coordinator up.
2. On A run `npm run sim:host -- pause --port 8791`, then `npm run sim:host -- manual B --port 8791`. Manual exports runs/A/transfer.json and requests fencing. Check the coordinator for null leader, pending target B, manual true and the expected hash. Record session, term and tick. A file alone does not confirm fencing.
3. Stop A using `npm run sim:host -- stop --port 8791`. Wait for exit. The CLI does not send files over the LAN. Transfer only transfer.json over authenticated SSH or protected removable storage to incoming/transfer.json on B. Compare file hashes on each PC with `node -e "console.log(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(process.argv[1])).digest('hex'))" incoming/transfer.json` substituting the source path on A. A file digest differs from the internal snapshot digest.
4. Start B using its standby line with `--import incoming/transfer.json` appended. A valid file must match the pending checkpoint. Require B as leader, a higher term, no pending operation, same session and tick, and a paused simulation. Save on B with `npm run sim:host -- save --port 8792`. Compare parsed regions, ignoring only changed owner and incremented epoch. Actor memories, vitals and resources must match. Stop on mismatch.
5. Resume with `npm run sim:host -- resume --port 8792`. Observe a new committed tick. Start A using its original member command and confirm it follows B. Use ordinary member commands without --import for later restarts. See [failover](HOST_FAILOVER.md) for cancellation.
