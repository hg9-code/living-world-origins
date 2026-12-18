# Humanoid skin and skeleton

The character is approximately 1.8 m from the floor. Blender exports a skinned character with 18 joints. The pelvis roots the spine, neck and head chain. Clavicles branch to upper arm, forearm and hand pairs. Hips branch to thigh, shin and foot pairs.

Body sections are authored procedural meshes with explicit normalized vertex groups. At the elbows, knees and pelvis the neighboring joints share selected rings. The clothes, hair and face are styled geometry. Mesh sections overlap at some joints, so extreme poses can show intersections. Fingers and facial blend shapes are absent. The preview rig is independent of the authoritative NPC body and movement policy.
