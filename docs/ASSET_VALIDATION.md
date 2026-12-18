# Asset verification

`npm run assets:validate` reads each GLB and compares its embedded data with the catalog. It checks container lengths, binary accessor ranges, material and packed image references, index validity, finite UVs, normalized normals, dimensions, decreasing LOD budgets, humanoid joint hierarchy and skin weights, and animated joint channels. The validator uses repository-specific constraints and is not a full implementation of the glTF specification.

Use Chromium with Python Playwright for the production smoke. With preview running, set PREVIEW_URL and run `python scripts/assets/browser.py`. CHROMIUM optionally selects a system executable. SCREENSHOT_DIR enables captures. The smoke loads all high LODs, swaps all three humanoid LODs during animation, toggles inspection overlays and checks WebGL pixels and the narrow layout.

## Recorded verification

Blender 4.3.2 and Node 24.22.3 on Linux generated 16 asset IDs and 48 GLBs. An independent run using the same seed and Blender build produced byte-identical GLBs and catalog. The repository validator rejected a truncated pine file. Khronos glTF Validator reported zero errors and zero warnings across the final library. Blender emits a staging warning about the unparented mesh armature modifier. The final GLBs place the skinned mesh at a root node and the exported joint hierarchy, bind matrices and animation channels passed validation.

The GLBs total 4,541,876 bytes. The highest triangle count is 7,162 for high-detail pine. The humanoid uses 1,492, 972 and 582 triangles at high, medium and low. The Node validation process sampled 76,214,272 bytes RSS after checking all assets. This includes the JavaScript runtime and validator allocations. Browser GPU residency and mobile throughput were not measured.

The project passed typecheck, 157 tests, production build and Dedicated Host CLI smoke for both default and ecology worlds.

[Production Chromium screenshots](assets/procedural-library.webp). The final smoke loaded all 16 high LODs, changed all three humanoid LODs with RUN playing, displayed the skeleton and capsule, and sampled 1,944 WebGL colors.
