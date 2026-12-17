# Worker result verification

A local module worker runs the five retained faces while the remote peer runs the selected face. The coordinator inserts the verified proposal at its original index before processing crossings. This keeps actor order deterministic. Training candidates still follow their own validation and promotion rules.

| Mode | Work and assumptions |
| --- | --- |
| REMOTE_VALIDATED (default) | Check every envelope, face, version, actor ordering, bounded memory, body movement, environment and ownership. Recompute every eighth tick and critical transitions. Requires a cooperative peer for unsampled policy and sensory detail. |
| STRICT | Apply the same checks and independently simulate every delegated tick from the committed state. Compare serialized results. Different floating point implementations may fail closed. |
| TRUSTED_LOCAL | Run bundled local workers. Reject remote assignment and remote proposals. Trust the application origin and its static assets. |

Critical transitions include resource actions, interactions, stock changes, regeneration, health changes, reductions in hunger or thirst, survey movement and departures. Entry is determined by the source and validated during migration. The existing safety gate and fixed action vocabulary constrain direct execution. A remote party cannot add a hunting action or invent a consumption result. Rejections stop the remote barrier for explicit recovery. Action selection, ordinary vitals and newly encoded private observations are not fully proven on unsampled ticks. The public deterministic sampling schedule can be predicted. SHA-256 detects corruption only. Choose STRICT and trusted operators where malicious inputs matter.

The panel counts checks, independent replays and failures. Worker time is peer-reported elapsed time, not an authenticated CPU counter. See [measurements](PHASE_08_BENCHMARKS.md).
