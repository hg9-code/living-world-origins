# Recovery curriculum

The natural11 setup searches near the founder for existing rock and vegetation collision geometry. Spawn candidates remain on the founder's authoritative face and must pass standability. A blocked fixture has an obstructed forward step and a local turn with a five-step exit. A pocket has all three forward probes obstructed and a route out at another heading. Depending on geometry, multiple probes can contact the same obstacle. These local pockets approximate short dead ends.

An independent evaluator executes the first blocked WALK, then the turn and five clear steps through the authoritative simulator. The witness must end at the constructed destination. This route is used only for fixture validation. Policy callbacks receive local sensors, compass features and the existing belief and memory encoding. Fixture generation or witness rejection is reported as INVALID_FIXTURE, separately from completed policy rollouts.

Recovery evaluation requires at least 0.4 m of accepted displacement and a final distance at least 0.2 m closer to the fixture goal. R1 remains the arrival-and-stop task. The metrics measure short escape behavior and do not cover long or previously explored dead ends.

The frozen local study used three founders per family on world 83. Five cases ran. Their starts and goals reduced to one unique blocked geometry and two unique pocket geometries, so the sample does not establish world-level generalization. The blocked-only student escaped 2/2 blocked cases and 3/3 pockets. The combined student escaped 0/2 blocked cases and 1/3 pockets. In both failed blocked cases the combined student turned once and then proposed STOP for 31 steps, with no displacement. Across its two failed pockets it moved 0.5 m but ended about 0.306 m from a target initially 0.500 m away. The 0.2 m progress threshold explains those failures.

Reproduce with `npm run eval:npc-recovery-local -- runs/h1r15`. These are shallow pockets made from existing collision cones around rock or vegetation. Every training witness used a single distinct collider, so multi-obstacle dead-end recovery is unverified.

The recorded fixture-setup timers summed to 95.76 s for the six blocked attempts and 0.086 s for the six pocket attempts. The blocked setup includes the first generation of the two worlds and the pocket setup reuses their cached snapshots. These are different cache conditions.
