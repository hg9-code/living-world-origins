# Original GLB asset library

Open `?PHASE_12A_ASSET_LIBRARY_DEMO` or `?3D_ASSET_VIEWER` on the local Vite site. Select an asset, orbit with pointer drag and zoom with the wheel. The inspector changes lighting and LOD, plays available clips, and toggles wireframe, skeleton and collision overlays. The latter two controls are enabled where data exists.

The checked-in library lives in `public/assets/origins`. Production Vite serves it under the configured base path. The preview loads one selected GLB rather than bundling the whole library into JavaScript. Switching releases the previous scene's geometry, material, texture and skeleton resources. The simulation has no dependency on the viewer or Blender.

- [Model generation](PROCEDURAL_MODEL_GENERATION.md)
- [Export and reproduction](GLTF_EXPORT_PIPELINE.md)
- [Rig](HUMANOID_RIGGING.md) and [animations](NPC_ANIMATION_LIBRARY.md)
- [Metadata](ASSET_METADATA.md) and [validation](ASSET_VALIDATION.md)

The forms are stylized procedural assets. Branch and foliage structures, layered irregular stone, plant stems and leaves, and the skinned humanoid are actual geometry. Photorealistic scanned detail, cloth deformation, terrain placement and collision integration are outside this library.

See the [expanded animation and anchor validation](ASSET_ANIMATION_COMPLETION.md) for the current 22-clip library.
