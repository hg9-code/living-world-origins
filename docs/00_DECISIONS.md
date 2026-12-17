# Decisions and explicit trade-offs

**Locked product choices**
- Natural ecosystem (forest, grassland, river, rock, cave), no city.
- Humanoid foragers and wildlife; humanoids must eat only plants.
- Humanoid defence is non-lethal: retreat, cover, evasion, warning and de-escalation. No deliberate harm/kill.
- Innate locomotion/reflex/sensation/physiology; no preloaded geographic, nutritional or social knowledge.
- Individual learning, observational learning, and optional bounded shared skill policies, with private personal memory.
- Distributed peer-assisted experience collection and training over the game's lifetime; preserve offline single-player.
- Browser-first GitHub Pages, low-end CPU/iGPU and phone support, adaptive visuals and capped training load.
- Photorealism is visual direction, not a guarantee at low settings; real licensed assets are a later milestone.

**Boundary decisions**
- Initial milestone: runnable low-complexity 3D forest + explicit interfaces, no untrained policy falsely called RL.
- Phase 2 creates a separate small partially observable training sandbox before integrating learnt policies into 3D.
- Phase 3 learns foraging; Phase 4 social learning; Phase 5 distributed worker and WebRTC prototypes.
- P2P requires discovery and may require third-party STUN/TURN relays; zero dedicated game-authority backend is not zero infrastructure.
- Region authority, consensus and hostile peer defence come only after local evaluation works.

**Open, not silently assumed**
- Exact animal species and whether non-humanoid carnivory is simulated.
- Consent and privacy settings for sharing training statistics/weights.
- Content licences and asset budget.
- Scale targets, browsers, memory and exact benchmark hardware.
