# Water discovery and drinking diagnostics

The natural11 humanoid pipeline previously used a water-surface point as a movement target. It inferred arm reach from the angular size of that visual feature. A valid reachable source behind the NPC could therefore disappear from the controller's view, while a large visible cue could trigger a reach attempt despite a terrain obstruction. Water advertised as sound was also sent through the same object list as vision.

The controller now receives a local `waterAtHand` bit derived from the same interaction geometry used for DRINK. The sight cue points towards the visible bank and requires a local line to the water surface. Terrain and solid footprints can obstruct that line. Sound-only water remains in the hearing channel. Return-to-water steering may use the actor's own memory even in the closest distance band when the local interaction check still fails. Only a validated natural drink reduces thirst through the world interaction. Emergency water is accounted for separately before policy action.

The live policy receives only local sensory features and its own memory summary. The fixture evaluator alone uses the authoritative path search, resource positions and initial placement. Cached shoreline samples remain subject to the current physics check. Checkpoint formats and older model rules remain compatible. Use the same application revision for all voters of a natural11 world because newer revisions can replay decisions differently.

```sh
node scripts/check-water-survival.mjs runs/h1r2-water 5,19
# Optional fourth argument selects a subset of W1–W10.
```

The JSON output contains initial state, validated path length, water position, all observations and actions, accepted movement, reach, reserve use, authorized natural drinking and thirst before/after. Failed runs record the first unmet stage. The historical checkpoints are frozen. Repeating a near-bank starting position measures the ability to recognize and drink accessible water. It does not measure long-distance exploration.
