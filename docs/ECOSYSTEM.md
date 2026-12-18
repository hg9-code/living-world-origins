# Natural ecosystem specification

[Dedicated-world seasons](#phase-10--dedicated-world-season-model) and the Phase 04 field below describe running simulations. The richer world and plant models in the following specification are design targets.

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

## Phase 10 · Dedicated-world season model

The seed selects the starting phase of a four-season, 2,400-tick cycle. S is offset by two phases. Spring, summer, autumn and winter add 0, +4, 0 and −4 °C. Plants regenerate one unit on ticks divisible by 20, 30, 40 and 60 respectively, always capped at three. Water keeps its 30-tick interval. The cycle follows the committed clock, with no background catch-up. The viewer reports living actors and stocks. Demographic turnover, soil and plant life stages are still absent. Offline browser runs retain their existing resource rules.

## Phase 11 · Ecology extension

[Phase 11](ADVANCED_ECOLOGY.md) adds grazer turnover, a finite recruitment budget, climate-weighted parent selection and physically validated dispersal in new ecology worlds. Soil and plant life stages remain outside this model.
