# R1 failure replay

Run `npm run audit:npc-recovery -- runs/h1r15`. The command reconstructs every failed H1R.14 student episode across the four archived student arms on 53, 67 and 101. It checks committed actions, observations and physical outcomes against the verified H1R.14 archive. Canonical JSON compares numeric zero consistently with the serialized original. Traces include five action probabilities, teacher action, compass, private HMM feature vector, signed local goal bearing, distance and progress used only for analysis, and committed motor outcome and termination.

The first teacher/student disagreement is logged as a diagnostic marker. Subsequent collisions, repeated turning, missed stops and failure to approach are separate observations. Agreement with the teacher is a behavioral comparison. The teacher can itself fail an episode.

Confusion matrices use the inherited action order WALK, LEFT, RIGHT, STOP, REST. Rates without supporting events remain null. Fixture families partition near, mid and far R1, plus the two recovery families for newly collected observations.

## Verified H1R.14 replay

All 27 archived failed student rolls reproduced their 864 feature rows, action choices and committed outcomes. Three recurring failure patterns appeared.

| Failure | Example | Earliest actionable difference |
| --- | --- | --- |
| Continued walking at the target | H1R.13 BC, seed 53, 0.3 m | Divergence at tick 5, approach to 0.108 m, eight revisits, zero STOP proposals |
| Stopped short | H1R.14 balanced DAgger, seed 53, 0.5 m | First disagreement and STOP at tick 10, closest approach 0.283 m |
| Repeated obstacle contact | H1R.14 balanced DAgger, seed 53, 0.7 m | First disagreement and block at tick 7, closest approach 0.425 m, 26 blocked actions |

On these failed episodes the aggregate action confusion matrix was:

```text
200   4   2 182 0
  2 178   0   0 0
104   5  29   0 0
149   5   4   0 0
  0   0   0   0 0
```

Macro F1 was 44.17%, balanced accuracy 42.86%, WALK recall 51.55%, pooled TURN recall 65.09%, and STOP prediction rate 21.06%. STOP recall on the failed cohort was zero and REST had no support. Right-turn recall was 21.01%, versus 98.89% for left turns. These statistics describe failed episodes only. [Replay and subgroup matrices](performance/h1r15/r1-replay.json)
