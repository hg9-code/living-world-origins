# Natural11 survival study

```sh
npm run train:survival -- runs/h1r study natural11
npm run train:survival -- runs/h1r eval natural11
```

The same authoritative engine runs forage-2, the pinned Q1 policy and a residual tabular Q learner. Only the selected founder's policy proposal is overridden. Training uses seeds 73 and 11. The assessment reserves seeds 5 and 19. Habitat refusals are written to the report and excluded from evaluated episodes.

Within each held-out seed, all three policies start with the same actor, physiology and terrain. The with-reserve arm uses the real natural11 emergency reserve. The without-reserve arm initializes only the study actor's finite reserve to zero before the first step, preserving the natural11 schema and the rest of the ecosystem. Reserves consumed and real drinks/meals are separate measures. Natural9's original synthetic berry option remains available.

The policy receives local vision, hearing, contact, own physiology, inventory summary and personal recall. Natural resource actions still pass the authoritative validator. The observation excludes reserve bookkeeping, world geometry, exact source locations and Safe Habitat routes. The evaluation records first resource ticks, accepted action counts, blocked movement, loop ticks and elapsed time. A second drink with water recall and a gap after first acquisition is a recall-use proxy; it does not prove return to the identical source.

The pilot uses high-thirst or food-focused starts and varied safe habitats. It does not independently control every requested obstacle, hill or out-of-view resource configuration. The short evaluation window and few held-out seeds limit generalisation. The candidate is kept out of active worlds.
