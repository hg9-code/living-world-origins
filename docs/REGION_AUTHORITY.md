# Authority contract

A lease is the recorded face, owner UUID, positive epoch and committed tick inside one session. It grants the right to propose the next tick on request. Time alone never transfers ownership. A starts at epoch 1 everywhere. Any [selected face](GENERAL_REGION_TRANSFER.md) can move to the sole worker slot.

While paused A checks consent, one worker slot, the fixed 12 kB message budget, a measured trial time weighted by actor count below 250 ms, RTT and observed acknowledgement delay below 1.5 s, and a current replica tick and epoch. This is a conservative admission heuristic with a fixed memory allowance, not device memory discovery. Scheduled and load triggers are opt-in. Successful transfers have a 1.5 s cooldown.

A stages the next epoch and sends the private face record to the consenting candidate. B checks the session configuration, its identity, current replica tick and newer epoch, then acknowledges without running. A records the decision before activation. Return commits a newer local epoch and releases B. Even if release is lost, the old owner cannot issue ticks independently. Each proposal must match sender, face, epoch, seed, radius, next tick and the [verification policy](DISTRIBUTED_VERIFICATION.md). Failure handling is described in [recovery](REGION_RECOVERY.md).
