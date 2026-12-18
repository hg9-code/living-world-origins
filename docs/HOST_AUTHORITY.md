# Phase 10 · Authority and checkpoints

Use Node 24, a local disk with SQLite file locks and a complete `npm ci` installation. The Node process loads TypeScript using Vite's module loader and closes that loader. The simulation runs without a browser, DOM, Three.js rendering or a GPU. It does not run from the static Pages bundle.

## Solo operation

From the repository root in CMD, PowerShell or a Linux terminal, run the first line and use another terminal for commands two through five. Wait for exit before the last line.

```sh
npm run sim:host -- start --port 8790 --dir runs/solo
npm run sim:host -- status --port 8790
npm run sim:host -- pause --port 8790
npm run sim:host -- save --port 8790
npm run sim:host -- stop --port 8790
npm run sim:host -- restore --port 8790 --dir runs/solo
```

Use `npm run sim:host -- resume --port 8790` to unpause. Bare `npm run sim:host` starts or resumes runs/host-8790. Start may create a world. Restore requires a committed head. Optional `--seed 73` sets the creation seed. `--ms 250` sets the requested interval, allowed range 25–1000 ms. Busy intervals are skipped. The clock does not advance over downtime.

The CLI discovers a random per-boot control credential in the same OS user's authority directory by port. Keep HOST_VAULT identical in both terminals. Only loopback requests with the correct Host, token and no Origin may control a process. Stop drains prior work, writes a final record, closes the store and returns its sequence and world hash. A witness has no snapshot. SIGINT and SIGTERM use the same finalization. A crash relies on the last fully committed transaction. The member receipt identifies local state. Check coordinator status for cluster authority.

## Recovery boundary

HOST_VAULT defaults to living-world-origins/authority under LOCALAPPDATA, XDG_STATE_HOME or ~/.local/state, in that order. Use a private local path outside the world directory and any web root. Preserve permissions, including Windows ACLs. The key is the SHA-256 of the canonical world directory. A second lock in this vault guards against renaming a live directory. The scope distinguishes solo, ordered coordinator membership and individual replicas. Do not copy the vault, run duplicate arbiters or snapshot and clone the whole machine. Local software cannot fence two independent copies of every trust anchor. Cross-PC ownership requires the [coordinated path](DEDICATED_HOST_MIGRATION.md).

One SQLite transaction uses ATTACH, rollback journals and FULL synchronization to persist the latest format-2 record in a separate database alongside a rolling three-record journal. The vault retains the latest payload and expected digest. Startup verifies the exact sequence and digest, then the inner world checksum, schema and private memories. It tries primary, mirror, then vault payload. A stale local row cannot override the vault. A missing binding with existing records, incompatible scope, newer unmatched journal, loss of all current payloads or failure to open a damaged SQLite file stops recovery. Preserve evidence and investigate. There is no automatic rollback. Same-disk redundancy does not protect against loss of the device.

A world remains bound even if the primary directory is deleted. Do not recycle paths for unrelated worlds. Save writes a private transfer.json. To verify an exact export during a solo restart add `--import runs/solo/transfer.json` to restore. This checks the supplied snapshot against the existing committed head. It cannot initialize an empty authority directory. An older revision, even at the same tick, is refused. For an independent copy use a new empty directory and one of these alternatives.

```sh
npm run sim:host -- fork --import runs/solo/transfer.json --dir runs/copy --port 8795
npm run sim:host -- fork --from runs/old-world --dir runs/recovered --port 8796
```

The second command reads a stopped legacy journal in read-only mode. Both create a paused world with a new session and owners, preserving the validated tick, actors and memories. Pre-correction journals cannot automatically claim their old identities. Transfer files contain private data and are checksummed, not signed. Accept files only from trusted sources.

## CLI help and model selection

Run `npm run sim:host -- --help` for available commands, options and defaults. The npm script invokes `node scripts/host/main.mjs` directly. Put host arguments after npm's `--` separator.

Bare `npm run sim:host` starts the solo host on 127.0.0.1:8790 and opens `runs/host-8790`. A fresh directory creates a legacy world by default. To create a Phase 11 ecology world, use `npm run sim:host -- start --model ecology --dir runs/eco11`. A new coordinator can also select ecology. Replicas receive the committed model from the coordinator. Restart or restore an existing world without the flag so its checkpoint selects the model.

World rules (Phase 12A.1R.2) are selected when a solo or coordinator world is created:

- `--world legacy|compatible|natural` picks the geography and the terrain and collision rules;
- `--radius 32|128|512` picks the planet radius.

Without either flag the host creates the legacy version 1 world as before. An existing world refuses both flags. To change its rules, export its checkpoint, then run `npm run world:migrate -- --import <transfer.json> --out <new.json> --model natural`. Start the result in a new directory with `fork --import`. See [authority migration](PHASE_12A1R2_AUTHORITY_MIGRATION.md).

If you see `ERR_PARSE_ARGS_UNKNOWN_OPTION` for `--model`, check the checkout that supplied `scripts/host/main.mjs`. Its Phase 10 version predates the ecology flag. Update to the Phase 11 revision to create an ecology world. Check the command echoed by npm to see whether a launcher or arguments after `--` supplied the flag.

For regression coverage on Node 24, run `npm run test:host-cli` with local port 8790 free. It starts isolated default and ecology worlds, checks tick progression and issues authenticated stop commands. The host computes steps in its Node process. Browser workers are outside this startup path.
