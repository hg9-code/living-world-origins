# Living World: Origins

A browser-first, natural-environment survival simulation with sensory-limited humanoid NPCs, wildlife, plant-only humanoid nutrition, non-lethal interaction, lifelong learning, and a staged path toward peer-assisted training.

## Status
**Architecture and minimal runnable baseline**, not a shipped photorealistic ecosystem or trained RL system. Initial app is a small procedural Three.js scene. Prototype interfaces and tests are deliberately honest about what is not implemented.

## Non-negotiables
- No city. Natural biomes only.
- Humanoid NPCs are plant-only eaters. Never hunt, intentionally kill, or consume animal products.
- Defence: flee, block, hide, warn; not lethal combat.
- NPC policy sees observations and its own memory, not world internals.
- Shared policy weights may be learnt across devices; individual memories are not silently copied.
- Mobile/integrated graphics and offline single-user are first-class.
- Static deployment does not itself provide P2P discovery, TURN, persistence across offline peers, or always-on training.

## Quick start
Use Node.js 22.12+ and npm. Run `npm ci`, then `npm run dev`. Check with `npm run typecheck`, `npm run test`, and `npm run build`. Serve the local build with `npm run preview`.

## Codex entry point
Read `AGENTS.md`, then `docs/00_DECISIONS.md`, `docs/ARCHITECTURE.md`, and `docs/ROADMAP.md`. Execute only `prompts/PHASE_01.md` at first. Open a feature branch and PR. Never pretend later phases are complete.

## Deployment
GitHub Settings > Pages > Source: GitHub Actions. Workflow builds `dist/`; `vite.config.ts` derives base from `GITHUB_REPOSITORY` or `VITE_BASE_PATH`. For project sites, URL is repository-relative; for local dev base is `/`.

## Design sources
- https://learn.chatgpt.com/docs/agent-configuration/agents-md
- https://vite.dev/guide/static-deploy
- https://docs.github.com/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages
- https://developer.mozilla.org/docs/Web/API/WebRTC_API/Signaling_and_video_calling
- https://www.tensorflow.org/js/guide/train_models

## Phase 01 demo
Walk toward the stream with W or ↑. Drag to orbit, use Q/E to turn, and
scroll or press +/− to zoom. WASD and arrow keys move relative to the camera.
On touch screens hold the directional buttons and drag the scene with another
finger. Use ↺ to reset, ? for help and Đồ họa to change the resolution cap.
The interface is in Vietnamese. The geometry is illustrative. Trees and rocks
have no collision and can obscure the camera.

- [x] Local exploration, placeholder notice and WebGL 2 fallback
- [x] Observation and action contract tests
- [x] Pull request checks and main-only Pages workflow configured
- [ ] Hosted CI and live deployment verified
- [ ] Physical mobile device tests and performance profiling
- [x] Phase 02 headless perception, fixed ticks and replay

See [verification notes](docs/PHASE_01_REPORT.md).

## Phase 02 headless demo

After `npm ci`, run `npm run headless` to simulate ten single-agent episodes
on CPU. The temporary reflex responds to local observations. No training
or networking runs. See the [sensory sandbox guide](docs/PHASE_02.md)
for configuration, replay, measurements and limitations.
