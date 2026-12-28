# Phase 12A.3-H1R.6 sequential obstacles

Based on H1R.5 PR #42 at `5bd74e6`. [Exact baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/52193013947) passed all four jobs.

[Fixtures and diagnostics](NPC_SEQUENTIAL_OBSTACLES.md) · [Private memory and exploration](NPC_AUTONOMOUS_EXPLORATION.md) · [Paired evaluation](NPC_H1R6_EVALUATION.md)

The sequential experiment uses the natural11 host engine and the five existing motor actions. Existing turn and obstacle policies remain valid in their original command. This feature adds no live policy loader, P2P protocol changes or GitHub Pages deployment. Physical Ethernet, Wi-Fi and mixed links are NOT TESTED.
