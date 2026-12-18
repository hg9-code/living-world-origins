# Variation and repeatability

Each child inherits clamp(parent + mutation × (2u − 1), 0, 1) per trait. The model stores mutation in [0,1], default 0.12. At zero, the child copies parental values exactly. This single-parent rule excludes crossover. The deterministic hash sample uses seed, tick, parent and trait ID. See [source](../src/biosphere/population.ts).

A boundary can accumulate probability mass under clamping. Compare multiple seeds and neutral controls before interpreting a change. The test suite checks repeated descendant draws and both bounds.
