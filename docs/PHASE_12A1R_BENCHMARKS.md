# Phase 12A.1R performance observations

The development sample used Linux on an AMD EPYC 9V74 cloud CPU, Node 24 and Chromium with SwiftShader, the LOW_MOBILE profile and a 1200 × 800 viewport. The browser and integration processes shared the machine. The observations below are point samples from the on-screen counters during a single exploratory pass. They are unsuitable as sustained device benchmarks.

| View | Active patches | Draw calls | FPS display |
|---|---:|---:|---:|
| Orbit | 6 | 50 | 3 |
| Regional transition | 6 | 33 | 5 |
| Ground | 9 | 7 | 4 |
| Free-flight near terrain | 9 | 12 | 7 |

An initial standalone Node sample before reducing terrain sampler overhead measured 1,459 ms for the six roots and 174 ms to refine the east face to nine active patches. Terrain total was 13,218 triangles, process RSS 114,757,632 bytes and heap increase 10,226,632 bytes. Those memory values include loader and runtime work. They do not measure GPU memory.

The browser smoke exercises allocations, releases, view transitions and positional change. Desktop GPU, integrated graphics, mobile, physical LAN and long-duration frame timing remain unmeasured.
