# P2P browser world (Phase 12A.3-H1-P2P)

Route: `?p2p` (for example `https://<owner>.github.io/living-world-origins/?p2p`).
Code: `src/p2p/*`. Tests: `tests/p2p-consensus.test.ts`, `tests/p2p-protocol.test.ts`,
`scripts/check-relay-mesh.mjs`, `scripts/check-p2p.py` (multi-browser).

## What it is

A world that lives in browsers. There is no permanent authoritative server:
- one browser is elected **PRIMARY_HOST** and runs the simulation;
- other browsers are **STANDBY_REPLICA**s. They replay every tick, store every committed checkpoint, and can be elected;
- **OBSERVER**s render committed frames;
- **TRAINING_WORKER**s run isolated training jobs.

A small relay is only used to *pair* browsers. It never sees, stores or arbitrates world state.

| Layer | Where | Authority |
| --- | --- | --- |
| Simulation (`src/host/engine.ts`, the same engine as the Dedicated Host) | Web Worker `src/p2p/sim-worker.ts` | authoritative on the primary; replayed and verified on replicas |
| Consensus (`src/p2p/consensus.ts`) | main thread, driven by the worker pulse | decides who may write, what is committed |
| Checkpoints (`src/p2p/store.ts`) | IndexedDB `origins-p2p-v1` | durable copy of the consensus state and snapshots per peer |
| Links (`src/p2p/link.ts`) | WebRTC DataChannel, ordered | authenticated, schema-checked transport |
| Signaling (`src/p2p/signaling.ts`, relay `/mesh`) | any HTTPS relay (or manual copy/paste) | none: pairing only |
| Rendering (`src/planet/render.ts`) | main thread, Three.js | none: presentation of committed frames |

## Roles

| Role | Holds state | Votes | Writes | Renders |
| --- | --- | --- | --- | --- |
| PRIMARY_HOST | yes (durable) | yes | proposes ticks, roster and authority changes | optional (`&render=0` to run headless) |
| STANDBY_REPLICA | yes (durable) | yes | no (replays and verifies) | own committed state |
| OBSERVER | no | no | no | frames from the primary |
| TRAINING_WORKER | no | no | no; isolated training only | frames |

**Changing roles:**
- A peer joining "as replica" sends `ADMIT`.
- The primary approves it, either by button or with "auto-admit" enabled on the primary. Approval is never taken from a URL parameter.
- The primary then sends the committed state.
- It changes the roster only after the joiner reports (via `STATUS`) that it durably holds that head in IndexedDB.
- A browser without durable storage can only observe.

## Consistency model

The consensus is a Raft-style protocol, adapted to snapshot replication:
- The world state is replicated as a chain of **heads** `(seq, tick, hash, roster)`.
- Every head is committed by a majority of the voter roster.
- Terms are **authority epochs**.

**Election rules:**
- A voter grants one vote per term. The term and the vote are persisted in IndexedDB *before* the voter replies.
- A vote requires the candidate's accepted head to be at least as recent as the voter's own.
- Pre-vote and leader stickiness stop a partitioned peer from disrupting a healthy majority.
- Eligibility is deterministic and uses only:
  - the peer's id (its rank in the roster);
  - its term;
  - checkpoint freshness;
  - readiness: durable storage, the state held, not quarantined, worker not stalled;
  - connection health.

  FPS plays no part.

**Fencing:**
- Every message carries the term. Messages from an older term are refused.
- A primary that cannot hear a majority within `leaseMs` (2 s) steps down. It also stops proposing.
- After each election, the new primary commits an `authority` head. This head bumps the region authority epochs of the engine (`engine.transfer`), so engine-level writers from older epochs are refused as well.

**Replay check:**
- Each tick is proposed as `(base → next hash)`.
- Replicas replay `engine.advance(base)` in their own worker and compare hashes.
- A mismatch is refused (counted as `replayMismatches`) and repaired by installing the committed full state.
- Replicas never adopt a state just because the primary rendered it.

**Quorum:**
- With 3 voters, any one can fail and the world fails over automatically.
- With 2 voters, losing either one **pauses** the world (health: `paused: no majority (1/2 voters reachable)`) until it returns.
- With 1 voter, the world runs solo with no failover.
- The world never forks: availability is given up first.

**What is replicated:** the complete engine snapshot (`engine.ts` world data: regions, NPC identities, memory and policies, physiology, animals, food and water, vehicles, tick, authority epochs), with its SHA-256. Visual transforms alone are never replicated.

## Always-on host

A browser left open as primary (for example a desktop with `?p2p&render=0`) keeps the world running.

**What the page monitors:**
- the worker pulse (gaps over 1 s mean throttling or suspension);
- main-thread lag;
- time spent hidden;
- storage failures and quota;
- links.

These appear under *Chẩn đoán*. Simulation progress is reported as committed ticks and ticks per second. It is never inferred from wall-clock time.

**What the page does not do:**
- It does **not** assume a browser keeps running while it is in the background, suspended or asleep.
- If the primary stops, a 3-voter world fails over. A 2-voter world pauses.
- Graceful shutdown ("Dừng host") hands authority to a reachable voter before leaving.

## Security model

**Peer identity:**
- A peer id is SHA-256 of its ECDSA P-256 public key, so ids are self-certifying.
- Private keys are non-extractable and stay in IndexedDB.
- A Web Lock makes sure only one tab uses the persistent identity; a second tab gets a temporary one and observes.

**Link authentication:**
- `HELLO` + `PROVE`: each side signs a transcript of the world, both ids, both nonces and both DTLS fingerprints.
- A recorded proof cannot be replayed on another connection.
- A relay cannot splice a connection without breaking the DTLS binding.

**Admission:**
- The invite code is the credential to reach a world's signaling room. Share it privately.
- Becoming a voter needs approval by the primary, and a durable copy of the state confirmed by the joiner.

**Permission separation:**
- Only voters in the committed roster take part in consensus. Messages from anyone else are ignored.
- Observers and training workers have no message that mutates state.
- A peer never becomes a replica unless it asked to.
- Replicas verify every tick by replay, so a primary cannot make them accept an arbitrary state, except by a full install. A full install is accepted only from a roster member in the current term.

**Wire:**
- exact schemas;
- strict per-link sequence numbers (replay and duplicate protection);
- at most 400 messages/s per link, 24 KB per message and 160 KB per transfer;
- hash-checked transfers;
- epoch (term) checks on every consensus message.

**Known limitations:**
- **Observer frames:** an observer holds no state to verify against, so it trusts frames from the peer that claims to be primary among invite holders. A malicious invite holder could show it false frames, but cannot change the world held by the voters.
- **Byzantine voters:** the protocol tolerates crashes and partitions, not Byzantine voters. A malicious *voter* (a member of the roster) is out of scope.

## Limits (explicit)

- **Network paths:**
  - Tested only on one PC: separate Chromium processes and profiles, over loopback ICE host candidates.
  - **Not tested:** LAN devices, the public internet, NAT traversal, TURN, Android, iPhone.
  - Internet use needs STUN and usually TURN, configured under *Mạng*. See `docs/GITHUB_PAGES_P2P_DEPLOYMENT.md`.
- **Signaling:**
  - Needs an HTTPS relay reachable from every browser, or manual offer/answer copy/paste.
  - The bundled relay (`npm run signal`) binds 127.0.0.1 only. A public deployment needs your own HTTPS reverse proxy.
- **Simulation speed:** target 4 ticks/s (`tickMs` 250). Measured 2.6–3.0 ticks/s with 3 voters on one PC (SwiftShader, up to 6 Chromium processes).
- **Not 24/7:** availability is only as good as the browsers left open; no uptime is claimed.
- **Training:** a candidate policy is never deployed into the live world. See `docs/BROWSER_HOST_MIGRATION.md#training`.

See the [Phase 12A.3-H1 verification](PHASE_12A3_H1_REPORT.md) for its browser, deployment and migration evidence.
