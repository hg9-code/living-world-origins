# Temporal navigation skills

The headless runner compares the unchanged H1R.8 combined policy against recovery state/reward only, hierarchy only, and their combination. The inherited Q-value rows remain frozen. Recovery-only and combined use five ticks of private motion/obstruction history to encode a local phase. The hierarchy has independent residual motor rows and trainable tabular skill rows. Option eligibility comes from the current local cue and contact probes. Actual motor actions are forwarded to the existing authoritative natural11 experiment environment.

| Skill | Local initiation | Motor choices | Maximum ticks |
| --- | --- | --- | ---: |
| Explore | Any local state | Walk, turns, rest | 3 |
| Avoid | Any directional obstruction | Walk or turns | 3 |
| Recover | Failed heading or no visible cue | Turns or rest | 2 |
| Reorient | Misaligned visible or recalled cue | Turns | 2 |
| Approach | Cue present and forward probe clear | Walk or turns | 3 |
| Stop | Visible marker estimated within 0.15 m | Stop | 1 |

Options terminate at their horizon, on a blocked result, on losing eligibility, or when the next observation permits final approach confirmation. Q-learning updates a skill from the discounted rewards collected during its execution plus a discount appropriate to its duration. The motor residual learns from the same local feedback with the current option's candidate action space. Seeded epsilon exploration and fixed tie order make selection reproducible. Options and recent motion state are private to the episode. Finite episodes and option durations bound repeated decisions; the experiment measures remaining loops.

Checkpoints store a SHA-256 envelope, frozen prior digests, model/action/observation/memory/skill/reward version IDs, train/validation/evaluation seeds, curriculum decisions, the residual tables, episode history and frozen metrics. Episode-boundary resume reconstructs fresh private memory at the next episode. An interrupted episode can be rerun from its deterministic start. This experimental checkpoint format is separate from live policy and authority snapshots.
