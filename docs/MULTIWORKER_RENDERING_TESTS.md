# Multiworker terrain measurements

The existing terrain mesh scheduler benchmarks the main-thread fallback against one and two Node worker threads. The run used two cold repetitions per configuration on the Linux cloud CPU, seed 73, radius 32, ground view, low LOD and zero frame delay. Props placement used the harness's deterministic box-part stand-in. Each repetition starts in a new process.

```sh
for n in 0 1 2; do
  node --expose-gc scripts/bench-terrain.mjs --runs 2 --worlds natural --radii 32 \
    --lods low --views ground --cycles 0 --workers "$n" --props 1 --out "worker$n.json"
done
```

Per-call CPU timings measure the terrain selection loop. End-to-end wall time measures convergence under the harness. Other validation workloads shared the limited CPU during measurement. This is a CPU-side worker comparison with simulated view updates. GPU upload, visual frame rate and mobile hardware measurements require device-specific browser runs.
