# Two-device LAN test

Use the same revision on both devices. The simplest secure option is to open the deployed HTTPS Pages URL on both devices after publication. For a private preview, use a certificate trusted by both devices with a subject alternative name matching the server hostname or LAN IP. Keep the private key outside this repository and dist. Never transmit the key to the second device. The example uses 192.168.1.20 as the server's private address. Substitute your own.

Build with `npm run build`. Set server-only environment variables in the same terminal.

Linux or macOS

```sh
export ORIGINS_CERT=/path/to/lan.crt
export ORIGINS_KEY=/path/to/lan.key
npm run preview -- --host 192.168.1.20 --port 4173 --strictPort
```

Windows PowerShell

```powershell
$env:ORIGINS_CERT='C:\certs\lan.crt'
$env:ORIGINS_KEY='C:\certs\lan.key'
npm run preview -- --host 192.168.1.20 --port 4173 --strictPort
```

On a trusted private development network the same certificate settings support `npm run dev -- --host 192.168.1.20 --port 5173 --strictPort`. Prefer preview to avoid exposing development source. Only allow the chosen TCP port from the intended LAN. Do not forward ports from the internet.

Open https://192.168.1.20:4173/?peers on both devices. Check the trusted certificate, secure context and diagnostics. Follow [manual pairing](P2P_TEST_PLAN.md), keep both windows visible and record connection time, RTT, transfer sizes, candidate ID, failure reason and retry result. Disconnect and stop the server. Remove temporary firewall access.

Plain LAN HTTP lacks localhost's secure-context exception. If there are no ICE candidates, check managed browser policy and available network interfaces. If offers work but pairing times out, check guest Wi-Fi isolation, mDNS, local network permissions, VPN and firewall restrictions on peer UDP. Never bypass certificate warnings or weaken browser protections. The default `iceServers: []` in src/peer/network.ts uses direct candidates only. A deployment needing NAT traversal must provision authorized STUN and potentially TURN, pass RTCIceServer entries at connection creation and supply short-lived relay credentials. No credential service is included. Manual pairing cannot guarantee connectivity.
