# O3 replay

`npm run replay:npc-o3 -- <directory>` loads the frozen H1R.7 goal checkpoint in that directory and creates a checksummed `o3-ticks-1` JSON envelope. `npm run analyze:npc-o3 -- <replay.json> [report.json]` checks the digest, tick sequence and reward reconciliation before deriving metrics. The envelope records policy and feature versions, actor and start, seed, fixture, frozen checkpoint and parameter hashes. Each row includes local observations and private memory, the selected value and exploration flag, authoritative motion, rejection, energy and reward parts. The `audit` fields contain the offline pose, goal distance, obstacle milestones and committed world hash. The policy reads only the existing local inputs.

Replay executes each valid trajectory twice and compares complete tick records. A third pass with recording disabled must produce the same final committed snapshot hash. Timing fields are separate from tick determinism. Invalid fixtures appear with rejection codes and no policy ticks.

Open `o3-replay.html` from a local dev server or preview, load the JSON file, and select a case. Its local tangent projection shows trajectory, goal, and solid or fallback encounter positions. Controls play, pause, step, and jump to the next second-obstacle sighting, blocked action or recall entry. The offline canvas is unrelated to live world rendering.
