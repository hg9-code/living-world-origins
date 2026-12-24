# Browser host migration (Phase 12A.3-H1-P2P)

Implementation: `src/p2p/consensus.ts` (protocol), `src/p2p/node.ts` (orchestration).
Proofs:
- simulated network, 14 tests: `tests/p2p-consensus.test.ts`;
- real browsers: `scripts/check-p2p.py`.

## Automatic migration (primary lost)

1. **Detect.** Followers expect an `APPEND` heartbeat every 250 ms. A follower that hears none for `electionMs` (2.4 s, plus rank × 0.9 s) starts a pre-vote. Link liveness is a ping every 1 s, with an 8 s timeout.
2. **Fence.** A primary that hears no majority within 2 s steps down and stops proposing. Every message carries the term, and older terms are refused. A deposed primary's uncommitted proposal is discarded when it rejoins.
3. **Validate replicas.** A voter grants a pre-vote and a vote only if:
   - it has not heard a live leader;
   - the candidate's accepted head is at least as recent (term of acceptance, then seq);
   - it can vote itself: not quarantined, storage healthy.
4. **Select.** The election is deterministic: the lowest-ranked eligible voter times out first and gets the majority. FPS and hardware never play a part.
5. **Restore committed.** The winner holds the newest accepted head (that is a condition of the vote). Before the next tick, the head in flight is either committed by the majority or superseded.
6. **Increment epoch.** The term increases with every election, and the term is persisted before the peer replies. The winner commits an `authority` head: `engine.transfer` to the new owner bumps the epoch of every region.
7. **Resume.** Ticks continue from the committed head.
8. **Reconnect observers.** The new primary sends frames. Observers accept frames only from the peer named as their leader. Frames must not be older in term or seq, and pass the `ClientReconnectionManager` validation.
9. **Publish diagnostics.** Roles, terms and health go to every link (`STATUS`), to the log and to the *Chẩn đoán* panel.

**Measured** (one PC, 3 voters, `scripts/check-p2p.py`):
- primary killed with SIGKILL → first commit by the new primary in 2.5–2.9 s;
- primary network cut → new primary elected in 3.25–3.53 s, and the isolated primary stepped down in the same window.

## Manual transfer

On the primary, *Chuyển primary* (or `node.transfer(peer)`):
1. waits until the target is caught up;
2. sends `TIMEOUT_NOW`;
3. the target starts an election at once, with a higher term (`transfer` vote requests bypass leader stickiness).

Measured: 1.06–1.86 s per handover, and once 4.73 s when the first transfer election had to be retried. No tick was lost.

Graceful stop (*Dừng host*, also on `pagehide`): transfer to a reachable voter, step down, `BYE` to every link.

## When migration is refused (safety over availability)

- **No majority reachable:** the world pauses. This is a 2-voter world that loses one voter, or a minority partition.
- **No eligible voter:** the world pauses. A voter is not eligible if any of these holds:
  - its checkpoint is corrupt (quarantined);
  - it has no durable storage;
  - its simulation worker stalled;
  - it lacks the accepted state.
- **Two simultaneous candidates:** at most one wins a term; the other retries later. Scenario G, plus the audit over every run: no term had two primaries.

## Roster changes

- Exactly one voter is added or removed per change.
- A change commits only with majorities of both the old and the new roster.
- A removed voter keeps receiving heartbeats until it learns of the change (for up to 15 s). It then becomes a non-voter.
- A non-durable or unconfirmed peer is never added.

## Training

- The primary can ask a TRAINING_WORKER peer to run the existing Phase 05 job: the Q1 checkpoint continued in a dedicated training worker, evaluated on held-out seeds.
- The worker returns a **candidate** (hash, counters, evaluation).
- The primary validates the schema and counters, and an operator may *approve* it.
- Approval only records the candidate in this tab. The live world keeps its pinned policy (`src/workers/protocol.ts` `pinned`).
- Deploying a new policy into a replicated world would need a versioned world rule that every voter replays identically. This is **not implemented** in this phase.
- A training worker has no consensus instance. No state-transfer purpose is open to it, and it can never send a mutating message (scenario 11).

See the [Phase 12A.3-H1 verification](PHASE_12A3_H1_REPORT.md) for its browser, deployment and migration evidence.
