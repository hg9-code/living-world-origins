# CLAUDE.md | Living World: Origins

> Repository-level instructions for Claude Code. Read these before editing source. This is an existing project, not a greenfield rewrite.

## Mission

Build a persistent, continuous spherical 3D world in which independently acting NPCs perceive, navigate, survive, learn and eventually cooperate. Prioritise **observably correct 3D world quality and physical consistency**, not merely passing builds or creating more abstractions.

## First-session handover

1. Read `AGENTS.md` (if present), `README.md`, `CHANGELOG.md`, `docs/ROADMAP.md`, `docs/ARCHITECTURE.md`, `docs/TEST_PLAN.md`, and relevant phase reports. Respect existing instructions; flag conflicts rather than silently overriding them.
2. Inspect the actual repo, package scripts, dependency versions, tests, assets, Git status and branches. Treat all phase statuses in this file as **reported, not independently verified**.
3. Check the history/status of GitHub PR #21 (`feature/asset-library`) before using its assets. Do not assume the PR is merged or assets exist in the current checkout.
4. Produce a concise verified inventory: implemented, incomplete, failing, untested, including file paths and commands. Do not start a major rewrite without a plan.
5. Inspect existing startup blockers: insecure LAN origin / unavailable `crypto.subtle.digest`, and `npm run sim:host` rejecting `--model`. Verify fixes; do not assume unresolved reports are still current.

## Current priority and phase gates

- **Current target: Phase 12A.1R.2**, realistic planetary terrain and globe-to-ground visual reconstruction, integrating validated GLB assets.
- The earlier 12A.1 / 12A.1R implementations were reported visually inadequate: ecological-cell patterns, stepped heights, rectangular shores, flat river bands and primitive nearby objects.
- Asset PRE was reported to contain 16 base models / 48 GLBs over three LODs, with a skinned 18-joint humanoid and 9 clips; 13 further clips were reported missing. Verify the current inventory rather than hardcoding these counts as truth.
- Do **not** proceed to **12A.2** (advanced jumping/climbing/IK and realistic movement) until the planet-level visual and physical foundations pass the 12A.1R.2 gate.
- Do **not** proceed to **12A.3** (embodied RL and live 3D training) until 12A.2 has been validated.
- Later Phase 12B+ work on tools, cooperation, settlements and culture is out of scope unless explicitly requested.

## Architectural invariants

1. **One planet:** a continuous spherical world without artificial boundaries; preserve coordinate consistency across cube faces, poles, seams and authority regions.
2. **One authoritative world:** terrain, water, NPC positions, collisions, resources, life state and action outcomes belong to simulation/host logic, never to Three.js or camera LOD.
3. **Separate layers:** ecological/environmental grid is simulation data; continuous elevation and hydrology define terrain; collision/navigation derive from authoritative world data; terrain mesh, textures and GLB instances are presentation/interaction proxies. Never project ecological cells directly as final surface polygons.
4. **Headless execution:** Dedicated Host, RL training and terrain queries must run without DOM/WebGL/Three.js; browser is a view/controller, not the source of truth.
5. **NPC autonomy:** each NPC has a stable identity, private memory, limited sensory observations, physiological state and individually meaningful decisions. Do not reveal global debug/world truth to a policy.
6. **RL safety:** a policy proposes a bounded action; authoritative validation resolves feasibility, collision, resources and outcome. Never let reward, animation or renderer position bypass physics.
7. **Locomotion rules:** ordinary walking cannot cross deep water, oceans or unsupported cliffs. Jumps, climbing, tree observation, handholds and terrain transitions require explicit capabilities and valid real geometry.
8. **Consistency:** preserve distributed region ownership, authority epochs, unique entity IDs, deterministic seeded generation where required, checkpoint schema compatibility and safe host migration.
9. **World constraints:** humanoid NPC food remains plant-only; humanoid behaviour remains non-lethal as established in prior phases. Do not introduce unrequested violent mechanics.
10. **No fabricated progress:** distinguish code written, tests run, visual evidence collected, device testing and unverified assumptions.

## Phase 12A.1R.2 implementation focus

Work incrementally in this order, adjusting to verified dependencies:

1. **Terrain source:** continuous deterministic planetary elevation with natural coastlines, ridges, passes, valleys and riverbeds. Eliminate visible square-cell topology and stepped elevations; preserve ecological influences without displaying ecological grid boundaries.
2. **Vertical slice:** implement and visually validate one high-quality *actual planet region* containing coast/river, mountainous terrain, forest, rocks, ground material and an NPC before scaling globally.
3. **Real assets:** load validated `.glb`/glTF assets from the catalog using existing loaders; check dimensions, PBR materials, LODs, licences, resource disposal and skinned rig/animations. Do not silently substitute cones/cubes for missing required assets.
4. **LOD and streaming:** hierarchical cube-sphere/quadtree patches, crack-free transitions, async loading/cancelling, bounded cache, unload/reload, GPU/CPU budgets. Camera LOD must not change world truth/collision or NPC state.
5. **Water/hydrology:** river width, banks, mouths, water depth and coastlines must match authoritative geometry; do not merely paint blue strips.
6. **Camera/precision:** smooth orbit-to-ground-to-orbit travel in one scene; real free-fly and ground/NPC views; local tangent up, camera-relative/floating-origin precision, stable clipping and depth near a realistically scaled planet.
7. **Quality:** multi-scale terrain material blending, real nearby vegetation/rocks, sound lighting/shadows, atmospheric perspective, scalable sky/cloud effects. Prioritise terrain and near-ground readability over expensive optional effects.
8. **Physics integration:** meaningful trunk, large rock, log and terrain collision proxies; stable NPC surface placement and route feasibility. Prepare future interaction anchors; do not implement 12A.2 motor learning prematurely.

## 3D / animation rules

- glTF/GLB assets should use consistent scale, orientation, stable IDs and catalog metadata. Inspect actual exported clips and skeletons before changing them.
- Three.js animation and procedural IK express poses; they do **not** authoritatively teleport roots, move through obstacles or certify a climb/jump succeeds.
- Keep an explicit mapping between authoritative action state and visual animation state. When authoritative ticks differ from FPS, interpolate presentation only.
- If an animation/rig milestone is missing, document it honestly and keep its feature gated rather than claiming a finished embodied movement system.

## Implementation and Git workflow

- Make minimal, reviewable changes; favour reuse over parallel implementations of physics, navigation, world state or worker scheduling.
- Before editing, inspect `git status`, branch and ongoing PRs. Preserve uncommitted work. Use a dedicated feature branch; do not push directly to `main`, merge PRs, delete branches or rewrite history without explicit approval.
- Do not disable strict CLI argument parsing, integrity checks, tests or browser security to suppress errors.
- Use secure origins for browser Web Crypto: `localhost` during same-host development, trusted HTTPS for physical LAN clients. Never commit certificates/private keys/tokens.
- Keep deterministic assets and reproducible generators with documented seeds; licence and provenance metadata should remain available.
- Keep changes inside the requested phase. If a prerequisite blocks completion, explain it with evidence and resolve only the minimum necessary dependency.

## Validation is mandatory

- Discover actual commands in `package.json`; do not invent scripts. Run relevant typecheck, unit/integration tests, build, browser visual checks and headless host tests, reporting exact commands and PASS/FAIL/BLOCKED/NOT RUN.
- Test old checkpoints and explicitly record any changed outcomes near legacy rocks/collision boundaries. Do not change NPC identity/memory in migrations.
- Verify browser WebGL/Web Crypto startup, worker pool and `sim:host` independently when affected.
- Capture **actual** before/after browser screenshots from repeatable views: orbital planet, coastline, mountain valley, river, forest/rocks and NPC-scale ground view, plus a continuous descent/ascent sequence.
- Evidence of visual improvement is REQUIRED: a successful TS build or screenshot export alone is not proof of realistic 3D quality.
- Exercise LOD/streaming repeatedly, including unloading and returning; verify authoritative physics and NPC state are unchanged by render quality or camera movement.
- Report measured FPS/frame time, draw calls, triangles, terrain load latency, memory and tested hardware. Do not claim real-device LAN, Android or iPhone GPU validation unless actually performed.

## Phase gate: do not advance until

- Natural continuous elevation, riverbanks and coastlines visually replace visible ecological cells, block edges and flat bands.
- A high-quality ground-level vertical slice uses real 3D vegetation, rocks, terrain materials and at least one correctly placed NPC.
- A seamless spherical globe-to-ground return is demonstrated without a disconnected flat scene.
- Terrain LOD is crack-free, streamed and bounded without altering authoritative collision/world data.
- Browser runtime plus critical automated/headless/checkpoint tests pass, with concrete visual and performance evidence.
- All open limitations are listed explicitly. If any required gate is unverified, mark phase incomplete; do not start 12A.2.

## Reporting format after each milestone

Provide: (1) verified baseline and scope, (2) changed files / architecture decisions, (3) demonstrated screenshots/videos, (4) exact tests and measured results, (5) compatibility and security impact, (6) open defects / next steps, (7) Git branch / PR status. Never say "complete" based on planned work.

## Communication

Respond to the project owner in Vietnamese; use clear English for code identifiers, API names and technical artifacts when helpful. Be precise, practical and concise; explain trade-offs before any large architecture change.
