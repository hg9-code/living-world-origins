# Two-browser peer lab

Open `?peers` from the home screen. Only this route creates a peer connection, and only after a signaling action. The existing glade, NPC and ecosystem demos run independently. A client can also run Local 32 without pairing.

The offerer coordinates one session with one answering helper. The coordinator can start a Phase 05 LiveSession, with an authoritative simulation worker and a separate inference worker. The small canvas renders the local habitat. The helper has no world mutation API. A peer can run one additional training worker. The worker executes shipped code and receives the bundled checkpoint and numerical limits. It never receives signaling text. The main thread orchestrates the channel, budgets and dashboard.

- network.ts owns RTCPeerConnection, ICE, a reliable data channel and bounded queues.
- wire.ts validates packets and reassembles chunks. [Protocol](WEBRTC_PROTOCOL.md)
- session.ts handles consent, assignment, cancellation, verification and explicit storage.
- jobs.ts connects the Phase 05 training, review and replay contracts. [Training](PEER_TRAINING.md)
- page.ts displays diagnostics and activity. Local peer IDs are random per connection.

Only the coordinator can contribute habitat samples in this prototype. The helper can validate them and return training results on a separate reproducible workload. There is no shared world clock, region handoff, automatic discovery, failover election or consensus. Closing the coordinator ends the experiment. Future region work needs explicit authority terms, fork detection, durable event history and a transfer protocol. [Security boundaries](PEER_SECURITY.md)
