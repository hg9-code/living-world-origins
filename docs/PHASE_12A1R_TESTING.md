# Phase 12A.1R planetary exploration

> Superseded in part by [12A.1R.2](PHASE_12A1R2_TERRAIN.md): the cell-polygon terrain, primitive props and sphere NPCs described below were replaced by continuous relief, streamed quadtree patches, catalog GLBs and the skinned humanoid. Camera controls are unchanged.

Use Node 24, run `npm ci` and `npm run dev`, then open the printed URL with `?PHASE_12A1R_REALISTIC_PLANET_DEMO`. Rotate the orbital view by dragging and descend with the scroll wheel. Use the same camera menu to enter the regional view, ground view, follow mode or first-person NPC view. The free-flight camera translates with WASD, ascends and descends with E and Q, and looks with pointer drag. Ground movement follows the tangent plane and rejects steep steps, blocked terrain and deep water. Click the canvas before using keyboard controls. The landmark selector moves the ground view to the forest, riverbank, coast or pass in the same scene.

All views use the same cube-sphere. Six root meshes give full orbital coverage. Nearby roots subdivide into four patches each, with up to two subdivision levels on desktop and one in LOW_MOBILE. Each leaf owns a disjoint cell range. High-detail leaves triangulate around the cell centre while retaining the same perimeter coordinates. Rock and cliff walls close elevation discontinuities. When the camera leaves, obsolete geometries and instance buffers are disposed. Shared materials and prop geometry are reused. The lowest-level cell size still comes from the fixed ecology grid. Patch creation is synchronous.

Near leaf meshes include instanced trunks, crowns, shrubs and stone forms. These objects project deterministic cell locations. The original solid rock cell remains authoritative. Tree and shrub geometry is decorative. The river and coast use authoritative surface classes and the ford still follows the flood clock.

The renderer reads committed projections. NPC movement, collision, cognition, checkpoints and distributed authority follow the existing headless engine. World coordinates here use a 32 m sphere normalized for rendering, with local radial and tangent frames and a closer near plane near the surface. Astronomical-scale precision and origin rebasing are open.

Use the diagnostic disclosure to examine active patches, draw calls, frame timing and camera coordinates. For the production smoke, run `npm run build` and `npm run preview`, then set PREVIEW_URL to the preview root and run `python scripts/check-planet-exploration.py` with Playwright and Chromium. SCREENSHOT_DIR enables screenshots. Use [the existing LAN guide](LOCAL_NETWORK_TESTING.md) for trusted HTTPS.

## Remaining acceptance gaps

Terrain is still the authored ecology fixture. The geometry retains stepped grades and grid coastlines. There is no hydraulic river solver, realistic coastal erosion, atmospheric scattering, cloud volume, texture-map blend set or fully procedural continents. The existing atmosphere shell and lighting are reused. Rendering LOD never changes physics. Terrain planning and collision remain kinematic, without trunk collision, swept full-body contact, running locomotion or skinned rigs. Camera transitions are eased on a single globe. Ground mode starts near the selected NPC. Float precision at actual planetary radii, remote streaming, physical mobile GPU budgets and a complete visual traversal of every landmark remain unverified.

See [performance observations](PHASE_12A1R_BENCHMARKS.md) for software-rendering samples.

[Chromium screenshots from the production build](assets/phase-12a1r-chromium.webp) show orbit, region, forest, river, coast and pass in reading order. Free and ground camera translation, return to orbit and simulation control passed the localhost smoke. TypeScript, 157 tests, production build, host CLI, host recovery and ecology handoff passed locally. The ecology handoff was observed at tick 132.
