# Multiworker terrain measurements

The existing terrain mesh scheduler benchmarks the main-thread fallback against one and two Node worker threads. The run used two cold repetitions per configuration on the Linux cloud CPU, seed 73, radius 32, ground view, low LOD and zero frame delay. Props placement used the harness's deterministic box-part stand-in. Each repetition starts in a new process.

```sh
for n in 0 1 2; do
  node --expose-gc scripts/bench-terrain.mjs --runs 2 --worlds natural --radii 32 \
    --lods low --views ground --cycles 0 --workers "$n" --props 1 --out "worker$n.json"
done
```

Per-call CPU timings measure the terrain selection loop. End-to-end wall time measures convergence under the harness. Other validation workloads shared the limited CPU during measurement. This is a CPU-side worker comparison with simulated view updates. GPU upload, visual frame rate and mobile hardware measurements require device-specific browser runs.

| Terrain workers | Median select call (ms, two runs) | Ground convergence (s, two runs) | Props instances |
| --- | --- | --- | --- |
| 0 | 29.35 · 14.08 | 6.53 · 3.90 | 1,663 · 1,663 |
| 1 | 0.50 · 0.53 | 9.11 · 16.12 | 1,663 · 1,572 |
| 2 | 0.60 · 0.54 | 12.88 · 12.05 | 1,663 · 1,663 |

The workers reduced main-thread select time while increasing convergence time in these runs. One run returned fewer prop instances, so the sample does not establish equivalent terrain population for every repetition. All worker runs reported zero scheduler failures. Neither worker count is established as the default for all devices.

[Raw CPU measurements](performance/h1/terrain-cpu.json)
