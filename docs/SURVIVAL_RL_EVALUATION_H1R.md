# Natural11 survival study

```sh
npm run train:survival -- runs/h1r study natural11
npm run train:survival -- runs/h1r eval natural11
```

The same authoritative engine runs forage-2, the pinned Q1 policy and a residual tabular Q learner. Only the selected founder's policy proposal is overridden. Training uses seeds 73 and 11. The assessment reserves seeds 5 and 19. Habitat refusals are written to the report and excluded from evaluated episodes.

Within each held-out seed, all three policies start with the same actor, physiology and terrain. The with-reserve arm uses the real natural11 emergency reserve. The without-reserve arm initializes only the study actor's finite reserve to zero before the first step, preserving the natural11 schema and the rest of the ecosystem. Reserves consumed and real drinks/meals are separate measures. Natural9's original synthetic berry option remains available.

The policy receives local vision, hearing, contact, own physiology, inventory summary and personal recall. Natural resource actions still pass the authoritative validator. The observation excludes reserve bookkeeping, world geometry, exact source locations and Safe Habitat routes. The evaluation records first resource ticks, accepted action counts, blocked movement, loop ticks and elapsed time. A second drink with water recall and a gap after first acquisition is a recall-use proxy; it does not prove return to the identical source.

The pilot uses high-thirst or food-focused starts and varied safe habitats. In held-out seed 5, the selected Kin-C2 starts in the continent C forest. The upstream habitat audit reports a 14.95 m walking path to freshwater and 2.62 m to edible vegetation from that site's anchor. Those measured site-level paths describe the challenge, and the actor never receives them. [Upstream habitat measurements](performance/s2r1/survival-abc.json) It does not independently control every requested obstacle, hill or out-of-view resource configuration. The short evaluation window and few held-out seeds limit generalisation. The candidate is kept out of active worlds.

## Measured results

Six training episodes used 768 ticks and 762 updates, leaving 221 nonzero parameters in a 17,055-byte checkpoint. Measured training loop time was 84.8 s, excluding world creation and concurrent setup. The checkpoint was read back and its digest, world version, pinned-policy binding and finite table entries were verified.

| Controller | Mean reward without / with reserve | Survived | World drinks | World meals | Blocked moves | Loop ticks |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| forage-2 | −1.6995 / −0.1879 | 4/4 | 0 | 1 | 56 | 1 |
| pinned Q1 | −0.1579 / 0.2241 | 4/4 | 0 | 0 | 0 | 4 |
| residual Q | −0.1424 / 0.2396 | 4/4 | 0 | 0 | 0 | 4 |

All twelve episodes ran for 128 ticks. The only meal occurred on tick 20 for forage-2 with reserve, and the first-drink time was censored in every arm. The with-reserve actors spent 0.22 water relief each and finished with full health, versus 0.868 health without reserve. None of the trajectories demonstrated a return to water. Candidate mean callback latency ranged from 21.9 to 44.8 µs across its four evaluation episodes. The small reward difference over Q1 does not demonstrate better survival or acquisition. Promotion was withheld.

[Episode data](performance/h1r/survival-study.json) · [Experimental checkpoint](performance/h1r/experimental-candidate.json)

The training episodes recorded seven meals and zero natural drinks. The upstream seed 73 reference runs recorded the first founder drink at tick 218. A next experiment should use a horizon above 400 ticks and pre-register starts by measured walking paths and local occlusion, with matched empty-reserve arms. This separates a lack of eligible water encounters from a failure to exploit those encounters.

Reloading the checkpoint reproduced all 12 evaluated outcomes, with only wall-clock and inference latency fields excluded from the comparison.
