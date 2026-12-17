# Phase 01 verification

![Explorer at the stream in the production build](glade.jpg)

Local Linux environment with Node 24.22.3 and npm 11.19.1.
The initial install failed because the default cache was unwritable.
After `export npm_config_cache=/tmp/origins-npm` the following checks succeeded.

| Command | Result |
| --- | --- |
| `npm install` | Generated package-lock.json |
| `npm ci` | Clean install, 53 packages |
| `npm audit` | Zero known vulnerabilities |
| `npm run typecheck` | No diagnostics |
| `npm run test` | 9 tests passed across 2 files |
| `GITHUB_REPOSITORY=hg9-code/living-world-origins npm run build` | Production output in dist, largest chunk 345.00 kB (88.38 kB gzip) |
| `GITHUB_REPOSITORY=hg9-code/living-world-origins npm run preview` | Served /living-world-origins/ |

One-off Playwright checks in Chromium 156 with SwiftShader passed at
1200×760 and 390×844 with touch emulation. Checked movement and release,
camera drag, reset, quality and help controls, asset responses and page errors.
The WebGL-disabled run displayed the fallback. No physical phone, Safari,
hardware frame-rate benchmark or NPC simulation was tested.

The Pages API refused activation with HTTP 403. An administrator must select
GitHub Actions under Settings → Pages before publishing. The original main
Actions run reported a billing or spending-limit block. Verify hosted checks
before merge and the deployed URL after merge.
