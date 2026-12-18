# Failure and recovery contract

The trusted coordinator serializes writes against one ledger. The two host seats and witness require separate credentials. A fresh boot occupies a seat, another boot cannot replace it within the 2.2 second freshness window. Two active seats, the current round, the candidate's own vote and a second matching vote are required. W cannot lead. A candidate needs the committed hash and any pending transfer authorization. Timeout alone cannot grant ownership.

A new leader increments term and every face epoch without advancing simulation time. The coordinator accepts a proposed next digest only with matching leader, boot, term, live majority, predecessor hash and an independent deterministic replay. A stale local role indication cannot authorize a write. Liveness is sampled and loss of majority may take a freshness interval to detect. Replica installation follows the durable coordinator commit. This is a voting quorum, not a synchronous quorum of stored snapshots.

- If A fails, B and W must reach the same coordinator. Wait for B and a higher term. Check the tick, health of the connection and any persisted pause.
- If the coordinator fails, all commits stop. Restore the original coordinator process with its ledger, external vault, keys, path and TLS material. A new election is required. Do not start a second ledger as a substitute.
- During a pending handoff neither side may commit ticks. If B cannot install the frame, reconnect A and W, verify the recorded pending target and run `npm run sim:host -- cancel --port 8791` on A. Cancellation clears the pending operation and forces another election. An already completed handoff requires a new migration.
- A disconnected browser retries the same origin. A different endpoint needs an explicit new URL. A different session requires a fresh viewer.
- If both journal copies and the authority payload fail, do not roll back to an older head. Preserve storage for investigation. A trusted export can seed a separate fork with a new identity.

The system assumes trustworthy OS accounts, local file locking and one untampered authority vault. Cloning the entire trusted installation, including vault and credentials, is unsupported. No Byzantine defense or unattended replacement of the coordinator machine is claimed.
