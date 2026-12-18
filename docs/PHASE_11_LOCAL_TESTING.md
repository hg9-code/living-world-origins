# Run the ecology lab

Use Node 24, npm and a complete checkout. From the project root run these commands individually.

```sh
npm ci
npm run typecheck
npm run test
npm run build
npm run dev
```

Open the printed local URL with `?PHASE_11_ECOSYSTEM_DEMO`. The two-dimensional map shows the selected actor's current cube face. Select Nova and press **Chạy** to follow the ford trip. Click west of the cliffs to request a pass or click the ocean to see rejection. **+1 tick** advances one decision. **Thử 60 tick** advances a controlled interval. **Lưu** saves to local IndexedDB. Reload, press **Khôi phục** and compare tick, goals and stocks. **Tạo lại** resets the live scenario without erasing the save. Use the same origin. Local saves are private and separate from host authority.

## Dedicated world

Create a fresh world and leave that terminal running. Issue the remaining commands in a second terminal under the same OS account.

```sh
npm run sim:host -- start --model ecology --dir runs/eco11 --port 8790
npm run sim:host -- status --port 8790
npm run sim:host -- pause --port 8790
npm run sim:host -- save --port 8790
npm run check:world -- runs/eco11/transfer.json
npm run sim:host -- stop --port 8790
```

After exit run `npm run sim:host -- restore --dir runs/eco11 --port 8790` and in another terminal `npm run sim:host -- resume --port 8790`. Use `?host` for the read-only Three.js projection. The checker validates a raw snapshot and digest. Ownership still requires the bound vault. Use `--model ecology` only at creation. For coordinated operation append that option only to the initial coordinator command in the [TLS runbook](DEDICATED_HOST_MIGRATION.md). Keep all seats on the same revision. Do not copy a live journal.

## Reproduction

- `npm run headless` runs the legacy finite sandbox. `npm run eval:ecology` and `npm run eval:terrain` run the new headless studies.
- `npm run test:ecology-soak` checks two seasonal cycles. `npm run benchmark:ecology -- 20` accepts multiples of five through 500 across replicas.
- Run `npm run test:host` with OpenSSL, then `npm run test:ecology-host` separately. Both use the same local ports.
- For browser automation use Python with Playwright and its Chromium runtime. Start `npm run preview`, then run `python scripts/check-ecology.py`. PREVIEW_URL overrides the default http://localhost:4173/ and needs a trailing slash.

The browser map is a debug projection. Private routes and rejected cells stay out of public host frames. See [measurements and gaps](PHASE_11_BENCHMARKS.md).

For the available host flags and troubleshooting an old checkout that rejects `--model`, see [CLI help and model selection](HOST_AUTHORITY.md#cli-help-and-model-selection).
