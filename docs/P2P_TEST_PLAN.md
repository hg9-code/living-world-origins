# Two-client acceptance test

Run [production preview](LOCAL_PC_DEPLOYMENT.md). Use two separate browser profiles or a normal and a private window. Keep both visible. Same-origin tabs in a single profile normally share storage.

1. Open http://localhost:4173/?peers in A and B. In A, run **Local 32** and wait for Updates.
2. In A choose **Create offer**, wait for Offer ready, then **Copy**. Paste into B and choose **Answer**. Copy B's full answer into A and click **Finish pairing**. Both must show open and one peer. If clipboard access is blocked, select all text in the field and copy manually.
3. Before permission, A's **Remote 32** must require a willing helper. In B enable **Accept training requests**. This control is available only on the answering helper after pairing and capability exchange. B shows **local training enabled** and A shows **remote training enabled**. If the session closes, pair again and grant fresh permission. In A wait for remote training enabled and run **Remote 32**. Expect progress, candidate transfer and independent validation. The pinned short experiment fails the performance gate. **Save passing candidate** must refuse it.
4. Choose **Offer Q1** in A and **Request Q1** in B. After Replica verified, choose **Save replica**. Confirm readback. On A start the habitat. Enable samples on both clients. After a few decisions choose **Send samples** in A and check B's validated count. Run Local 32 with the canvas active.
5. More than two seconds after the last accepted request, run **Remote 256**. Reload B immediately on acceptance. Check interruption on A, local replica availability in B and unchanged storage in A. Pair with a new offer, re-enable B's permission and choose **Retry** in A. Wait for verification. Start another job and **Cancel** it. Check B stopped and disconnect.
6. To test transfer failure manually, disconnect during a larger transfer, reconnect and re-offer. A partial buffer cannot be saved. Automated tests also inject truncated, delayed, out-of-order and corrupt chunks.

## Automation

Run `npm run test -- tests/peer.test.ts` or the whole suite with `npm run test`. CI uses bounded local tests. For real WebRTC, leave preview running. With Python 3.12 and pip in a separate environment, run the following in a second terminal. Substitute python3 or py for python as appropriate.

```sh
python -m pip install playwright==1.62.0
python -m playwright install chromium --only-shell
python scripts/check-peers.py
python scripts/check-browser.py
```

The first script opens two independent Chromium contexts and exchanges actual gathered SDP through the UI. The second checks ecosystem worker controls and corrupts only a disposable profile's checkpoint to exercise fallback. PREVIEW_URL defaults to http://localhost:4173/ and accepts a trailing-slash Pages subpath. CHROMIUM optionally selects an installed executable. Inspect stdout for timings and PASS. If ICE is unavailable, check browser policy. A passing mock test cannot establish connectivity. Use [the LAN procedure](LOCAL_NETWORK_TESTING.md) for a separate physical-device check.
