# Phase 11 ecology field guide

Open the [local lab](PHASE_11_LOCAL_TESTING.md) or create a dedicated world with the ecology model. Both use the [host engine](../src/host/engine.ts) and the existing spherical simulator. A tick reads prior borders, renews stock, rotates actor order, applies safe actions, checks region fences, processes turnover, migrates once and seals the world. The coordinator independently repeats that sequence.

The optional life v1 field extends world v1. It stores counters, genomes, journeys, recent cohorts and model parameters. [Validation](../src/biosphere/check.ts) checks identity coverage, count conservation, schema, bounds and memory sizes. A missing life field selects the old rules. Keep all participants on the same revision. Legacy code cannot read ecology extensions. Never edit a committed journal to switch modes.

- [Population and stocks](POPULATION_DYNAMICS.md) · [Habitat](HABITAT_SUITABILITY.md) · [Niches](ECOLOGICAL_NICHES.md)
- [Traits](HERITABLE_TRAITS.md) · [Variation](GENETIC_VARIATION.md) · [Generation history](GENERATIONAL_EVOLUTION.md)
- [Selection](NATURAL_SELECTION.md) · [Drift](GENETIC_DRIFT.md) · [Diversity](BIODIVERSITY.md) · [Culture](CULTURAL_VS_GENETIC_EVOLUTION.md)
- [Terrain](TERRAIN_TRAVERSABILITY.md) · [Navigation trials](PLANET_NAVIGATION_EVALUATION.md) · [Performance](PHASE_11_BENCHMARKS.md)

These are discrete toy models. There is no molecular biology, physical fluid solver, population equilibrium guarantee or open-ended evolutionary claim.
