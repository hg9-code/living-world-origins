# Private cognitive spatial memory

The experimental memory starts in the actor's local frame. A new sighting replaces the single marker trace. Successful movement and signed turns transport the trace in the body frame. Occluded or out-of-range observations decay linearly and expire after 16 ticks. The bounded history stores up to 64 local visited cells and 24 failed bearings. There is no sharing between actors or episodes.

A version-1 snapshot holds actor ownership, the trace and bounded local history. The isolated environment can save its simulation snapshot, actor, tick and horizon and restore them with a matching expected owner. The regression serializes the episode and cognitive state, replays the same actions and compares the authoritative snapshot and private memory. The CLI persists episode-end history as part of a checksummed policy. Optimizer resume is at episode boundaries. The existing live NPC memories, world checkpoint format and P2P schemas are unaffected.
