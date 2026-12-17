# Rendering and device budgets

Three.js WebGL2 baseline; check capability before scene creation and give accessible fallback. Visual fidelity via licensed glTF/GLB assets (including character rig/animations), PBR textures, daylight/IBL, low-cost shadows, vegetation instancing, LOD, compressed textures. No guarantee of film-quality appearance on mobile.

Renderer interpolates between fixed simulation ticks. Adapt resolution, shadow distance, asset LOD and crowd presentation to measured rolling frame rate, not nonexistent reliable GPU specs. Avoid manipulating authoritative rewards, sensory observations, or physics speed to help FPS.

Measure: frame time median/p95, CPU simulation time, draw calls, geometry/texture memory estimates, active agent count, training duty cycle, mobile thermal/battery behaviour. Document tested device/browser and exact scene; do not fabricate results.

Assets must include author, URI, licence, modification, attribution. Placeholder geometry is labelled in demo at all times. Large assets may need separate hosting; avoid installing unreviewed packages.
