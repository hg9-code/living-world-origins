# Asset metadata contract

`public/assets/origins/catalog.json` records versioned stable IDs, category, source, license, seed, material names, preferred dimensions and animation lists. Each LOD entry has a relative filename, dimensions, triangle count and bytes. Coordinates are asset-local metres in glTF Y-up space.

Collision is absent for decorative meshes. Capsules use two centreline endpoints and a radius. A bounds proxy uses the model's rest AABB and a padding value. These describe preview shapes only. Shoots, berries and climbable assets can include candidate interaction anchors. The simulation must validate those independently before use, including food identity, accessibility and clearance.

The generated models and textures are original to this generator and dedicated under CC0-1.0. No third-party model or texture files are included. See the [CC0 legal code](https://creativecommons.org/publicdomain/zero/1.0/legalcode).
