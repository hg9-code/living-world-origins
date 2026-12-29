# R1 failure replay

Run `npm run audit:npc-recovery -- runs/h1r15`. The command reconstructs every failed H1R.14 student episode across the four archived student arms on 53, 67 and 101. It checks committed actions, observations and physical outcomes against the verified H1R.14 archive. Canonical JSON compares numeric zero consistently with the serialized original. Traces include five action probabilities, teacher action, compass, private HMM feature vector, signed local goal bearing, distance and progress used only for analysis, and committed motor outcome and termination.

The first teacher/student disagreement is logged as a diagnostic marker. Subsequent collisions, repeated turning, missed stops and failure to approach are separate observations. Agreement with the teacher is a behavioral comparison. The teacher can itself fail an episode.

Confusion matrices use the inherited action order WALK, LEFT, RIGHT, STOP, REST. Rates without supporting events remain null. Fixture families partition near, mid and far R1, plus the two recovery families for newly collected observations.
