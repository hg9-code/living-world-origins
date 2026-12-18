# Trusted HTTPS on the local network

Use Node 24 and run `npm ci` in the repository. For same-computer development use a fresh terminal without ORIGINS_CERT or ORIGINS_KEY and run `npm run dev`. Open the printed localhost URL with `?ecosystem`. On a phone, localhost points to the phone itself.

For another device use HTTPS. The examples below use mkcert and IPv4. Replace **192.168.1.20** with the server's current Wi-Fi or Ethernet address. Use a reserved DHCP lease or regenerate the certificate when the address changes. If you connect by hostname, include that exact name as an additional mkcert argument and ensure it resolves to the server on each client. The certificate must cover the address in the browser, including any aliases. Do not browse to 0.0.0.0.

## Windows PowerShell

Install [mkcert](https://github.com/FiloSottile/mkcert) from its official release or with Chocolatey (`choco install mkcert`). Run `ipconfig` to identify the active adapter. In the repository terminal run the following, changing the example IP first.

```powershell
$env:ORIGINS_HOST = '192.168.1.20'
$dir = Join-Path $env:LOCALAPPDATA 'OriginsTLS'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$env:ORIGINS_CERT = Join-Path $dir 'lan.pem'
$env:ORIGINS_KEY = Join-Path $dir 'lan-key.pem'
mkcert -install
mkcert -cert-file $env:ORIGINS_CERT -key-file $env:ORIGINS_KEY $env:ORIGINS_HOST localhost 127.0.0.1
npm run dev:lan
```

Restrict the key directory to your account. In a subsequent shell set the same three environment variables before starting the server. You can use the equivalent CMD syntax `set "ORIGINS_HOST=192.168.1.20"` and absolute paths for both files.

## Linux

Install mkcert and the NSS tools for your distribution. On Debian or Ubuntu with packages available use `sudo apt install mkcert libnss3-tools`. Run mkcert as your login user. Use `ip -br addr` to identify the active LAN adapter.

```sh
export ORIGINS_HOST=192.168.1.20
umask 077
mkdir -p "$HOME/.local/share/origins-tls"
export ORIGINS_CERT="$HOME/.local/share/origins-tls/lan.pem"
export ORIGINS_KEY="$HOME/.local/share/origins-tls/lan-key.pem"
mkcert -install
mkcert -cert-file "$ORIGINS_CERT" -key-file "$ORIGINS_KEY" "$ORIGINS_HOST" localhost 127.0.0.1
npm run dev:lan
```

On macOS install mkcert via Homebrew and use the same shell commands. Restart the browser after installing trust. If your browser uses its own certificate store, import only the public CA into that store.

## Android and iOS

The server installation trusts the CA only on that computer. For devices you administer, find **rootCA.pem** with `mkcert -CAROOT`. Transfer only this public certificate over a trusted channel. Confirm its SHA-256 fingerprint on the server with `openssl x509 -in rootCA.pem -noout -fingerprint -sha256` from the CA directory. If required convert the public certificate with `openssl x509 -in rootCA.pem -outform DER -out OriginsCA.cer`. Keep **rootCA-key.pem** and **lan-key.pem** private on the development machine, outside the project, public and dist directories. Never upload or commit them. A trusted local CA can authenticate other sites too. Use a dedicated test device and remove trust after testing.

- **Android Chrome** — In Settings search for “Install a certificate”, choose CA certificate under Security / Encryption & credentials and select the public CA. Confirm the system prompt and restart Chrome. Names vary by vendor. A managed profile may prohibit user CAs.
- **iPhone or iPad Safari** — Open the public certificate, then install its downloaded profile in Settings → General → VPN & Device Management. Enable full trust for this CA under Settings → General → About → Certificate Trust Settings. Relaunch Safari.

If local trust is prohibited, use an approved HTTPS deployment. Never continue through certificate warnings, disable validation or mark insecure origins as secure.

## Start and verify

- Open `https://192.168.1.20:5173/?ecosystem` with the actual address and printed port. The dev server exposes project sources. For a smaller surface, stop dev and run `npm run build` then `npm run preview:lan` in the configured terminal. Use `https://192.168.1.20:4173/?ecosystem` for preview. Allow only the chosen TCP port on a trusted private network. Do not forward the port to the internet.
- LAN commands use the server process environment, require both files and check the host against the certificate SAN, validity period and matching private key. Client trust is still required. Use the same hostname or IP as ORIGINS_HOST. Avoid overriding the bind address via CLI.
- HTTPS changes the browser origin. Local IndexedDB saves stay with their original scheme, hostname and port. Use trusted HTTPS or WSS for remote signaling and host endpoints as appropriate. The Vite certificate settings do not reconfigure the separate dedicated host.
- In the console check the following. Both flags must be true. The digest of abc starts with ba7816bf and ends in 15ad.

```js
console.log(window.isSecureContext, !!globalThis.crypto?.subtle)
const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('abc'))
console.log(Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join(''))
```

The worker pool reports exceptions from model loading. The Q1 checksum runs in src/rl/checkpoint.ts. An insecure LAN page now stops before worker creation and explains how to reconnect. For automation, use Python with Playwright, a trusted Chromium profile and `python scripts/check-lan.py`. Set PREVIEW_URL to the full site root and CHROMIUM to the browser executable if needed. Optional HTTP_LAN_URL tests rejection. The script checks SHA-256 in the page and both worker contexts and samples WebGL pixels. Software rendering does not measure phone performance.

## Peer connectivity

Open https://192.168.1.20:4173/?peers on both devices. Check the trusted certificate, secure context and diagnostics. Follow [manual pairing](P2P_TEST_PLAN.md), keep both windows visible and record connection time, RTT, transfer sizes, candidate ID, failure reason and retry result. Disconnect and stop the server. Remove temporary firewall access.

Plain LAN HTTP lacks localhost's secure-context exception. If there are no ICE candidates, check managed browser policy and available network interfaces. If offers work but pairing times out, check guest Wi-Fi isolation, mDNS, local network permissions, VPN and firewall restrictions on peer UDP. Never bypass certificate warnings or weaken browser protections. The default `iceServers: []` in src/peer/network.ts uses direct candidates only. A deployment needing NAT traversal must provision authorized STUN and potentially TURN, pass RTCIceServer entries at connection creation and supply short-lived relay credentials. No credential service is included. Manual pairing cannot guarantee connectivity.
