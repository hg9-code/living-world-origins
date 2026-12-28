# Phase 12A.3-H1R.6 sequential obstacles

Based on H1R.5 PR #42 at `5bd74e6`. [Exact baseline CI](https://github.com/hg9-code/living-world-origins/actions/runs/52193013947) passed all four jobs.

[Fixtures and diagnostics](NPC_SEQUENTIAL_OBSTACLES.md) · [Private memory and exploration](NPC_AUTONOMOUS_EXPLORATION.md) · [Paired evaluation](NPC_H1R6_EVALUATION.md)

The sequential experiment uses the natural11 host engine and the five existing motor actions. Existing turn and obstacle policies remain valid in their original command. This feature adds no live policy loader, P2P protocol changes or GitHub Pages deployment. Physical Ethernet, Wi-Fi and mixed links are NOT TESTED.

## Training and throughput

The 32 planned training episodes yielded 28 runnable episodes and four search-budget rejections (12.5%). The seven eligible seed/layout combinations produced 1,120 ticks, 1,120 nonzero TD updates, 1,108 accepted actions and 12 blocked movements. The learner travelled 74.0 m, used 0.4057 normalized energy and recorded 79 revisiting steps. Resuming at episode 9 preserved the first eight records byte-for-byte when serialized. An altered configuration with the original checksum was refused before evaluation.

The two training windows took 139.58 s wall time and 122.49 s process CPU time (about 88% of one logical CPU over those windows), with peak RSS 551 MiB. The loop rate was 26.37 ticks/s. The full windows yielded 13.76 planned and 12.04 runnable episodes/min. Reset time, including world construction, fixture search, cache lookups and snapshot sealing, totalled 97.07 s. Validation, spherical integration and proposal/update paths averaged 50.8, 2.5 and 37.8 µs per tick. H1R.5's previously reported throughput used different fixtures, horizons and workloads. Only same-fixture frozen inference timings are compared directly in this phase.

## Gate decisions

- **PASS** Sequential fixture generation and engineering coverage. Six host replays passed, including five distinct starts and pairs across two seeds. The two remaining engineering requests exhausted the search.
- **PASS** Turn retention. All four original cases passed for the unchanged inherited policy.
- **PASS** Sequential training and checkpoint resume. The residual learned from 1,120 committed ticks and the frozen parameter digest matched the saved model.
- **FAIL** O3 held-out gate. H1R.6 scored 0/8 planned and 0/6 runnable, below 75%. It detected and turned after the second blocker in two trials and produced zero blocked movements in 240 ticks. Two paired O3-B layouts were unavailable across all arms.
- **BLOCKED** Levels 4–6 and autonomous exploration. No later learning or evaluation ran. The next experiment needs a perceivable local progress cue or a better memory representation, with a fresh held-out cohort.
- **PASS** The public Pages P2P route returned HTTP 200. It remains the [main deployment](https://github.com/hg9-code/living-world-origins/actions/runs/51693157638).
- **NOT TESTED** Physical Ethernet and Wi-Fi.

[Initial profile](performance/h1r6/profile-8.json) · [Resumed profile](performance/h1r6/profile-32.json)

[Feature code CI](https://github.com/hg9-code/living-world-origins/actions/runs/52195749163) verifies Node 20 and 22, asset validation, production builds and Dedicated Host. The same run includes the multi-browser preview, replication and recovery job. The exact H1R.5 baseline CI provides the full baseline regression record. Local baseline command logs are retained in the experiment workspace.
