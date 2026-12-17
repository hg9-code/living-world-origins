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
Install Node.js LTS and npm, then `npm install`, `npm run dev`, `npm run typecheck`, `npm run test`, `npm run build`. For immutable CI install, commit the generated `package-lock.json` and use `npm ci`.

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
