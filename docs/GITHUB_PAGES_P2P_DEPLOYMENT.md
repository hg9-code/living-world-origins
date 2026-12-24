# GitHub Pages P2P deployment (Phase 12A.3-H1-P2P)

## Pages build

- `.github/workflows/deploy.yml` publishes `dist/` from `main` only (or by manual dispatch).
- Before uploading, it runs:
  - `npm run typecheck`
  - `assets:validate`
  - `test`
  - `test:host-cli`
  - `test:p2p`
  - `build`
- **Permissions:**
  - workflow default: `contents: read`;
  - the build job: `contents: read`;
  - only the deploy job: `pages: write` and `id-token: write`.
- `vite.config` sets `base` to `/<repo>/` on Actions, and the app loads models through `import.meta.env.BASE_URL`.
- The P2P app is `https://<owner>.github.io/<repo>/?p2p`.
- `.github/workflows/ci.yml` runs on every PR:
  - the existing jobs, now with `test:host-cli`;
  - a `p2p` job: `test:p2p`, then the multi-browser `scripts/check-p2p.py` on the runner, with evidence uploaded as an artifact.

The public bundle contains no keys, credentials, tokens or admin capabilities:
- peer identities are generated in each browser;
- TURN credentials are typed in by the user, kept in page memory, and not persisted;
- invite secrets live only in the invite code and in the browser's IndexedDB.

## Signaling

GitHub Pages serves static files only, so browsers need some way to exchange WebRTC offers and answers. There are two options.

1. **Relay** (`scripts/relay.mjs`, route `/mesh`, `npm run signal`):
   - It is a mailbox. Rooms are `sha256(world|secret)`.
   - Offers and answers are AES-GCM sealed with a key derived from the invite secret, so the relay cannot read them.
   - Bounds: 16 peers per room, 128 queued messages (deleted once acknowledged), 60 KB bodies, a TTL of 120 s, and 256 rooms.
   - It binds 127.0.0.1. To serve a Pages origin, run it behind your own HTTPS reverse proxy with `UI_ORIGIN=https://<owner>.github.io`. CORS is exact-match, and the origin list is comma-separated.
   - The page accepts only `https://` relays, or `http://` on localhost.
   - The relay is not an authority. If it goes down, existing links keep working; only new pairings wait for it.
2. **Manual pairing** (*Ghép tay*): copy the offer and answer text between browsers over any channel. No server is needed.

## ICE (STUN/TURN)

- **Default:** no ICE servers. This works on the same host and often on the same LAN.
- **Across NATs:** a STUN server is required, and a TURN server is usually needed too (symmetric NAT, mobile carriers, corporate networks).
- Enter them as JSON under *Mạng*: `{"servers":[{"urls":"stun:stun.example.org:3478"},{"urls":"turns:turn.example.org:5349","username":"…","credential":"…"}],"relay":false}`.
- No public STUN or TURN server is bundled or assumed.

## Secure origins

- Web Crypto (ECDSA identities, SHA-256, AES-GCM) needs a secure context.
- GitHub Pages is HTTPS, and `localhost` works for development.
- A plain-HTTP LAN origin is refused by the existing `requireWebCrypto` gate.

## Local run (what the tests use)

```bash
npm run build && npx vite preview --port 4173 --strictPort --host localhost
UI_ORIGIN=http://localhost:4173 npm run signal          # relay on 127.0.0.1:8787
# open http://localhost:4173/?p2p in two or more browser profiles
python3 scripts/check-p2p.py                            # needs `pip install playwright`
```

## Not verified

- The Pages deployment of this branch: Pages publishes only after a merge to `main`.
- Any internet path, any TURN server, LAN devices, Android or iPhone.

See the [Phase 12A.3-H1 verification](PHASE_12A3_H1_REPORT.md) for its browser, deployment and migration evidence.
