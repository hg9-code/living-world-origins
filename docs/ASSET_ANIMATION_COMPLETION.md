# Phase 12A.1R.2-PRE.2 asset audit

The baseline catalog and all three humanoid GLBs shipped IDLE, WALK, RUN, SPRINT, CROUCH, LOOK_AROUND, OBSERVE, REST and RECOVER. The catalog declared exactly these missing entries, now exported on every humanoid LOD.

| Group | Added skeletal clips |
|---|---|
| Ground locomotion | CRAWL, STEP_OVER |
| Jump phases | JUMP_PREPARE, JUMP_TAKEOFF, JUMP_AIRBORNE, JUMP_LANDING, RUNNING_JUMP_APPROACH |
| Climbing and ledges | CLIMB_TREE, CLIMB_ROCK, CLIMB_CLIFF, HANG, PULL_UP, DESCEND |

The pelvis, spine, neck, head, shoulder, arm, hand, leg and foot chains remain the original 18 joints. All 16 IDs and 48 filenames remain available. Environmental GLBs retain their previous bytes. Three humanoid GLBs replace their animations in place. The authored pose keys include compression, arm swing, extension, tuck, bracing, recovery and asymmetric climbing cycles. Pelvis height is a small local pose offset. World movement and support contact belong to the simulation. LOOK_AROUND and OBSERVE scan horizontally and vertically. The viewer can play the OBSERVE head track over a hanging or climbing body pose.

## Viewer

Open `?3D_ASSET_VIEWER` or `?PHASE_12A_ASSET_LIBRARY_DEMO`. Choose the character, a clip and an LOD. Pause or move the timeline slider to compare poses. Playback speed ranges from 0.25× to 1.5×. Switching clips during playback crossfades over 220 ms at 1×. Enable the skeleton or collision overlay for inspection. Select a tree, boulder, cliff or fallen log to inspect candidate contact normals on the surface. Anchor arrows use cyan for hands, yellow for feet and orange for other candidates. High LOD is the anchor reference, while lower LODs can simplify the surface.

## Metadata and test scope

Tree metadata includes handhold, foot, branch and observation candidates. Boulders and cliffs include hand, foot and ledge candidates. Logs include step-over and vault candidates and retain their obstacle proxy. Each candidate is snapped to the triangulated high mesh by Blender. The Node validator checks the candidate within 25 mm of a triangle in the exported GLB, checks unit normals and compares distance from a nominal limb origin with the permitted reach. Pose validation derives reach from the actual exported shoulder-to-wrist or hip-to-ankle bone chains. These checks do not prove executable contact, load-bearing support, route clearance or IK feasibility.

All three LODs are replayed by Three.js in a headless numeric check. The script samples every clip and twelve transitions, checks finite vertices and transforms, verifies unit joint scale and matching joint matrices across LODs, and bounds deformation along mesh edges. It reports compressed and stretched edges, without assuming that numerical bounds prove a seamless character. The meshes retain overlapping articulated sections. There is no foot locking, finger grasp, skin collision test or fully contact-correct pose solver.

Run `npm run assets:generate` and `npm run assets:validate` to validate the catalog and export. Use `npm run assets:poses` for skeleton, reach, sample deformation and transition checks. With a Vite production preview and Python Playwright, set PREVIEW_URL and run `python scripts/assets/browser-motion.py` for visual evidence.

## Local performance and checks

| LOD | Humanoid GLB bytes | Headless load without textures | Keyframe arrays |
|---|---:|---:|---:|
| High | 608,124 | 50.1 ms | 282,752 bytes |
| Medium | 577,756 | 30.3 ms | 282,752 bytes |
| Low | 555,132 | 31.3 ms | 282,752 bytes |

These are single Node 24 software samples. Keyframe bytes count loaded track arrays and exclude renderer and texture overhead. The 48 GLBs total 5,544,632 bytes. The validator found 110 surface candidates. Khronos glTF Validator reported zero errors and zero warnings. Typecheck, 157 automated tests and production build passed. The headless pose test sampled 382 frames per LOD. Ratios relative to rest edge lengths ranged from 0.155 to 1.565 in the high LOD, 0.155 to 1.571 in medium, and 0.324 to 1.559 in low. The compression is a known limitation in extreme poses. No mobile GPU measurements were made.

## Chromium evidence

[Motion contact sheet](assets/humanoid-motion.webp) and [candidate anchors](assets/interaction-anchors.webp) were captured from the final production viewer. The browser test checked 22 selectable clips, 17 distinct scrubbed renders, pause, speed selection, a crossfade, a hanging observation overlay and all three humanoid LODs. High LOD selection took 232 ms to ready and an active RUN sample delivered 11.1 requestAnimationFrame callbacks per second in Linux Chromium with SwiftShader. These are isolated samples rather than GPU throughput guarantees. Visual evidence is still frames. The headless host startup check passed in both default and ecology modes.
