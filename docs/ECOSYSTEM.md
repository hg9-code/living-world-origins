# Natural ecosystem specification

## World
Procedural multi-biome terrain with height, soil moisture, sunlight, weather, temperature, water uptake, plant growth/reproduction, species competition and respawn. Start with one glade/stream for evaluation. Define units explicitly (metres, seconds, normalized physiology only when marked).

## Plants
Hidden ground truth: species, edible plant parts, nutritional content, hydration, toxins, abundance, stage, regrowth time. Ground truth controls physiology but cannot leak through a privileged policy DTO. Plant can be non-edible and toxic; human NPC cannot infer from species ID unless learnt.

## Humanoid diet and conduct
Only plant parts may be consumed. No hunting, animal-derived nutrition, deliberate lethal assault or harm as survival tactic. Accept defensive retreat, warning, shielding, avoidance. Prevent intentional lethal action at mechanics layer, log violations. The animal ecosystem's feeding rules are a separate design decision; start herbivorous species.

## Sensory ecology
Flight/warning noises, footsteps, obstruction, cover, weather-driven perceptual variation; no omniscient mini-map. Physiology feedback can occur with delay. Explicitly model safety of the experiment and avoid forcing repeated lethal learning episodes.

## Integrity checks
Conservation-ish resource budgets, snapshots reproduce plant regrowth with same seed and ticks, inaccessible plants cannot influence policy observation, no negative resources, deterministic weather seeds for testing, fixed timestep outside renderer.

## Phase 04
[Finite field resources](WILDLIFE_SIMULATION.md) now support competition,
shared consumption, independent replenishment and scripted deer and hares.
Atmospheric variation is limited to seed-specific ambient temperature.
