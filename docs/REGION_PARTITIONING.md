# Region data

[Six spherical faces](SPHERICAL_REGION_PARTITIONING.md) replace the rectangular grid for the planet. Each Region stores its face, radius, seed, tick, epoch, owner, ambient temperature, two fixed resource patches and actors. Snapshot version and revision belong to the enclosing planet. Local stock regenerates by one every 30 ticks up to three. Actors resolve in stable array order. A right-turning scripted grazer can consume the same vegetation as Fern. Climate colours are distinct from the edible and drinkable simulation patches.

The previous tick supplies adjacent patches within 12 metres of non-test actors. Consumption requires a local, stocked patch within one metre and an allowed action. The patches are sufficiently far inside their home cells that border actors cannot reach across ownership. Moving resources or distributed actor collisions would require a new conflict protocol. Ambient variation is deterministic. Mesh triangles never decide ownership.
