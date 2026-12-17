# Distributed lifelong learning design (future phases)

## Separate planes
- Simulation plane: authoritative region updates, event log, state snapshots.
- Experience plane: local observation/action/reward transitions with explicit schema, privacy caps and consent.
- Compute plane: local CPU/WASM/WebGPU or worker-based training when allowed; capped runtime and battery use.
- Model plane: hashed artifacts, candidate validation, human-configured promotion, versioned rollout and rollback.

## Device scheduling
Training is opt-in / adjustable. On low-end phone default to inference and local experience only. Pause on low FPS, hidden tab, low battery when visible, thermal throttling signals if available; browser may not expose all signals. Peers declare *claimed* capability, but scheduler measures real observed throughput; never trust a remote claim blindly.

## Proposed protocol envelopes
Common fields: protocolVersion, messageId, senderNonce, worldId, regionId, simulationTick, payloadType, byteLength, sha256, timestamp. Payload types: HELLO, CAPABILITIES, EXP_SAMPLE, TRAIN_JOB, CANDIDATE_MODEL, EVAL_REPORT, CHECKPOINT, LEASE_PROPOSAL. Add replay protection, size limits, schema validation, timeouts, and audit trail before accepting data.

## Safe aggregation
Start with isolated two-tab/local simulation and one learner. Do not average heterogeneous RL updates blindly: data is non-IID and stale/off-policy. Prefer trainer/evaluator roles, offline candidate aggregation only after compatibility and held-out tests. Reject untrusted peer executable binaries. Send model weights in inert formats, not arbitrary JS; checkpoint hashes alone cannot establish peer honesty.

## Networking realism
GitHub Pages hosts static client only. WebRTC browsers need exchanged offers/answers; across NAT often STUN and potentially TURN. Initial prototype may use manual copy-paste signaling; that supports demos but not seamless global discovery. Never claim a completely infrastructure-free multi-peer product.

## Consistency
A mutable region has at most one actively authorized lease per term in the intended model. Peers replicate snapshots/load-bearing events, detect forks, and cannot silently resolve conflicting valid histories. Merging arbitrary NPC memories is forbidden. Offline peers cannot keep an authoritative global simulation alive.

## Definition of done for distributed MVP
Two independent browser clients connect, exchange schema-validated small messages, demonstrate a capped training job, compare candidate against fixed evaluation scenes, accept only valid versions, recover from peer exit, and measure bandwidth/CPU/FPS.

## Phase 05 local boundary
See [local contracts and remaining trust boundaries](DISTRIBUTED_PREPARATION.md).
All worker messages stay on one device. External jobs remain unsupported.

## Phase 06 implementation
[Remote continuation](PEER_TRAINING.md) uses a manually paired helper,
one pinned Q1 base, independent reproduction and opt-in checkpoint
replication. See [protocol](WEBRTC_PROTOCOL.md), [security](PEER_SECURITY.md)
and [measurements](DISTRIBUTED_BENCHMARKS.md). The earlier proposal for
leases, discovery and aggregation remains future work.

## Region computation

[Planet leases](REGION_AUTHORITY.md) grant simulation rights only. The session worker verifies the pinned Q1 artifact locally. Accepting training in the peer lab grants no permission to receive NPC records. A region lease neither promotes weights nor contributes experience to any trainer.

## Phase 09
Personal estimates travel with their actor. They never enter the shared model registry or gradient exchange. Use matching builds for planet workers. The planet wire permits 49,152 bytes to carry private region jobs. Only region results and entity or authority transfer requests allow bodies up to 39,999 characters. Public projections retain the old body cap. Cognitive proposals always replay, even in sampled verification mode. Trusted operators can inspect assigned records. WebRTC does not provide confidential computing.
