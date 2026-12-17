# Codex instructions for Living World: Origins

## Mandatory reading order
1. `docs/00_DECISIONS.md`; 2. `docs/ARCHITECTURE.md`; 3. `docs/NPC_AI_DESIGN.md`; 4. `docs/ECOSYSTEM.md`; 5. `docs/DISTRIBUTED_TRAINING.md`; 6. `docs/TEST_PLAN.md`; 7. `docs/ROADMAP.md`.

## Mission and exclusions
Build a nature-only, browser-first photorealistic-aspiration 3D ecosystem. Humanoid NPCs have innate locomotion/sensory/physiological abilities, but must learn geography, plants, safe routes, and social traditions by perception, experience and legitimate communication. Wildlife also exists. Do not introduce a city, fixed omniscient NPC navigation, animal-derived humanoid food, deliberate killing, hunting, or automatic memory sharing.

## Strong architecture boundaries
- Authoritative world truth stays in simulation modules; only `Observation` DTOs cross into NPC policy and memory. Avoid references to `World`, raw entity registry, global map or resource attributes from AI.
- The policy proposes actions; a separate non-lethal, plant-only safety gate validates them; the simulator applies accepted actions. The safety gate can use privileged world state but NEVER returns that information to the policy.
- A reward is NOT a safety constraint. Add invariants, tests, and audit logs for action outcomes.
- Fixed tick, seeded test environments, versioned schemas, model hashes, isolated simulation/replay, and backward-compatible snapshots.
- Preserve individual NPC episodic memory; shared model weights are not knowledge teleportation.
- Never put arbitrary peer-origin code into eval / dynamic import; validate size, version, checksums, ranges, consent, and model evaluations.
- Avoid browser multiplayer claims unless discovery/signaling/TURN limitations are described.
- Adaptive graphics must not change simulation rules or policy reward semantics.

## Delivery discipline
- Complete one phase at a time. Do not launch full-model RL/training or full photorealistic assets in Phase 1.
- Do not silently replace a learning policy with omniscient scripted survival behavior.
- Use strict TypeScript, small verifiable modules, and accessibility-conscious browser UI.
- Update the docs and CHANGELOG on architecture changes. Mark unimplemented features explicitly.
- Use licensed GLB/glTF assets and document provenance/attribution; placeholders allowed if labelled.
- Run `npm run typecheck`, `npm run test`, `npm run build`; report actual results and blockers. Add lint tooling before claiming lint passed.
- Feature branch and reviewed PR. Never force-push or merge to main unreviewed.

## Acceptance gate
No hidden-state leaks; 0 intentional humanoid lethal actions; 0 animal-derived humanoid consumption; deterministic seed replay for toy simulation; clear train/eval separation; tests before policy promotion; ability to disable training on mobile.
