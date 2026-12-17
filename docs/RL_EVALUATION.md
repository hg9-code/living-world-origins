# Phase 03 experiment report

**Result.** Q1 transferred short resource-recovery skills to unseen placements.
It matched a visual reflex on the two unobstructed tasks and exceeded it on
both obstacle tasks. Even the best combined test success was below 50%.
These trials cannot establish long-term survival.

## Protocol

Three 12,000-episode runs varied exploration seeds. Each selected checkpoint
used validation only. Each policy then faced 200 unseen layouts per task
with identical starting conditions across methods. Random samples nine actions.
The original Phase 02 walker cannot use resources. The stronger reflex scans,
centres the largest shape, advances, then tries drinking and eating at close
range. It turns away after collisions. It has no class labels or map.
The trained method uses fixed weights and 5% exploration. Success requires
actual recovery. The table gives percentages, with population SD across
three paired runs in the last row. These runs share layouts and do not
constitute 600 independent test worlds per task.

| Policy | Water | Food | Water with rocks | Both with rocks |
| --- | ---: | ---: | ---: | ---: |
| Random | 15.5 | 7.0 | 15.5 | 0.5 |
| Phase 02 walker | 0 | 0 | 0 | 0 |
| Visual reflex | 100 | 100 | 35.5 | 10.0 |
| Q1 seed 713 | 100 | 100 | 79.5 | 45.5 |
| Q1 seed 714 | 100 | 100 | 79.5 | 43.5 |
| Q1 seed 715 | 100 | 100 | 66.5 | 49.0 |
| Q1 mean ± SD | 100 ± 0 | 100 ± 0 | 75.2 ± 6.1 | 46.0 ± 2.3 |

## Shipped checkpoint

Seed 713 is the default reproducible run. Validation selected episode 7,500
after 178,535 decisions. Average reward and simulated time include failures.
Time ends at recovery or death, so a shorter episode may indicate success.
Discovery counts actual use, with mean decision number conditional on use.

| Task | Reward ± SD | Seconds ± SD | Water rate / step | Food rate / step | Failures |
| --- | ---: | ---: | ---: | ---: | ---: |
| Water | 4.70 ± 0.48 | 1.84 ± 0.72 | 100% / 7.36 | — | 0 |
| Food | 4.23 ± 0.60 | 2.01 ± 0.81 | — | 100% / 8.03 | 0 |
| Rocks | 1.71 ± 5.80 | 3.57 ± 3.35 | 79.5% / 7.69 | — | 41 |
| Both | 1.00 ± 6.57 | 7.79 ± 2.65 | 77.5% / 11.81 | 57.5% / 11.60 | 109 |

The visual reflex averaged −4.80 and −5.72 reward on rocks and combined,
respectively. The shipped policy averaged 1.12 blocked decisions in the
combined task versus 5.11 for the reflex. It still averaged 1.80 missed use
attempts. No forbidden actions executed and no safety violations were recorded
in the evaluated runs. The sandbox contains no animals or other people.
Separate adversarial tests challenge the runtime gate.

## Learning and instability

![Validation curves over eight checkpoints for three training seeds](experiments/validation.png)

A water-only pilot reached 100/100 validation successes before combining tasks.
Development used validation to adjust encoding and learning-rate decay.
Performance was unstable when the curriculum changed. Seed 713 dropped to
0/100 on water at episode 10,500 and recovered to 100/100 by episode 12,000.
A single visible shape can hide another and one-frame memory loses track of
directions. Repeated turns and missed resources remain plausible failure modes.
The experiment varied placements within one generator. It did not vary
appearance, biomes, species or long-term resource availability.

## Measurements

Linux cloud CPU, Node 24.22.3. Elapsed training includes periodic validation
and checkpoint writes, excluding loader startup. Inference is mean measured
policy-call time including the encoder and timer overhead, excluding simulation.
These short measurements vary with machine load.

| Seed | Training decisions | Training s | Selected episode | JSON bytes | µs/decision |
| --- | ---: | ---: | ---: | ---: | ---: |
| 713 | 286,168 | 2.42 | 7,500 | 42,937 | 0.83 |
| 714 | 287,361 | 2.65 | 10,500 | 44,716 | 1.25 |
| 715 | 280,858 | 2.42 | 10,500 | 45,697 | 1.36 |

[Raw metrics](experiments/) contain per-task dispersions and validation curves.
[Reproduction commands](TRAINING_PIPELINE.md) regenerate per-episode JSONL.
Repeated training reproduced all 24 checkpoint files byte for byte. Resuming
at episode 123 matched uninterrupted training through episode 1,500. Browser
checks used Chromium 156 with SwiftShader and touch emulation. No native phone
speed or battery measurements were collected.

Before expanding to social learning, test recurring needs with replenishing
resources, evaluate new visual palettes and compare longer private memory
against this frozen baseline on new held-out seeds.
