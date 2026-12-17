# Rendering Meridian

One radius-normalized icosahedral surface samples the seeded geometry for all regions. Continuous height modulates interpolated biome colours. A deterministic instanced conifer mesh samples forest sites. Trees, fog, atmospheric shell, sun, hemispheric fill and optional shadows are visual only. Selecting a different quality changes mesh resolution and tree sampling without changing the height function or sensor range.

| Preset | Detail | Forest candidate sites | Pixel ratio | Tick pacing ms | Shadow map |
|---|---:|---:|---:|---:|---:|
| LOW_MOBILE | 18 | 320 | 0.72 | 300 | off |
| MID_MOBILE | 26 | 800 | 0.90 | 220 | off |
| DESKTOP_INTEGRATED | 38 | 2200 | 1 | 150 | off |
| DESKTOP_HIGH | 60 | 5400 | 1.4 | 150 | 1024 |

AUTO begins at mid mobile on coarse pointers or integrated otherwise. A first 60-frame average above 33 ms reduces pixel ratio to 0.65. This is a startup heuristic. Choose a manual setting in New session settings before pairing. Pacing limits coordinator work and replication frequency per second. Fixed simulation increments are identical. Viewers request no leases. Choosing a mobile profile alone does not grant compute consent.

Three.js performs frustum culling. Bodies reuse materials and geometry. No external texture atlas, streamed terrain tiles or adaptive region subdivision is used. Distant regions are part of the same mesh. Overview skips unchanged frames. Following updates the camera and [body pose](NPC_ANIMATION_SYSTEM.md) and samples mesh contact with a ray on a new selected tick. Frame callback counts can include skipped draws. See [measurements](PHASE_08_BENCHMARKS.md).
