# River fixture

On E, x = 3 is the river. A bridge occupies y = −6. At y = 2 a ford is open while tick modulo 120 is below 75. Its flooded profile is deep channel. The [bounded planner](SURVIVAL_AWARE_PATHFINDING.md) discovers these cells through the same local sensor as land.

To reproduce, start Nova toward (6,0) at tick zero. The first successful corridor passes through (3,2). The regression starting at (2,2) plans at tick 74, waits when the ford closes at 75 and replans at 76. A partial route is no guarantee of reaching a bridge beyond observed range.
