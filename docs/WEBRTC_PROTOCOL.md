# Manual signaling and protocol 1

The offer and answer are JSON with version, session UUID, type and application SDP. Each side waits up to 12 seconds for ICE gathering and checks for a candidate. The signaling input cap is 32000 characters. Exchange the entire value privately. The browser negotiates an ordered reliable origins-v1 DataChannel over DTLS. No signaling service, STUN or TURN is configured.

The host initiates HELLO and the helper replies before advertising capabilities. Each JSON envelope has protocol and schema 1, session, sender, monotonically increasing seq starting at 1, wall-clock time, kind, UTF-8 payload length and payload. The session, sender and sequence identify a message. The receiver checks the exact fields and calculates length from serialized payload JSON. Local deadlines avoid reliance on synchronized clocks.

| Kinds | Purpose |
| --- | --- |
| HELLO, CAPABILITIES | Pin a role and sender. Advertise the pinned base, Q algorithm, one slot and two consent flags |
| HEARTBEAT, PONG | Echo a timestamp every two seconds for approximate RTT |
| REQUEST, ACCEPT, REJECT, PROGRESS, CANCEL | Manage one UUID job |
| RESULT, EVALUATION, CANDIDATE | Bind update count, model hash and task success report to the job |
| OFFER, GET, CHECKPOINT | Request an explicit replica of approved Q1 |
| EXPERIENCE, CHUNK | Start a sample transfer or append an ordered piece to any transfer |
| ERROR, DISCONNECT | Report a bounded failure category or end a session |

Wire defaults to 12000 bytes per message and 96 incoming packets per second. A lane allows 64 pending inbound handlers and 48 queued outbound packets. Sending pauses at 32768 buffered bytes and resumes at 16384. One inbound transfer at a time carries up to 100000 printable ASCII bytes in chunks of at most 4096 with exact offsets, transfer ID and SHA-256 over the reassembled string. Abort a transfer with Cancel or Disconnect and start again from offset zero. Already submitted bytes cannot be recalled.

Deadlines are 120 seconds for signaling inactivity, 15 seconds for channel inactivity or transfers and 60 seconds per job including verification. Unexpected input, resource overflow or channel loss can close the session. A new offer creates a fresh session. Late results cannot update the active policy.
