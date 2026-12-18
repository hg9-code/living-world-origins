# Phase 12A.1R.2 baseline (before implementation)

Branch `feature/phase-12a1r2-terrain` from `main` at `c4664cc` (PR #21 and #22 merged). Working tree was clean.

- Node: v24.24.0 through nvm (`~/.nvm/versions/node/v24.24.0`), npm 11.21.3. The default shell `node` is v26.15.1; CI uses Node 24, so every command here ran on Node 24. No system-wide change was made.
- Hardware: Intel Core i7-8650U (4 cores, 8 threads), 15 GiB RAM, Intel UHD Graphics 620, Linux 6.12. All browser runs used Playwright 1.66.1 Chromium headless shell with SwiftShader (software WebGL). They don't measure GPU performance.

| Command | Exit | Duration | Result |
|---|---:|---:|---|
| `npm run typecheck` | 0 | 2.9 s | PASS |
| `npm test` | 0 | 5.9 s | PASS: 17 files, 157 tests |
| `npm run build` | 0 | 4.5 s | PASS, no warnings |
| `npm run test:host-cli` | 0 | 5.7 s | PASS: default and ecology tick 3 |
| `npm run assets:validate` | 0 | 0.5 s | PASS: 16 assets, 48 files, 5,544,632 bytes, max 7,162 triangles |

The logs are in [baseline/](baseline/).

## Asset library check (PR #21 / #22)

Both PRs are merged into `main` (`078b6a1`, `f5411b2`). The checkout holds 48 tracked GLBs in `public/assets/origins/`, plus `catalog.json` (16 assets × high/medium/low) and a CC0 `LICENSE.txt`. Catalog entries carry dimensions, triangle counts, materials, collision proxies (tree capsules r = 0.24 m, rock bounds, log capsule) and interaction anchors. Reading `humanoid-01.high.glb` directly showed one skin with 18 joints and 22 clips.

## Before screenshots

`python scripts/check-planet-exploration.py` ran against `npm run preview` (port 4173) with `SCREENSHOT_DIR=docs/phase-12a1r2/before`, at quality `LOW_MOBILE`, world seed 73, 1200×800. It passed and wrote planet, region, ground, free, forest, river, coast and pass (see [before/](before/)). Camera positions printed by the script:

| View | Patches | Draws | FPS (SwiftShader) | Camera XYZ (planet units) |
|---|---:|---:|---:|---|
| planet | 6 | 50 | 30 | 2.824 0.823 1.261 |
| region | 6 | 50 | 37 | 1.560 0.000 -0.240 |
| ground | 9 | 7 | 54 | 1.050 0.052 -0.000 |
| free | 9 | 10 | 38 | 1.011 0.038 -0.023 |

The screenshots show what was wrong in code:

- `src/biosphere/mesh.ts` drew each 33×33 ecology cell as a flat quad, so the surface showed square cells.
- It added vertical walls between cells of different `surface(kind).elevation`, which made the stepped cliffs and rectangular coasts and rivers.
- Rivers were single-cell strips (`x === 3`).
- `src/biosphere/detail.ts` placed cylinder, cone and icosahedron primitives.
- The NPC was assembled from spheres (`src/planet/art.ts`).
