# Procedural actors

All new meshes and motion are original procedural TypeScript using Three.js primitives. No external character, texture or motion-capture license is required. The body uses a shared sphere mesh with coloured torso, head, pelvis, articulated arms and legs. Higher tiers add lower limbs, footwear, hair and a small pack. Deer use a separate quadruped silhouette.

Public replicas include the visible action. The controller maps stop to idle breathing, move to distance-driven walking or a faster scout gait, retreat to walking, left/right to turning, interact to observation, rest to a lowered pose, consume to eating and drink to a raised hand. The fast gait is illustrative. It adds no new motor action. No body animation writes back to the authoritative frame, age or distance.

Up follows the radial or sampled slope frame. The follow view projects the selected marker to the displayed triangle with a contact shadow. Low mobile simplifies joints. Tick sampling and sharp slope changes can still produce foot sliding. This is stylized motion without full inverse kinematics or photorealistic assets.
