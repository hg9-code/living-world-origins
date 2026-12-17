# Production preview

After [installation](LOCAL_PC_SETUP.md), use a terminal at the project root.

```sh
npm run build
npm run preview -- --port 4173 --strictPort
```

Open http://localhost:4173/ and http://localhost:4173/?peers. Serve dist over HTTP on loopback or HTTPS. Opening index.html from disk breaks module loading. Preview is a local check and should not be exposed as a public production server.

1. In developer tools, inspect Console and Network. Confirm the page, assets, worker bundle and models/q1.json return successfully. Clear a stale tab after rebuilding.
2. Open `?ecosystem`. Expand CPU · Workers. Pause the scene if the frame guard is active. Start, Pause, Save, Stop, Load and Resume. Inspect Application or Storage → IndexedDB → origins-local-v1 → versions. The candidate must resume at the saved episode.
3. In `?peers`, check Diagnostics, run Local 32 and follow the [pairing procedure](P2P_TEST_PLAN.md). Export activity records recent local events. Avoid sharing raw network traces.
4. Disconnect, close both clients and press Ctrl+C in the terminal. Local saves persist unless the browser clears them.

The Pages workflow sets GITHUB_REPOSITORY and builds /living-world-origins/ paths. Reproduce in a separate terminal by setting `export GITHUB_REPOSITORY=hg9-code/living-world-origins` or `$env:GITHUB_REPOSITORY='hg9-code/living-world-origins'` before both commands. Use http://localhost:4173/living-world-origins/?peers and set PREVIEW_URL to the same prefix including the trailing slash without the query for automation. Deployment runs on main. Pages hosts static files only. Local gameplay works without peers or internet after installation and local serving. No service worker guarantees offline refresh of a hosted site.

For Phase 07 open the preview prefix with `?planet`. Follow [local and LAN tests](PHASE_07_LOCAL_TESTING.md) and check [reference measurements](PHASE_07_BENCHMARKS.md). The default scene remains available at the same prefix without a query.
