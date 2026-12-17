# Asset manifest
No third-party assets bundled. Initial environment uses explicit primitive placeholders. Codex must populate licence/provenance entries before adding external character/environment assets.

## Phase 01 glade
Project-authored runtime primitives in src/glade.ts. The explorer, trees,
grass, flowers, river, stones and mountains are geometric placeholders.
No external meshes, textures, fonts, likenesses or audio are redistributed.
Repeated scenery uses instanced geometry. There are no separate LOD assets.
Three.js is an MIT-licensed npm dependency (https://github.com/mrdoob/three.js).

The screenshot in docs/glade.jpg is captured from the Phase 01 production build.

## Phase 03
The viewer reuses the project explorer and adds project-authored Three.js
primitive markers and grass in src/watch.ts. The Q1 JSON file is a local
training artifact from seed 713 at episode 7,500. The validation chart
plots this repository's own three experiment logs. No third-party art.

## Phase 04
The project-authored viewer in src/ecosystem.ts reuses the explorer with
primitive deer, hares, trees, grass, rocks, berries and pools. No external
art. src/social/demo.json contains run-zero S1 tables from local experiments.
The spectator screenshot and comparison chart derive from the project
build and the recorded evaluation data respectively.
