# Three-seat coordinator elections

Opt in using [the deployment guide](PHASE_08_LOCAL_DEPLOYMENT.md). Ordinary offline and manual sessions keep their original single coordinator. A worker or public viewer never becomes a voting member merely by connecting.

This design uses a trusted single SQLite-backed arbitration service. Three configured distinct keys identify seats. Their ordered hash pins membership to one ledger. Each client generates a boot UUID. While its heartbeat is fresh a second process cannot reuse that seat. Voters poll every 650 ms while visible and acknowledge the proposed candidate and term on a subsequent poll. A deterministic candidate is chosen from active seats when a nomination is needed. The service records one candidate per term and counts distinct matching votes from live seats. Two votes are required. No timeout alone grants leadership.

A transaction serializes heartbeat changes, votes and writes. Each write checks the authenticated seat, boot, current term, two live members, snapshot digest, world ID and next revision. There is one accepted writer at a time even if a disconnected tab still shows stale leadership. The browser independently checks snapshot schema and planet parameters. Membership assumes trusted participants and an honest service. The service does not execute NPCs or verify simulations. It stores private snapshots and must be protected accordingly.

This is centrally arbitrated majority voting. The arbiter, storage and clock are shared dependencies. Running independent copies with separate ledgers would void the safety guarantee. No Byzantine protection, automatic membership reconfiguration or continuous availability is claimed.
