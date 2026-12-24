# P2P checkpoint replication (Phase 12A.3-H1-P2P)

## Format

- **Snapshot:** the engine snapshot `{data, hash}` of `src/host/engine.ts`.
  - It is the same versioned world schema the Dedicated Host uses: NPC identities, memories, policies, animals, food, water, vehicles, tick and region authority epochs.
  - Its hash is SHA-256 (WebCrypto).
  - At R128 it is about 30 KB.
- **Head:** `{seq, tick, hash, roster}`.
  - `seq` orders every committed change: tick, roster or authority.
  - `roster` is the list of voter peer ids.
- **Durable consensus state:** `{term, votedFor, committed, accepted:{head, term}, paused}`.

## Storage (IndexedDB `origins-p2p-v1`)

Stores:
- `meta`: the identity key pair. The keys are non-extractable `CryptoKey`s; the public part is SPKI.
- `worlds`: one record per world (invite secret, model, durable state, roster keys, chosen role).
- `states`: snapshots keyed by hash, indexed by world.

**Atomic commit:**
- One `readwrite` transaction holds the snapshots it names, the world record and the pruning of unneeded snapshots.
- It keeps the committed and accepted heads plus the last 3 committed heads.
- Either everything is written or nothing is.
- The consensus never replies, votes or acknowledges before this transaction completes.

**Integrity:**
- `state(hash)` recomputes SHA-256 and throws `CorruptState` on mismatch.
- On restart, a corrupt or missing checkpoint **quarantines** the voter. It does not vote and is not eligible, until the primary sends the committed state.
- Measured in scenario F: detected, quarantined, then repaired by an install from the primary.

**Quota and eviction:**
- `navigator.storage.estimate()` is shown in the log.
- `navigator.storage.persist()` is requested, and the result is shown ("persistent" or "may be evicted").
- Browsers can still evict site data, and this is not assumed away. That is why every voter keeps a full copy and the world tolerates losing a minority.
- If storage fails at runtime, the peer steps down and stops voting.

**Storage unavailable** (private mode, disabled, `&storage=memory` in tests):
- the peer uses `MemoryStorage`;
- it can only observe, and cannot found a world or become a replica (scenario I).

## Replication

| Path | When | Content |
| --- | --- | --- |
| `APPEND` (tick) | every tick | base head → next head (hash only); replicas replay and compare |
| catch-up replay | a replica ≤ 8 ticks behind | deterministic local replay of committed ticks |
| `STATE install` | missing base, replay mismatch, quarantine, long absence | full snapshot, chunked (15 KB chunks), SHA-256 checked |
| `STATE join` | admission of a new replica | committed snapshot |
| `STATE frame` | each commit, to observers | `engine.view` of the committed head (validated, never older) |

**Delivery guarantees:**
- Links are ordered DataChannels.
- Every envelope carries a strict per-link sequence number, so replays and duplicates are refused.
- Transfers reassemble within 20 s and must match the announced size and hash.
- An acknowledgement (`ACK`) carries the replica's accepted head. A negative ACK carries what it needs: `base` or `replay`.

**Measured** (one PC):
- join install of about 30 KB in under 1 ms of send time, per side;
- steady traffic out of the primary about 45 KB/s, with 2 replicas and 1 observer (frames dominate).

## Export and import

- *Xuất bản sao lưu* writes `origins-p2p-backup` v1: the committed head, term, roster keys and the snapshot with its hash.
- *Nhập* verifies the hash and then **forks** the backup into a NEW world: new session, owners and epochs.
- It starts paused, with this browser as the only voter.
- A backup never re-enters the live world it came from, which would make a second authority.

See the [Phase 12A.3-H1 verification](PHASE_12A3_H1_REPORT.md) for its browser, deployment and migration evidence.
