# Spherical world

Meridian uses one authoritative sphere centred at zero. Open `?SPHERICAL_PLANET_DEMO&radius=32&seed=73`. Radius is in metres from 10 to 10,000,000. Seed is an unsigned 32-bit integer. Use the same settings on all peers. Positions are radial directions with the radius and sampled displacement supplied by the world. The planet has no outer edge.

The deterministic continuous height field samples the global unit direction. Ridges, a river band and a lake depression feed elevation and biome classification, with ocean, river, lake, valley, grassland, mountain, tundra and forest colours. Latitude determines climate bands. A single displaced icosahedral mesh avoids cracks between independently owned cells. Surface sampling accepts a roughness switch for ideal versus elevated positions. Height scales with radius. This is illustrative terrain with no fluid simulation.

Rendering normalizes distances by radius, uses stylized marker bodies and bounds the selected trail to 242 samples. Fern and deer use a finite-difference slope frame. The controlled orbit uses radial up and a visual terrain offset. Foot contact approximates continuous height on a faceted mesh. No articulated foot IK or free-fall physics is simulated. A paused or delayed replica holds its last frame. Only committed poses are shown.

See [coordinates](PLANET_COORDINATES.md), [navigation](SPHERICAL_NAVIGATION.md), [regions](SPHERICAL_REGION_PARTITIONING.md) and [the circuit test](PLANET_CIRCUMNAVIGATION_TEST.md).
