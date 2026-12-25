# Water discovery and drinking diagnostics

The natural11 humanoid pipeline previously used a water-surface point as a movement target. It inferred arm reach from the angular size of that visual feature. A valid reachable source behind the NPC could therefore disappear from the controller's view, while a large visible cue could trigger a reach attempt despite a terrain obstruction. Water advertised as sound was also sent through the same object list as vision.

The controller now receives a local `waterAtHand` bit derived from the same interaction geometry used for DRINK. The sight cue points towards the visible bank and requires a local line to the water surface. Terrain and solid footprints can obstruct that line. Sound-only water remains in the hearing channel. Return-to-water steering may use the actor's own memory even in the closest distance band when the local interaction check still fails. Only a validated natural drink reduces thirst through the world interaction. Emergency water is accounted for separately before policy action.

The live policy receives only local sensory features and its own memory summary. The fixture evaluator alone uses the authoritative path search, resource positions and initial placement. Cached shoreline samples remain subject to the current physics check. Checkpoint formats and older model rules remain compatible. Use the same application revision for all voters of a natural11 world because newer revisions can replay decisions differently.

```sh
node scripts/check-water-survival.mjs runs/h1r2-water 5,19
# Optional fourth argument selects a subset of W1–W10.
```

The JSON output contains initial state, validated path length, water position, all observations and actions, accepted movement, reach, reserve use, authorized natural drinking and thirst before/after. Failed runs record the first unmet stage. The historical checkpoints are frozen. Repeating a near-bank starting position measures the ability to recognize and drink accessible water. It does not measure long-distance exploration.

## Results

The paired pilot used held-out seeds 5 and 19 and frozen policies. The experiment ran 88 episodes across 22 eligible starts per policy. Fourteen paired configurations were blocked by the fixture generator or the W6 discovery-and-departure prerequisite. Each near-bank episode ran six ticks and each navigation episode ran 48 measured ticks. W6 added a shared warmup with an accepted natural drink followed by attempted walking away. The 88-episode run used the first bounded fixture revision, commit `ecccb86`. The latest branch additionally tests a wider bank sample and records the actual consumed source position. A separate latest-fixture seed 5 recheck found a valid W4 walking route, but every policy still failed to drink.

| Policy | Real drink episodes | Survived | Blocked moves | Loop detections |
| --- | ---: | ---: | ---: | ---: |
| forage-2 | 10/22 | 22/22 | 20 | 0 |
| Pinned Q1 | 4/22 | 22/22 | 24 | 0 |
| Frozen H1 residual | 10/22 | 22/22 | 20 | 0 |
| Frozen H1R residual | 10/22 | 22/22 | 20 | 0 |

| Cases | Result |
| --- | --- |
| W1 and W5 | Forage-2 and both residual policies drank in all eight paired near-bank episodes, on tick 1. Q1 drank four times, at tick 5 on seed 19. |
| W6 | On seed 5, forage-2 and both residual policies drank again 27 ticks after the warmup ended in both reserve modes. Seed 19 did not meet the departure prerequisite. Visible cues may also contribute to the observed return. |
| W2 | An exploratory out-of-sight start produced no drinks. The latest out-of-hearing fixture search on seed 5 was blocked. |
| W3 | No validated rock-obstructed fixture in these runs. |
| W4 | Several valid walking routes, with zero drinks before truncation. |
| W7 and W8 | No natural drinks on the tested high-thirst founder starts. Reserve relief is in the separate reserve field. |
| W9 and W10 | No policy reached drinking range in the plateau and continent C starts that met the fixture criteria. |

Over all successful residual episodes, the proposal sequence up to the first drink exactly matched forage-2. These results validate corrected interaction and successful local return. They do not establish an RL improvement, improved long-distance discovery or an advantage from promotion. The headless evaluator retains both learned checkpoints as frozen comparators.

[Held-out summary](performance/h1r2/held-out-summary.json) · [Compressed full pilot traces](performance/h1r2/held-out-traces.json.gz) · [Latest terrain fixture recheck](performance/h1r2/terrain-fixture-recheck.json)
