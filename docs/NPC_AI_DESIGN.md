# NPC cognition and RL design

## Embodied, not omniscient
Innate: motor controller, visual/hearing/touch/proprioceptive input, hunger/thirst/fatigue/temperature state, primitive signaling. Learnt: resource identity, edible/unsafe plant response, route memory, shelter use, collaboration, social signals.

## Partially observable model
The simulator owns hidden state `S_t`. Agent receives bounded noisy `O_t` and maintains private memory `H_t`. `A_t ~ policy(O_t, H_t)`. Never include true global coordinates of plants, hidden labels, toxicity, other NPC memory, global nav mesh, or scheduler events in the observation. Internal physiology is sensed locally.

## Sensor fidelity gates
Start with relative bearing + distance bands + visual feature vectors + sound intensity + touch; raycast occlusion and finite FOV. Don't hand over semantic category labels as shortcuts. Later use camera/depth-derived embeddings with a clearly documented observation version. Prove occluded entity mutations cannot alter an observation.

## Learning roadmap
- Headless toy POMDP: tabular/recurrent baseline; separate seeds for train/validation/test.
- Small actor-critic / recurrent PPO candidate only after baseline establishes learning curve. Choice is a proposal, not a guaranteed model.
- Intrinsic curiosity bounded by resource/safety constraints, not a substitute for survival metrics.
- Social learning observation trajectory with occlusion; optional imitation when witnessed. Never copy private memories directly.
- Separate immutable shared pretrained motor primitives, model-family policy checkpoints, and per-NPC episodic memory/personal adapters.

## Reward and constraints
Measure survival time, hydration/nutrition recovery, novel environment success, exploration efficiency, and stability. Hard veto on consuming non-plant items, intentional lethal/hunting actions. Do not rely on penalty alone. Avoid rewarding harmful hoarding or unsafe trial-and-error. Prefer reversible learning sandbox episodes.

## Anti-cheating tests
Observations invariant to hidden resource changes; no policy imports `world/`; training never sees evaluation seeds; source data separated from objective; safety shield tested against adversarial actions; regression suite for catastrophic forgetting and previously learnt tasks.

## Policy acceptance
Candidate must outperform seeded baseline on held-out environments without violating constraints; report mean, spread, sample count, compute cost, model version, violations, and rollback path. Never promote using training-set-only score.

## Phase 03 baseline
[Q1](REINFORCEMENT_LEARNING.md) uses observed angular features and needs
plus one previous bearing. It cannot access the renderer, target registry
or audit log. Its sparse table is shared read-only at inference. Per-agent
memory resets independently. See [held-out results](RL_EVALUATION.md).

## Phase 04
[S1](SOCIAL_LEARNING.md) infers stimulus-action examples from witnessed
silhouettes and gestures. Its imitation prior and personal TD updates are
separate. The optional exchange selector learns solely from local rewards.
No teacher parameters, private needs or reward values reach the learner.

## Phase 05
The [inference lane](WORKER_ARCHITECTURE.md) routes fixed sensory rows
to separate controllers. Epoch changes reset private controller state.
Live records stay local. The [Q1 review gate](MODEL_REGISTRY.md) protects
the base model. Individual lifelong adaptation remains future work.

## Phase 09
See [episodic](EPISODIC_MEMORY.md), [semantic](SEMANTIC_MEMORY.md) and [spatial recall](SPATIAL_MEMORY.md), [planning](COGNITIVE_PLANNING.md), [personal adaptation](INDIVIDUAL_ADAPTATION.md) and [reward](LIFELONG_LEARNING.md). [Imitation](SOCIAL_IMITATION_LEARNING.md) and [reports](KNOWLEDGE_TRANSMISSION.md) stay within the same face and use the prior actor frame with current patch visibility. [Tracking](CULTURAL_EVOLUTION.md) records first beneficial adoption and later use.

## Phase 11 · Journey memory

[Directed travel](SURVIVAL_AWARE_PATHFINDING.md) stores per-actor observations and exposure outside shared policy weights. The motor checks full segments for guided and ordinary actions. The humanoid safety gate remains independent.
