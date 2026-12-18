# Terrain contract

The [ecology model](../src/biosphere/terrain.ts) uses 33 × 33 projected cells on each of six faces. Centre directions are normalized cube coordinates. Cardinal neighbours project through the same dominant-axis mapping across seams. Cells are not equal area. The terrain is a controlled fixture with a fixed layout across seeds. Climate and inheritance vary by seed.

A move follows a short great-circle arc. The validator divides its chord at cube seams and grid planes and checks endpoints and each interior interval. A rejected segment moves zero metres. This tests centreline occupancy with a minimum passage-width check. It does not simulate a swept articulated body or friction. The cell grade, clearance and elevation are authored descriptors, independent of decorative mesh resolution.

See [capabilities](NPC_MOVEMENT_CAPABILITIES.md), [water](WATER_TRAVERSABILITY.md), [passes](MOUNTAIN_NAVIGATION.md) and [hazards](ENVIRONMENTAL_HAZARDS.md). The optional ecology globe projects the same classifications. The original browser planet retains its own terrain and controlled circuit.
