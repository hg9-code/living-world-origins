# Reproducing Phase 03

Use Node 22.12+ and npm in a fresh checkout. No GPU or network service is
needed after package installation.

```sh
npm ci
npm run train:npc
npm run eval:npc
npm run train:npc -- --seed 714 --dir runs/714
npm run eval:npc -- --dir runs/714
npm run train:npc -- --seed 715 --dir runs/715
npm run eval:npc -- --dir runs/715
```

The first run defaults to exploration seed 713 and runs/713. Use a fresh
directory for each new run. All three use the same training layouts and
curriculum. The episode index seeds the layout, and exploration uses the
training seed plus episode index. Runs vary exploration while holding the
task sequence fixed. No browser is launched.

| Episodes, one-based | Task |
| --- | --- |
| 1–1,500 | Water |
| 1,501–3,000 | Plant food |
| 3,001–4,500 | Water and rocks |
| 4,501–12,000 | Repeated water, food, rocks, combined, combined, combined |

Training uses seeds 0–11,999. Validation uses 100 seeds beginning at
100,000,000 every 1,500 episodes. Final testing uses 200 seeds beginning
at 200,000,000 per task. The four tasks reuse the same indices for paired
comparisons. The demo starts at 300,000,000. Evaluation chooses the earliest
checkpoint maximizing the sum of validation success rates across the four
tasks. Use the test split only for reporting. To evaluate the shipped model
without a training run, use
`npm run eval:npc -- --model public/models/q1.json --dir runs/review`.

## Stop, resume and inspect

```sh
npm run train:npc -- --dir runs/partial --until 123
npm run train:npc -- --dir runs/partial --resume runs/partial/q-123.json --until 1500
```

Ctrl+C requests an episode-boundary save, polled every 50 episodes. Resume
after a clean stop from the printed file. A hard process kill can lose pending
metrics since the last checkpoint. The CLI writes training-START.jsonl with
episode returns, component totals, length, resource timings, outcome, misses,
exploration count, epsilon and mean squared TD error. validation.jsonl records
step counts, times and separate validation rates. evaluation-N.json contains
held-out results. Training segments and q-N.json checkpoints refuse overwrite.
For a resumed run the elapsed timer starts again. Extra stop checkpoints can
also participate in selection, so use uninterrupted runs to reproduce the report.

## Checkpoints

ModelCheckpoint v1 uses JSON, tabular-q-v1, observation and action versions
1, learning configuration, episode and step counts, sparse parameters and
four validation scores. The algorithm version fixes the encoder, scenario
defaults, reward and schedules described in the [design](REINFORCEMENT_LEARNING.md).
PolicyValidator checks size, versions, dimensions, numeric ranges and SHA-256
over the serialized model. The digest detects corruption but cannot authenticate
an untrusted source. Only load trusted local artifacts.

PolicyRegistry.promote explicitly reruns validation. It requires zero
violations, no lower success on any task than the reflex or incumbent, and
an improvement on at least one task over the reflex. It stores eight detached
copies in process. rollback restores the previous one. Persistent versions
are the separate checkpoint files. Deployment requires review of the pinned
public/models/q1.json asset. Training cannot replace it automatically.

Run `npm run dev` and choose **Xem NPC** or open `?npc` on localhost or HTTPS.
The viewer runs the combined sandbox with the glade's explorer mesh. Switch
between trained, reflex and random, restart with ↺ or choose **Cảnh khác**.
The light sector illustrates heading and angular FOV only. Occlusion and
range are evaluated by the sensors. The spectator sees the whole scene.
Each decision plays back over roughly 480 ms for readability.
