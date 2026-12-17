# Replication and transport

Phase 06 hands REGION packets to the planet handler. The outer envelope checks protocol, schema, session, sender, sequence, size and rate. The inner envelope binds world, face F, epoch, tick, operation, event UUID and JSON body using SHA-256. A digest detects corruption and does not authenticate a person. Keep invitations private.

Interest is fixed to the selected face for this session. Full public views arrive at pairing, epoch changes, recovery, explicit resync and every 30 ticks. Intermediate deltas replace ambient, stock and public poses and visible actions. Missing bases request a snapshot. Older epochs, regressing ticks and conflicting equal revisions are refused. Only a consenting worker receives private handoff and simulation records. A viewer sees a frozen last public view on loss.

Reliable ordered data channels throttle around 32 KiB and resume at 16 KiB with a 48-message send queue. RegionLink caps pending sends at eight, one authority request at a time and inner bodies below 9,600 characters. It skips disposable updates under pressure, marks lag over eight ticks degraded and sends catch-up snapshots. Overflow closes the link. ACK delay measures a round trip, including validation. Public replication does not provide a backup capable of promotion.
