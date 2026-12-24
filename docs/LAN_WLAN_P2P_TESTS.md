# LAN/WLAN browser P2P

Keep the [GitHub Pages P2P application](https://hg9-code.github.io/living-world-origins/?p2p) open on each peer. The rendezvous accepts HTTPS on a LAN interface and defaults to plain HTTP on loopback for local development. It only relays signaling, and authority remains in the browser voters. The LAN listener rejects the optional voting configuration.

Use a TLS certificate with a SAN matching the actual LAN address or hostname. Install the issuing CA in each browser or device trust store using the device's supported procedure. Keep the private key and local CA outside the checkout. Set the following variables on the LAN signaling machine and start the relay.

```sh
export SIGNAL_HOST='192.168.1.20' # replace with the signaling machine's actual LAN address
export SIGNAL_CERT='/path/outside/repository/lan-cert.pem'
export SIGNAL_KEY='/path/outside/repository/lan-key.pem'
export UI_ORIGIN='https://hg9-code.github.io'
export PORT=8787
npm run signal
```

Set the same values via `$env:NAME = 'value'` in PowerShell or `set "NAME=value"` in CMD. Permit the relay port from the local subnet only. In the page's network panel, enter the relay URL with the actual host and port. Accept the browser's local-network permission if prompted. Leave the ICE server field empty for the local-only test. Ethernet and Wi-Fi clients need a route to each other and to signaling. On a guest network, client isolation can prevent peer connections even when signaling works.

Manual offer and answer exchange is available when a browser cannot reach a signaling endpoint. Use the same world invitation and keep WebRTC candidate exchange on the local network. Public Pages supplies the application; its origin does not give it authority over a world.

## Physical matrix

| Topology | Status |
| --- | --- |
| Two physical Ethernet peers | NOT TESTED |
| Two physical Wi-Fi peers | NOT TESTED |
| Mixed Ethernet and Wi-Fi | NOT TESTED |

For each topology, create a world, join as replica and compare the committed tick and checkpoint hash. Confirm both peer views show the same NPC identities. Transfer authority manually, reload the old host, and confirm the new epoch persists. Recruit a third voter before testing automatic failover; with only two voters, loss of either prevents further commits. Capture the route, checkpoint bytes and timing from diagnostics, then close or power down the old primary, observe recovery, and reconnect it. Use separate device profiles and record interface type. The browser CI suite runs on one computer and provides separate controlled evidence.

[Browser host migration](BROWSER_HOST_MIGRATION.md) · [Checkpoint replication](P2P_CHECKPOINT_REPLICATION.md)

## Controlled signaling check

A TLS smoke test bound the relay to the cloud machine's non-loopback interface. The client verified the test certificate's IP SAN, received HTTP 200 and the configured GitHub Pages CORS grant for a room announcement, and received HTTP 409 with no CORS grant for a foreign origin. The test certificate and key were kept outside the checkout. This confirms the signaling endpoint on one machine; it does not exercise browser local-network permission or a physical network pair.
