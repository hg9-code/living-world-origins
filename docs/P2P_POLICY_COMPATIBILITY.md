# Browser authority and policy compatibility

The H1R.3 experiment is a Node CLI. Browser host, standby, snapshot schema, worker protocol, elections and relay behavior retain the H1R.2 runtime. Its opt-in experiment callback only runs when an experiment is explicitly installed in the simulation engine. Browser voters and replicas continue to replay the pinned policy through their existing engine.

Candidate files use separate policy, observation, action and reward identifiers and a checksum, and are bound to the existing pinned Q1 checksum. They are development artifacts. The application does not load candidates into any live world. A future promotion would require held-out success, explicit review and coordinated policy version deployment across all replaying peers.

Physical Ethernet, Wi-Fi and mixed links require physical peers. Follow the [physical validation protocol](LAN_WLAN_PHYSICAL_VALIDATION.md). Same-runner CI can verify fencing, state replication and recovery under controlled faults and is reported separately.
