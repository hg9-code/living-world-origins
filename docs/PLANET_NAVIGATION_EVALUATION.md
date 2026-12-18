# Movement experiments K–S

Run `npm run eval:terrain` and `npm run test`. The route runner advances seed 73 for 115 ticks per destination in the headless planet.

|Trial|Observed evidence|
|---|---|
|K–L river|The eastbound trip reached (6,0) via the open ford after four searches. A separate motor test refused a cached leg through deep water.|
|M ocean|The goal (12,0) was never visited. DESTINATION_UNREACHABLE after four searches.|
|N pass|The westbound trip used the pass and reached (−7,0) after five searches.|
|O–P exposure|An initial trip to (−3,0) crossed heat. Two returns started from that same frame with equal landmarks. Resetting exposure took 5.755 m and lost 0.0288 health. Retaining it took 9.588 m and lost zero health. Both reached the goal.|
|Q flood|Next-edge invalidation and a subsequent route excluding the flooded cell passed.|
|R seam|Nova reached N from E with one transfer and ten searches. Reciprocal face exits, poles and the original terrain-free orbit passed regression checks.|
|S restoration|Snapshot replay, phase extension validation and paused host transfer compared navigation, lineage and private state.|

These are controlled fixtures. The route result is a single paired comparison. Generalization to unfamiliar terrain, independent remote face computation and long-range optimality remain unverified.
